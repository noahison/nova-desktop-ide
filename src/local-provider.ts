import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import OpenAI from "openai";
import type {
  ChatCompletion,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";
import {
  dayKey,
  LOCAL_SPEND_LIMIT_USD,
  LocalBudgetError,
  monthKey,
  normalizeLedger,
  planReservation,
  settleReservation,
  type Ledger,
  type ModelRates,
  type Reservation,
  type ReservationRequest,
} from "./core/budget.js";
import { checkProviderBaseUrl, DEFAULT_BASE_URL, DEFAULT_MODEL } from "./core/validation.js";

export { LOCAL_SPEND_LIMIT_USD, LocalBudgetError };
const DEFAULT_MAX_OUTPUT_TOKENS = 1024;
const MAX_OUTPUT_TOKENS = 8192;
const MODEL_RATES: Record<string, ModelRates> = {
  "gpt-4o": { input: 2.5, output: 10 },
  "gpt-4.1": { input: 2, output: 8 },
  "gpt-4.1-mini": { input: 0.4, output: 1.6 },
  "gpt-4.1-nano": { input: 0.1, output: 0.4 },
  "gpt-5.2": { input: 1.75, output: 14 },
  "gpt-5-mini": { input: 0.8, output: 3.2 },
  "gpt-5.3": { input: 2, output: 8 },
};

export class LocalProviderError extends Error {
  constructor(readonly code: "missing_key" | "missing_prices", message: string) { super(message); this.name = "LocalProviderError"; }
}
export const UNKNOWN_MODEL_ESTIMATE_USD_PER_MILLION = 100;

export interface LocalProviderReply {
  completion: ChatCompletion;
  promptTokenEstimate: number;
  tokensChargedToRun: number;
  estimatedMonthlySpendUsd: number;
}

export interface LocalProvider {
  readonly model: string;
  complete(
    messages: ChatCompletionMessageParam[],
    tools: ChatCompletionTool[],
    options?: { maxOutputTokens?: number; remainingRunTokens?: number; signal?: AbortSignal; temperature?: number; repeatPenalty?: number },
  ): Promise<LocalProviderReply>;
  getMonthlyEstimate(): number;
}

/** Read project OPENAI_* variables without printing or logging their values. */
export function loadProjectOpenAiEnv(envPath = path.join(process.env.AUTOMATON_USER_DATA_DIR || process.cwd(), ".env")): void {
  if (!fs.existsSync(envPath)) return;
  const contents = fs.readFileSync(envPath, "utf8");
  for (const line of contents.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || !match[1].startsWith("OPENAI_")) continue;
    const key = match[1];
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

export function estimateLocalPromptTokens(
  messages: ChatCompletionMessageParam[],
  tools: ChatCompletionTool[],
): number {
  const encoded = JSON.stringify({ messages, tools });
  return Math.ceil(Buffer.byteLength(encoded, "utf8") * 2 + 128);
}

let colibriPenaltyLogged = false;

export function createLocalOpenRouterProvider(options: {
  envPath?: string;
  budgetPath?: string;
  client?: OpenAI;
  apiKey?: string;
  model?: string;
  baseURL?: string;
  dailyLimitUsd?: number;
  inputPriceUsdPerMillion?: number;
  outputPriceUsdPerMillion?: number;
  allowUnknownModelPrices?: boolean;
  /** Loopback zero-cost runtimes may pass an exhausted cloud budget. Ignored for public endpoints. */
  zeroCost?: boolean;
  /**
   * Local engine selection. Colibri's openai_server rejects frequency/presence penalties and
   * does not honor OpenAI `repeat_penalty` — omit it and log once instead of silent drops.
   */
  localEngine?: "llama" | "colibri";
  defaultHeaders?: Readonly<Record<string, string>>;
} = {}): LocalProvider {
  loadProjectOpenAiEnv(options.envPath);
  const apiKey = (options.apiKey ?? process.env.OPENAI_API_KEY)?.trim();
  if (!apiKey && !options.client) {
    throw new LocalProviderError("missing_key", "Kein API-Schlüssel hinterlegt. Bitte in den Einstellungen speichern.");
  }
  const model = options.model?.trim() || process.env.OPENAI_MODEL?.trim() || DEFAULT_MODEL;
  const baseURL = validateBaseUrl(options.baseURL ?? process.env.OPENAI_BASE_URL);
  if (options.dailyLimitUsd !== undefined && (!Number.isFinite(options.dailyLimitUsd) || options.dailyLimitUsd <= 0 || options.dailyLimitUsd > LOCAL_SPEND_LIMIT_USD)) throw new Error("Invalid local daily limit.");
  const rates = getModelRates(model, baseURL, options);
  const headers = checkedHeaders(options.defaultHeaders);
  // A recognised free OpenRouter model, or an explicit loopback runtime with zero rates, may pass an exhausted cost budget.
  const trustedFree = (isOpenRouterFree(baseURL, model) || (options.zeroCost === true && isLoopbackEndpoint(baseURL))) && rates.input === 0 && rates.output === 0;
  // CPU llama.cpp can need more than 5 minutes for a long coding reply; 300s aborted the client and llama then cancelled the task.
  const timeoutMs = isLoopbackEndpoint(baseURL) ? 600_000 : 60_000;
  const client = options.client ?? new OpenAI({ apiKey: apiKey!, baseURL, maxRetries: 0, timeout: timeoutMs, ...(headers ? { defaultHeaders: headers } : {}) });
  const ledgerPath = options.budgetPath ?? defaultBudgetPath();

  return {
    model,
    getMonthlyEstimate: () => readLedger(ledgerPath, monthKey()).spentUsd,
    async complete(messages, tools, requestOptions = {}) {
      const promptTokenEstimate = estimateLocalPromptTokens(messages, tools);
      const requested = Math.max(1, Math.min(requestOptions.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS));
      const reservation = reserveBudget(ledgerPath, {
        rates,
        promptTokens: promptTokenEstimate,
        requestedOutput: requested,
        remainingRunTokens: requestOptions.remainingRunTokens,
        dailyLimitUsd: options.dailyLimitUsd,
        trustedFree,
      });
      // A failed request may still have been billed, so its reservation is intentionally retained.
      // llama-server (loopback GGUF) accepts OpenAI-compat extras; repeat_penalty reduces loops.
      // Colibri openai_server does not support token penalties — never send silently.
      const repeatPenalty = requestOptions.repeatPenalty ?? 1.15;
      const useRepeatPenalty = isLoopbackEndpoint(baseURL) && options.localEngine !== "colibri" && repeatPenalty !== 1;
      if (isLoopbackEndpoint(baseURL) && options.localEngine === "colibri" && !colibriPenaltyLogged) {
        colibriPenaltyLogged = true;
        console.info(
          "[local-provider] Colibri: repeat_penalty wird nicht gesendet (OpenAI-Server unterstützt Token-Penalties nicht).",
        );
      }
      const completion = await client.chat.completions.create({
        model,
        messages,
        tools,
        tool_choice: "auto",
        max_completion_tokens: reservation.maxOutputTokens,
        ...(requestOptions.temperature !== undefined ? { temperature: requestOptions.temperature } : {}),
        ...(useRepeatPenalty ? { repeat_penalty: repeatPenalty } : {}),
      } as Parameters<OpenAI["chat"]["completions"]["create"]>[0], requestOptions.signal ? { signal: requestOptions.signal } : undefined) as ChatCompletion;

      const usage = completion.usage;
      let estimatedMonthlySpendUsd = readLedger(ledgerPath, reservation.reservation.month).spentUsd;
      let tokensChargedToRun = promptTokenEstimate + reservation.maxOutputTokens;
      if (usage) {
        tokensChargedToRun = usage.total_tokens || (usage.prompt_tokens + usage.completion_tokens);
        estimatedMonthlySpendUsd = settleBudget(
          ledgerPath,
          reservation.reservation,
          rates,
          usage.prompt_tokens,
          usage.completion_tokens,
        );
      }
      return { completion, promptTokenEstimate, tokensChargedToRun, estimatedMonthlySpendUsd };
    },
  };
}

const BASE_URL_ERRORS = {
  invalid: "OPENAI_BASE_URL must be a valid URL.",
  credentials: "OPENAI_BASE_URL must not contain credentials, query or fragment.",
  insecure: "OPENAI_BASE_URL must use HTTPS (HTTP is allowed only for localhost).",
} as const;

function isLoopbackEndpoint(baseURL: string): boolean {
  try {
    const host = new URL(baseURL).hostname.toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "[::1]";
  } catch {
    return false;
  }
}

function checkedHeaders(headers: Readonly<Record<string, string>> | undefined): Record<string, string> | undefined {
  if (!headers) return undefined;
  const entries = Object.entries(headers);
  if (entries.length > 8) throw new Error("Invalid provider headers.");
  const clean: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(key) || value.length > 200 || /[\r\n\0]/.test(value)) throw new Error("Invalid provider headers.");
    clean[key] = value;
  }
  return clean;
}

