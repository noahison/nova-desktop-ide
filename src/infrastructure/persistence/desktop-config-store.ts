import fs from "node:fs";
import path from "node:path";
import { LOCAL_SPEND_LIMIT_USD } from "../../core/budget.js";
import { isByokProvider, type ByokProviderId } from "../../core/inference-runtime.js";
import { checkProviderBaseUrl, DEFAULT_BASE_URL, hasOnlyKeys, isFiniteInRange, isModelId, resolveModel } from "../../core/validation.js";
import { isLocalEngineId, type LocalEngineId } from "../inference/colibri-status.js";
import { loadProjectOpenAiEnv } from "../../local-provider.js";

export interface SecretVault { encrypt(value: string): Promise<string>; decrypt(value: string): Promise<string>; available(): Promise<boolean>; }

export class DesktopSecretError extends Error {
  constructor() {
    super("API-Schlüssel konnte nicht entschlüsselt werden. Bitte sicheren Speicher prüfen und den Schlüssel erneut speichern.");
    this.name = "DesktopSecretError";
  }
}

/** An expected, user-correctable configuration problem; its message is safe to show. */
export class DesktopConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DesktopConfigError";
  }
}

type StoredConfig = {
  apiKey?: string;
  encryptedApiKey?: string;
  model?: string;
  baseURL?: string;
  dailyLimitUsd?: number | null;
  inputPriceUsdPerMillion?: number;
  outputPriceUsdPerMillion?: number;
  priceModel?: string;
  allowUnknownModelPrices?: boolean;
  byokProvider?: string;
  byokSecrets?: Partial<Record<ByokProviderId, string>>;
  uiMode?: "simple" | "pro";
  /** Local inference engine. Default llama; optional Colibri (Pro / Low-VRAM). */
  localEngine?: LocalEngineId;
};

export type PublicConfig = {
  hasApiKey: boolean;
  maskedApiKey: string;
  keySource: "safeStorage" | "environment" | "none";
  secureStorageAvailable: boolean;
  model: string;
  baseURL: string;
  dailyLimitUsd: number | null;
  inputPriceUsdPerMillion: number | null;
  outputPriceUsdPerMillion: number | null;
  allowUnknownModelPrices: boolean;
  monthlyLimitUsd: number;
  secretStorage: "electron-safeStorage";
  localEngine: LocalEngineId;
};

export type ProviderConfig = {
  apiKey?: string;
  model?: string;
  baseURL?: string;
  dailyLimitUsd?: number;
  inputPriceUsdPerMillion?: number;
  outputPriceUsdPerMillion?: number;
  allowUnknownModelPrices: boolean;
  envPath: string;
  budgetPath: string;
};

const EDITABLE_FIELDS = ["apiKey", "model", "baseURL", "dailyLimitUsd", "inputPriceUsdPerMillion", "outputPriceUsdPerMillion", "allowUnknownModelPrices", "localEngine"] as const;
const MAX_PRICE_USD_PER_MILLION = 100_000;

/** Strips credentials, query and fragment for display; an unparsable URL becomes empty. */
function displayBaseUrl(raw: string): string {
  try {
    const parsed = new URL(raw);
    parsed.username = ""; parsed.password = ""; parsed.search = ""; parsed.hash = "";
    return parsed.toString().replace(/\/$/, "");
  } catch { return ""; }
}

/**
 * Desktop provider settings in `desktop-config.json`. API keys are only ever
 * stored encrypted through the OS vault; writes are atomic and serialised.
 */
export class DesktopConfigStore {
  readonly configPath: string;
  readonly envPath: string;
  readonly budgetPath: string;
  private migration?: Promise<void>;
  private writes: Promise<unknown> = Promise.resolve();

  constructor(readonly dir: string, private readonly vault: SecretVault | undefined, private readonly log: (message: string) => void) {
    this.configPath = path.join(dir, "desktop-config.json");
    this.envPath = path.join(dir, ".env");
    this.budgetPath = path.join(dir, "openai-local-budget.json");
  }

