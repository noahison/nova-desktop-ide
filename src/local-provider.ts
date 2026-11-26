import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import OpenAI from "openai";
import type {
  ChatCompletion,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";

export const LOCAL_SPEND_LIMIT_USD = 5;
const COST_SAFETY_MULTIPLIER = 2;
const DEFAULT_MAX_OUTPUT_TOKENS = 1024;
const MODEL_RATES: Record<string, { input: number; output: number }> = {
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
type Ledger = { month: string; spentUsd: number; day: string; daySpentUsd: number };
type Reservation = { month: string; day: string; beforeUsd: number; beforeDayUsd: number; reservedUsd: number };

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
    options?: { maxOutputTokens?: number; remainingRunTokens?: number; signal?: AbortSignal },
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
} = {}): LocalProvider {
  loadProjectOpenAiEnv(options.envPath);
  const apiKey = (options.apiKey ?? process.env.OPENAI_API_KEY)?.trim();
  if (!apiKey && !options.client) {
    throw new LocalProviderError("missing_key", "Kein API-Schlüssel hinterlegt. Bitte in den Einstellungen speichern.");
  }
  const model = options.model?.trim() || process.env.OPENAI_MODEL?.trim() || "gpt-4o";
  const baseURL = validateBaseUrl(options.baseURL ?? process.env.OPENAI_BASE_URL);
  if (options.dailyLimitUsd !== undefined && (!Number.isFinite(options.dailyLimitUsd) || options.dailyLimitUsd <= 0 || options.dailyLimitUsd > LOCAL_SPEND_LIMIT_USD)) throw new Error("Invalid local daily limit.");
  const rates = getModelRates(model, baseURL, options);
  const endpoint = new URL(baseURL);
  // Only a recognized free OpenRouter endpoint/model with zero rates may pass an exhausted cost budget.
  const trustedFree = endpoint.hostname.toLowerCase() === "openrouter.ai" && endpoint.pathname.replace(/\/+$/, "") === "/api/v1" && (model === "openrouter/free" || /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+:free$/.test(model)) && rates.input === 0 && rates.output === 0;
  const client = options.client ?? new OpenAI({ apiKey: apiKey!, baseURL, maxRetries: 0, timeout: 60_000 });
  const ledgerPath = options.budgetPath ?? defaultBudgetPath();

  return {
    model,
    getMonthlyEstimate: () => readLedger(ledgerPath, monthKey()).spentUsd,
    async complete(messages, tools, requestOptions = {}) {
      const promptTokenEstimate = estimateLocalPromptTokens(messages, tools);
      const requested = Math.max(1, Math.min(requestOptions.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS, DEFAULT_MAX_OUTPUT_TOKENS));
      const reservation = reserveBudget(ledgerPath, model, rates, promptTokenEstimate, requested, requestOptions.remainingRunTokens, options.dailyLimitUsd, trustedFree);
      let completion: ChatCompletion;
      try {
        completion = await client.chat.completions.create({
          model,
          messages,
          tools,
          tool_choice: "auto",
          max_completion_tokens: reservation.maxOutputTokens,
        }, requestOptions.signal ? { signal: requestOptions.signal } : undefined);
      } catch (error) {
        // The provider may have received and billed a failed request, so retain its reservation.
        throw error;
      }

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

function validateBaseUrl(raw: string | undefined): string {
  const value = (raw || "https://api.openai.com/v1").replace(/\/+$/, "");
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw new Error("OPENAI_BASE_URL must be a valid URL."); }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error("OPENAI_BASE_URL must not contain credentials, query or fragment.");
  const localHttp = parsed.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname.toLowerCase());
  if (parsed.protocol !== "https:" && !localHttp) throw new Error("OPENAI_BASE_URL must use HTTPS (HTTP is allowed only for localhost).");
  return value;
}

function getModelRates(model: string, baseURL: string, options: { inputPriceUsdPerMillion?: number; outputPriceUsdPerMillion?: number; allowUnknownModelPrices?: boolean }): { input: number; output: number } {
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
  // Only OpenRouter's own free router / free catalog variants; no paid fallback models.
  const endpoint = new URL(baseURL);
  if (endpoint.hostname.toLowerCase() === "openrouter.ai" && endpoint.pathname.replace(/\/+$/, "") === "/api/v1" && (model === "openrouter/free" || /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+:free$/.test(model))) return { input: 0, output: 0 };
  if (options.allowUnknownModelPrices) return { input: UNKNOWN_MODEL_ESTIMATE_USD_PER_MILLION, output: UNKNOWN_MODEL_ESTIMATE_USD_PER_MILLION };
  throw new LocalProviderError("missing_prices", `Für Modell '${model}' fehlen lokale Preisdaten. Bitte beide Preise eintragen oder die Schätzung für unbekannte Preise aktivieren.`);
}

function monthKey(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function dayKey(now = new Date()): string {
  return `${monthKey(now)}-${String(now.getDate()).padStart(2, "0")}`;
}

export function getLocalUsageSummary(filePath = defaultBudgetPath()): { monthlyUsd: number; dailyUsd: number } {
  const ledger = readLedger(filePath, monthKey());
  return { monthlyUsd: ledger.spentUsd, dailyUsd: ledger.daySpentUsd };
}

function defaultBudgetPath(): string {
  return path.join(process.env.AUTOMATON_USER_DATA_DIR || path.join(os.homedir(), ".automaton"), "openai-local-budget.json");
}

function withBudgetLock<T>(filePath: string, operation: () => T): T {
  const lockPath = `${filePath}.lock`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  let fd: number;
  try { fd = fs.openSync(lockPath, "wx", 0o600); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      try {
        if (Date.now() - fs.statSync(lockPath).mtimeMs > 30_000) fs.unlinkSync(lockPath);
        else throw new Error("Local usage budget is busy; no provider request was sent.");
        fd = fs.openSync(lockPath, "wx", 0o600);
      } catch { throw new Error("Could not safely lock the local usage budget; no provider request was sent."); }
    } else throw error;
  }
  try { return operation(); }
  finally { fs.closeSync(fd); try { fs.unlinkSync(lockPath); } catch { /* next attempt fails closed */ } }
}

function readLedger(filePath: string, month: string): Ledger {
  const day = dayKey();
  if (!fs.existsSync(filePath)) return { month, spentUsd: 0, day, daySpentUsd: 0 };
  let data: unknown;
  try { data = JSON.parse(fs.readFileSync(filePath, "utf8")); }
  catch { throw new Error("The local usage ledger is unreadable; no provider request was sent."); }
  if (!data || typeof data !== "object") throw new Error("The local usage ledger is invalid; no provider request was sent.");
  const entry = data as Partial<Ledger>;
  if (typeof entry.month !== "string" || typeof entry.spentUsd !== "number" || !Number.isFinite(entry.spentUsd) || entry.spentUsd < 0) {
    throw new Error("The local usage ledger is invalid; no provider request was sent.");
  }
  if (entry.day !== undefined && (typeof entry.day !== "string" || typeof entry.daySpentUsd !== "number" || !Number.isFinite(entry.daySpentUsd) || entry.daySpentUsd < 0)) throw new Error("The local daily usage ledger is invalid; no provider request was sent.");
  const spentUsd = entry.month === month ? entry.spentUsd : 0;
  // Old ledgers have no day field: count the entire current month against today, conservatively.
  const daySpentUsd = entry.day === day ? entry.daySpentUsd! : entry.day === undefined && entry.month === month ? spentUsd : 0;
  return { month, spentUsd, day, daySpentUsd };
}

function writeLedger(filePath: string, ledger: Ledger): void {
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(ledger), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

function reserveBudget(
  filePath: string,
  _model: string,
  rates: { input: number; output: number },
  promptTokens: number,
  requestedOutput: number,
  remainingRunTokens?: number,
  dailyLimitUsd?: number,
  trustedFree = false,
): { maxOutputTokens: number; reservation: Reservation } {
  const month = monthKey();
  return withBudgetLock(filePath, () => {
    const ledger = readLedger(filePath, month);
    const left = Math.min(LOCAL_SPEND_LIMIT_USD - ledger.spentUsd, dailyLimitUsd === undefined ? Infinity : dailyLimitUsd - ledger.daySpentUsd);
    if (left <= 0 && !trustedFree) throw new Error(`Local estimated usage limit reached ($${LOCAL_SPEND_LIMIT_USD.toFixed(2)} per month); no provider request was sent.`);
    const inRate = rates.input * COST_SAFETY_MULTIPLIER / 1_000_000;
    const outRate = rates.output * COST_SAFETY_MULTIPLIER / 1_000_000;
    const inputReserve = promptTokens * inRate;
    if (!trustedFree && inputReserve > left) throw new Error("Local budget is insufficient for the input; no provider request was sent.");
    const outputByBudget = outRate === 0 ? requestedOutput : Math.floor((left - inputReserve) / outRate);
    const outputByRun = remainingRunTokens === undefined ? requestedOutput : remainingRunTokens - promptTokens;
    const maxOutputTokens = Math.min(requestedOutput, outputByBudget, outputByRun);
    if (maxOutputTokens < 1) throw new Error("Local budget or per-run token allowance is insufficient; no provider request was sent.");
    const reservedUsd = inputReserve + maxOutputTokens * outRate;
    writeLedger(filePath, { month, spentUsd: ledger.spentUsd + reservedUsd, day: ledger.day, daySpentUsd: ledger.daySpentUsd + reservedUsd });
    return { maxOutputTokens, reservation: { month, day: ledger.day, beforeUsd: ledger.spentUsd, beforeDayUsd: ledger.daySpentUsd, reservedUsd } };
  });
}

function settleBudget(
  filePath: string,
  reservation: Reservation,
  rates: { input: number; output: number },
  inputTokens: number,
  outputTokens: number,
): number {
  return withBudgetLock(filePath, () => {
    const ledger = readLedger(filePath, monthKey());
    if (ledger.month !== reservation.month || ledger.day !== reservation.day) return ledger.spentUsd;
    const actual = (inputTokens * rates.input + outputTokens * rates.output) / 1_000_000 * COST_SAFETY_MULTIPLIER;
    const estimate = Math.max(reservation.beforeUsd, ledger.spentUsd - reservation.reservedUsd + actual);
    const daily = Math.max(reservation.beforeDayUsd, ledger.daySpentUsd - reservation.reservedUsd + actual);
    writeLedger(filePath, { month: ledger.month, spentUsd: estimate, day: ledger.day, daySpentUsd: daily });
    return estimate;
  });
}