function validateBaseUrl(raw: string | undefined): string {
  const value = (raw || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const issue = checkProviderBaseUrl(value);
  if (issue) throw new Error(BASE_URL_ERRORS[issue]);
  return value;
}

/** OpenRouter's own free router and `:free` catalog variants; never a paid fallback model. */
function isOpenRouterFree(baseURL: string, model: string): boolean {
  const endpoint = new URL(baseURL);
  return endpoint.hostname.toLowerCase() === "openrouter.ai"
    && endpoint.pathname.replace(/\/+$/, "") === "/api/v1"
    && (model === "openrouter/free" || /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+:free$/.test(model));
}

function getModelRates(model: string, baseURL: string, options: { inputPriceUsdPerMillion?: number; outputPriceUsdPerMillion?: number; allowUnknownModelPrices?: boolean }): ModelRates {
  const valid = (x: number | undefined): x is number => x !== undefined && Number.isFinite(x) && x >= 0;
  if (options.inputPriceUsdPerMillion !== undefined || options.outputPriceUsdPerMillion !== undefined) {
    if (valid(options.inputPriceUsdPerMillion) && valid(options.outputPriceUsdPerMillion)) return { input: options.inputPriceUsdPerMillion, output: options.outputPriceUsdPerMillion };
    throw new LocalProviderError("missing_prices", `Für Modell '${model}' sind beide gültigen Token-Preise erforderlich.`);
  }
  const known = MODEL_RATES[model];
  if (known) return known;
  const inputText = process.env.OPENAI_INPUT_USD_PER_1M;
  const outputText = process.env.OPENAI_OUTPUT_USD_PER_1M;
  if (inputText !== undefined || outputText !== undefined) {
    const input = inputText?.trim() ? Number(inputText) : undefined;
    const output = outputText?.trim() ? Number(outputText) : undefined;
    if (valid(input) && valid(output)) return { input, output };
    throw new LocalProviderError("missing_prices", `Für Modell '${model}' sind beide gültigen Token-Preise erforderlich.`);
  }
  if (isOpenRouterFree(baseURL, model)) return { input: 0, output: 0 };
  if (options.allowUnknownModelPrices) return { input: UNKNOWN_MODEL_ESTIMATE_USD_PER_MILLION, output: UNKNOWN_MODEL_ESTIMATE_USD_PER_MILLION };
  throw new LocalProviderError("missing_prices", `Für Modell '${model}' fehlen lokale Preisdaten. Bitte beide Preise eintragen oder die Schätzung für unbekannte Preise aktivieren.`);
}

export function getLocalUsageSummary(filePath = defaultBudgetPath()): { monthlyUsd: number; dailyUsd: number } {
  const ledger = readLedger(filePath, monthKey());
  return { monthlyUsd: ledger.spentUsd, dailyUsd: ledger.daySpentUsd };
}

function defaultBudgetPath(): string {
  return path.join(process.env.AUTOMATON_USER_DATA_DIR || path.join(os.homedir(), ".automaton"), "openai-local-budget.json");
}

const STALE_LOCK_MS = 30_000;

function acquireBudgetLock(lockPath: string): number {
  try {
    fs.mkdirSync(path.dirname(lockPath), { recursive: true, mode: 0o700 });
    return fs.openSync(lockPath, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
      throw new LocalBudgetError("ledger_unwritable", "The local usage ledger could not be locked; no provider request was sent.");
    }
  }
  const busy = () => new LocalBudgetError("ledger_busy", "Could not safely lock the local usage budget; no provider request was sent.");
  try {
    if (Date.now() - fs.statSync(lockPath).mtimeMs <= STALE_LOCK_MS) throw busy();
    fs.unlinkSync(lockPath);
    return fs.openSync(lockPath, "wx", 0o600);
  } catch {
    throw busy();
  }
}

function withBudgetLock<T>(filePath: string, operation: () => T): T {
  const lockPath = `${filePath}.lock`;
  const fd = acquireBudgetLock(lockPath);
  try { return operation(); }
  finally { fs.closeSync(fd); try { fs.unlinkSync(lockPath); } catch { /* next attempt fails closed */ } }
}

function readLedger(filePath: string, month: string): Ledger {
  const day = dayKey();
  if (!fs.existsSync(filePath)) return normalizeLedger(null, month, day);
  let data: unknown;
  try { data = JSON.parse(fs.readFileSync(filePath, "utf8")); }
  catch { throw new LocalBudgetError("ledger_invalid", "The local usage ledger is unreadable; no provider request was sent."); }
  return normalizeLedger(data, month, day);
}

function writeLedger(filePath: string, ledger: Ledger): void {
  const tmp = `${filePath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(ledger), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } catch {
    try { fs.unlinkSync(tmp); } catch { /* nothing was written */ }
    throw new LocalBudgetError("ledger_unwritable", "The local usage ledger could not be written; no provider request was sent.");
  }
}

function reserveBudget(filePath: string, request: ReservationRequest): { maxOutputTokens: number; reservation: Reservation } {
  const month = monthKey();
  return withBudgetLock(filePath, () => {
    const plan = planReservation(readLedger(filePath, month), request);
    writeLedger(filePath, plan.ledger);
    return { maxOutputTokens: plan.maxOutputTokens, reservation: plan.reservation };
  });
}

function settleBudget(filePath: string, reservation: Reservation, rates: ModelRates, inputTokens: number, outputTokens: number): number {
  return withBudgetLock(filePath, () => {
    const ledger = readLedger(filePath, monthKey());
    const settled = settleReservation(ledger, reservation, rates, inputTokens, outputTokens);
    if (!settled) return ledger.spentUsd;
    writeLedger(filePath, settled);
    return settled.spentUsd;
  });
}