  private read(): StoredConfig {
    if (!fs.existsSync(this.configPath)) return {};
    const data: unknown = JSON.parse(fs.readFileSync(this.configPath, "utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid configuration");
    return data as StoredConfig;
  }

  private write(config: StoredConfig): void {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = path.join(this.dir, `desktop-config.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`);
    try {
      fs.writeFileSync(tmp, JSON.stringify(config, null, 2), { encoding: "utf8", mode: 0o600, flag: "wx" });
      fs.renameSync(tmp, this.configPath);
    } finally {
      try { fs.unlinkSync(tmp); } catch { /* already moved */ }
    }
  }

  private async secureStorageAvailable(): Promise<boolean> {
    return Boolean(this.vault && await this.vault.available());
  }

  /** Moves a plaintext key written by an old release into the vault. */
  private async migrateLegacy(): Promise<void> {
    const config = this.read();
    if (typeof config.apiKey !== "string" || !config.apiKey) return;
    if (!(await this.secureStorageAvailable())) throw new Error("Secure storage unavailable; legacy key not migrated.");
    if (!config.encryptedApiKey) config.encryptedApiKey = await this.vault!.encrypt(config.apiKey);
    delete config.apiKey;
    this.write(config);
  }

  private async ready(): Promise<void> {
    this.migration ??= this.migrateLegacy().catch((error: unknown) => { this.migration = undefined; throw error; });
    await this.migration;
  }

  /** Daily limit without touching the vault (cheap enough for frequent status polling). */
  dailyLimitUsd(): number | null {
    return this.read().dailyLimitUsd ?? null;
  }

  /** Persists Simple/Pro beside the SQLite preference so a restarted shell keeps the same mode. */
  setUiMode(value: "simple" | "pro"): "simple" | "pro" {
    const next = this.read();
    next.uiMode = value;
    this.write(next);
    return value;
  }

  uiMode(): "simple" | "pro" {
    const value = this.read().uiMode;
    return value === "pro" ? "pro" : "simple";
  }

  /** Which BYOK provider the saved endpoint belongs to. Never reads the key. */
  byokProvider(): ByokProviderId | null {
    try {
      const value = this.read().byokProvider;
      return isByokProvider(value) ? value : null;
    } catch {
      return null;
    }
  }

  /**
   * Stores one provider key in the OS vault and remembers the ciphertext per
   * provider. The plaintext is never written and never logged.
   */
  activateByok(input: { provider: ByokProviderId; apiKey?: string; baseURL: string; model: string }): Promise<PublicConfig> {
    const operation = this.writes.then(() => this.activateByokOnce(input));
    this.writes = operation.catch(() => {});
    return operation;
  }

  async publicConfig(): Promise<PublicConfig> {
    await this.ready();
    const config = this.read();
    loadProjectOpenAiEnv(this.envPath);
    const model = resolveModel(config.model, process.env);
    const priced = config.priceModel === model;
    const hasKey = Boolean(config.encryptedApiKey || process.env.OPENAI_API_KEY);
    return {
      hasApiKey: hasKey,
      maskedApiKey: hasKey ? "••••••••" : "",
      keySource: config.encryptedApiKey ? "safeStorage" : process.env.OPENAI_API_KEY ? "environment" : "none",
      secureStorageAvailable: await this.secureStorageAvailable(),
      model,
      baseURL: displayBaseUrl(config.baseURL || process.env.OPENAI_BASE_URL || DEFAULT_BASE_URL),
      dailyLimitUsd: config.dailyLimitUsd ?? null,
      inputPriceUsdPerMillion: priced ? config.inputPriceUsdPerMillion ?? null : null,
      outputPriceUsdPerMillion: priced ? config.outputPriceUsdPerMillion ?? null : null,
      allowUnknownModelPrices: config.allowUnknownModelPrices === true,
      monthlyLimitUsd: LOCAL_SPEND_LIMIT_USD,
      secretStorage: "electron-safeStorage",
      localEngine: config.localEngine === "colibri" ? "colibri" : "llama",
    };
  }

  /** Decrypted settings for a provider request. Throws `DesktopSecretError` when the vault cannot decrypt. */
  async providerConfig(): Promise<ProviderConfig> {
    await this.ready();
    const config = this.read();
    let apiKey: string | undefined;
    if (config.encryptedApiKey) {
      try {
        if (!this.vault) throw new Error("no vault");
        apiKey = await this.vault.decrypt(config.encryptedApiKey);
        if (!apiKey) throw new Error("empty key");
      } catch { throw new DesktopSecretError(); }
    }
    loadProjectOpenAiEnv(this.envPath);
    // Stored prices belong to the model they were entered for; a model switch drops them.
    const priced = config.priceModel === resolveModel(config.model, process.env);
    return {
      apiKey,
      model: config.model,
      baseURL: config.baseURL,
      dailyLimitUsd: config.dailyLimitUsd ?? undefined,
      inputPriceUsdPerMillion: priced ? config.inputPriceUsdPerMillion : undefined,
      outputPriceUsdPerMillion: priced ? config.outputPriceUsdPerMillion : undefined,
      allowUnknownModelPrices: config.allowUnknownModelPrices === true,
      envPath: this.envPath,
      budgetPath: this.budgetPath,
    };
  }

  /** Validates and persists a partial update; concurrent saves are applied in order. */
  save(input: Record<string, unknown>): Promise<PublicConfig> {
    const operation = this.writes.then(() => this.saveOnce(input));
    this.writes = operation.catch(() => {});
    return operation;
  }

  private async saveOnce(input: Record<string, unknown>): Promise<PublicConfig> {
    await this.ready();
    if (!hasOnlyKeys(input, EDITABLE_FIELDS)) throw new DesktopConfigError("Unbekanntes Einstellungsfeld.");
    const next = this.read();
    if (input.apiKey !== undefined) {
      if (typeof input.apiKey !== "string" || input.apiKey.length > 512 || /[\r\n\0]/.test(input.apiKey)) throw new DesktopConfigError("Ungültiger API-Schlüssel.");
      if (input.apiKey.trim()) {
        if (!(await this.secureStorageAvailable())) throw new DesktopConfigError("Sicherer Speicher nicht verfügbar. Der Schlüssel wurde nicht gespeichert.");
        next.encryptedApiKey = await this.vault!.encrypt(input.apiKey.trim());
      }
    }
    if (input.model !== undefined) {
      if (!isModelId(input.model)) throw new DesktopConfigError("Ungültige Modell-ID.");
      next.model = input.model;
    }
    if (input.baseURL !== undefined) {
      if (typeof input.baseURL !== "string" || input.baseURL.length > 500 || checkProviderBaseUrl(input.baseURL)) {
        throw new DesktopConfigError("Ungültiger API-Endpunkt. Erlaubt ist HTTPS (HTTP nur für localhost) ohne Zugangsdaten, Query oder Fragment.");
      }
      next.baseURL = new URL(input.baseURL).toString().replace(/\/$/, "");
    }
    if (input.allowUnknownModelPrices !== undefined) {
      if (typeof input.allowUnknownModelPrices !== "boolean") throw new DesktopConfigError("Ungültige Einstellung für unbekannte Preise.");
      next.allowUnknownModelPrices = input.allowUnknownModelPrices;
    }
    if (Object.hasOwn(input, "inputPriceUsdPerMillion") || Object.hasOwn(input, "outputPriceUsdPerMillion")) {
      const inputPrice = input.inputPriceUsdPerMillion, outputPrice = input.outputPriceUsdPerMillion;
      if (inputPrice === null && outputPrice === null) {
        delete next.inputPriceUsdPerMillion; delete next.outputPriceUsdPerMillion; delete next.priceModel;
      } else {
        if (!isFiniteInRange(inputPrice, 0, MAX_PRICE_USD_PER_MILLION) || !isFiniteInRange(outputPrice, 0, MAX_PRICE_USD_PER_MILLION)) {
          throw new DesktopConfigError(`Bitte beide Preise als Zahl zwischen 0 und ${MAX_PRICE_USD_PER_MILLION} USD angeben oder beide leer lassen.`);
        }
        next.inputPriceUsdPerMillion = inputPrice;
        next.outputPriceUsdPerMillion = outputPrice;
        next.priceModel = resolveModel(next.model, process.env);
      }
    }
    if (input.dailyLimitUsd !== undefined) {
      const limit = input.dailyLimitUsd;
      if (limit !== null && !(isFiniteInRange(limit, 0, LOCAL_SPEND_LIMIT_USD) && limit > 0)) {
        throw new DesktopConfigError(`Das Tageslimit muss größer als 0 und höchstens ${LOCAL_SPEND_LIMIT_USD} USD sein.`);
      }
      next.dailyLimitUsd = limit as number | null;
    }
    if (input.localEngine !== undefined) {
      if (!isLocalEngineId(input.localEngine)) throw new DesktopConfigError("Ungültige lokale Engine. Erlaubt: llama oder colibri.");
      next.localEngine = input.localEngine;
    }
    this.write(next);
    this.log("Einstellungen gespeichert (ohne Ausgabe von Schlüsseln).");
    return this.publicConfig();
  }

  private async activateByokOnce(input: { provider: ByokProviderId; apiKey?: string; baseURL: string; model: string }): Promise<PublicConfig> {
    await this.ready();
    if (!isByokProvider(input.provider)) throw new DesktopConfigError("Unbekannter Anbieter.");
    if (!isModelId(input.model)) throw new DesktopConfigError("Ungültige Modell-ID.");
    if (input.baseURL.length > 500 || checkProviderBaseUrl(input.baseURL)) {
      throw new DesktopConfigError("Ungültiger API-Endpunkt. Erlaubt ist HTTPS (HTTP nur für localhost) ohne Zugangsdaten, Query oder Fragment.");
    }
    const next = this.read();
    const secrets = readByokSecrets(next.byokSecrets);
    const trimmed = input.apiKey?.trim();
    if (trimmed) {
      if (trimmed.length > 512 || /[\r\n\0]/.test(trimmed)) throw new DesktopConfigError("Ungültiger API-Schlüssel.");
      if (!(await this.secureStorageAvailable())) throw new DesktopConfigError("Sicherer Speicher nicht verfügbar. Der Schlüssel wurde nicht gespeichert.");
      const encrypted = await this.vault!.encrypt(trimmed);
      secrets[input.provider] = encrypted;
      next.encryptedApiKey = encrypted;
    } else if (secrets[input.provider]) {
      next.encryptedApiKey = secrets[input.provider];
    } else if (next.encryptedApiKey && !next.apiKey && (next.byokProvider === undefined || next.byokProvider === input.provider)) {
      secrets[input.provider] = next.encryptedApiKey;
    } else {
      throw new DesktopConfigError("Bitte einen API-Schlüssel für diesen Anbieter speichern.");
    }
    delete next.apiKey;
    next.byokSecrets = secrets;
    next.byokProvider = input.provider;
    next.baseURL = new URL(input.baseURL).toString().replace(/\/$/, "");
    next.model = input.model;
    this.write(next);
    this.log("BYOK-Anbieter gespeichert (ohne Ausgabe von Schlüsseln).");
    return this.publicConfig();
  }
}

function readByokSecrets(value: unknown): Partial<Record<ByokProviderId, string>> {
  const result: Partial<Record<ByokProviderId, string>> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return result;
  const record = value as Record<string, unknown>;
  for (const provider of ["openai", "anthropic", "openrouter", "custom"] as const) {
    const entry = record[provider];
    if (typeof entry === "string" && entry.length > 0 && entry.length <= 16_384) result[provider] = entry;
  }
  return result;
}
