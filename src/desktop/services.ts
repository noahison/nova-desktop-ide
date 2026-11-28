import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { SingleFlight } from "../core/single-flight.js";
import { resolveModel } from "../core/validation.js";
import { DesktopData, type SecretVault } from "../desktop-data.js";
import { createLocalTranscriber, runWhisperCpp, type LocalTranscriber } from "../desktop-dictation.js";
import { PulseNewsService } from "../desktop-pulse-service.js";
import type { PulseSource, PulseTopic } from "../desktop-pulse.js";
import { DesktopWorkflowScheduler } from "../desktop-workflow-scheduler.js";
import { DesktopWorkflowRunner } from "../desktop-workflows.js";
import type { DesktopMonitor } from "../heartbeat/desktop-monitor.js";
import type { ProviderConfig } from "../infrastructure/persistence/desktop-config-store.js";
import { createLocalOpenRouterProvider, LocalProviderError, type LocalProvider } from "../local-provider.js";
import { installGithubSkill } from "../skills/github-quarantine.js";
import type { CommandResult } from "../coding/terminal.js";

export type DesktopServerOptions = {
  dataDir?: string;
  vault?: SecretVault;
  providerFactory?: typeof createLocalOpenRouterProvider;
  skillInstaller?: typeof installGithubSkill;
  pulseSearch?: (topics: PulseTopic[]) => Promise<PulseSource[]>;
  desktopMonitor?: DesktopMonitor;
  pulseService?: PulseNewsService;
  localTranscriber?: LocalTranscriber;
  onWorkflowSchedulerReady?: (scheduler: DesktopWorkflowScheduler) => void;
  codeCompleter?: (system: string, user: string) => Promise<string>;
  runCommand?: (root: string, argv: string[], hooks?: { dataDir?: string }) => Promise<CommandResult>;
};

export const SYSTEM_PROMPT = "Du bist ein hilfreicher lokaler Assistent. Antworte direkt und sachlich. Behaupte keine nicht ausgeführten Aktionen.";

/**
 * A model other than the configured one must not inherit the configured
 * prices; global environment prices cannot be attributed reliably either.
 */
export function selectProviderModel(config: ProviderConfig, model: string): ProviderConfig {
  if (model === resolveModel(config.model, process.env)) return config;
  if (process.env.OPENAI_INPUT_USD_PER_1M !== undefined || process.env.OPENAI_OUTPUT_USD_PER_1M !== undefined) {
    throw new LocalProviderError("missing_prices", `Für Modell '${model}' sind globale Umgebungspreise nicht verlässlich zugeordnet. Bitte Modell und Preise in den Einstellungen festlegen.`);
  }
  return { ...config, model, inputPriceUsdPerMillion: undefined, outputPriceUsdPerMillion: undefined };
}

/** First text answer of a completion, or an empty string. */
export async function completeText(provider: LocalProvider, system: string, user: string): Promise<string> {
  const result = await provider.complete([{ role: "system", content: system }, { role: "user", content: user }], []);
  return result.completion.choices[0]?.message.content ?? "";
}

/**
 * One provider interaction. Remembers the API key that was used so error
 * messages can be redacted even when the provider echoes it back.
 */
export class ProviderSession {
  secret: string | undefined;

  constructor(private readonly data: DesktopData, private readonly factory: typeof createLocalOpenRouterProvider) {}

  async config(): Promise<ProviderConfig> {
    const config = await this.data.providerConfig();
    this.secret = config.apiKey || process.env.OPENAI_API_KEY;
    return config;
  }

  /** Provider for `model`, or for the configured model when omitted. */
  async open(model?: string): Promise<LocalProvider> {
    const config = await this.config();
    return this.factory(model === undefined ? config : selectProviderModel(config, model));
  }
}

/** Long-lived collaborators shared by all desktop routes. */
export class DesktopServices {
  readonly data: DesktopData;
  readonly pulse: PulseNewsService;
  readonly workflows: DesktopWorkflowRunner;
  readonly scheduler: DesktopWorkflowScheduler;
  readonly dictation: LocalTranscriber;
  /** At most one provider call, upload or command at a time. */
  readonly requests = new SingleFlight();
  /** At most one local Whisper transcription at a time (independent of provider calls). */
  readonly transcriptions = new SingleFlight();
  /** In-memory histories for chats that are not persisted (keyed by agent id). */
  readonly histories = new Map<string, ChatCompletionMessageParam[]>();
  readonly providerFactory: typeof createLocalOpenRouterProvider;

  constructor(readonly options: DesktopServerOptions) {
    this.providerFactory = options.providerFactory ?? createLocalOpenRouterProvider;
    this.data = new DesktopData(options.dataDir ?? process.env.AUTOMATON_USER_DATA_DIR ?? path.join(os.homedir(), ".automaton"), options.vault);
    this.pulse = options.pulseService ?? new PulseNewsService(this.data, options.providerFactory, options.pulseSearch);
    this.workflows = new DesktopWorkflowRunner(this.data, (model) => this.session().open(model));
    this.scheduler = new DesktopWorkflowScheduler(this.data, this.workflows);
    this.dictation = options.localTranscriber ?? createLocalTranscriber({ env: process.env, modelDir: path.join(this.data.dir, "models", "whisper"), exists: (file) => fs.existsSync(file), run: runWhisperCpp });
    options.onWorkflowSchedulerReady?.(this.scheduler);
  }

  session(): ProviderSession {
    return new ProviderSession(this.data, this.providerFactory);
  }
}
