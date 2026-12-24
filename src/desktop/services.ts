import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { byokHeaders, type LocalModelSpec } from "../core/inference-runtime.js";
import { SingleFlight } from "../core/single-flight.js";
import { resolveModel } from "../core/validation.js";
import { DesktopData, type SecretVault } from "../desktop-data.js";
import { BrowserController, type BrowserTransport } from "../infrastructure/browser/browser-controller.js";
import { InferenceCoordinator, defaultModelsDir, type LocalRuntimeController } from "../infrastructure/inference/inference-coordinator.js";
import type { HardwareProbeDeps } from "../infrastructure/inference/hardware-probe.js";
import { createLocalTranscriber, runWhisperCpp, type LocalTranscriber } from "../desktop-dictation.js";
import { PulseNewsService } from "../desktop-pulse-service.js";
import type { PulseSource, PulseTopic } from "../desktop-pulse.js";
import { DesktopWorkflowScheduler } from "../desktop-workflow-scheduler.js";
import { DesktopWorkflowRunner } from "../desktop-workflows.js";
import type { DesktopMonitor } from "../heartbeat/desktop-monitor.js";
import type { ProviderConfig } from "../infrastructure/persistence/desktop-config-store.js";
import { createLocalOpenRouterProvider, LocalProviderError, type LocalProvider } from "../local-provider.js";
import { installGithubSkill } from "../skills/github-quarantine.js";
import type { CommandResult, CommandRisk } from "../coding/terminal.js";
import { WorkspaceIndexer } from "../memory/workspace-indexer.js";
import type { WebSearchResult } from "../infrastructure/web/web-search.js";

export type DesktopServerOptions = {
  dataDir?: string;
  vault?: SecretVault;
  providerFactory?: typeof createLocalOpenRouterProvider;
  skillInstaller?: typeof installGithubSkill;
  pulseSearch?: (topics: PulseTopic[]) => Promise<PulseSource[]>;
  /** Test/injection hook for chat web search (defaults to DuckDuckGo search). */
  webSearch?: (query: string) => Promise<WebSearchResult>;
  desktopMonitor?: DesktopMonitor;
  pulseService?: PulseNewsService;
  localTranscriber?: LocalTranscriber;
  onWorkflowSchedulerReady?: (scheduler: DesktopWorkflowScheduler) => void;
  codeCompleter?: (system: string, user: string) => Promise<string>;
  runCommand?: (root: string, argv: string[], hooks?: { dataDir?: string; risk?: CommandRisk }) => Promise<CommandResult>;
  localRuntime?: LocalRuntimeController;
  prepareLocalRuntime?: boolean;
  modelsDir?: string;
  modelCatalog?: readonly LocalModelSpec[];
  hardwareProbe?: HardwareProbeDeps;
  modelFetch?: typeof fetch;
  detectOllama?: () => Promise<boolean>;
  browserTransport?: BrowserTransport;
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

function unavailable(): Promise<never> {
  return Promise.reject(new Error("Der lokale Browser ist nicht verbunden."));
}

function bindRelease(provider: LocalProvider, release: () => void): LocalProvider {
  let released = false;
  const finish = () => { if (!released) { released = true; release(); } };
  return {
    model: provider.model,
    getMonthlyEstimate: () => provider.getMonthlyEstimate(),
    async complete(messages, tools, options) {
      try { return await provider.complete(messages, tools, options); }
      finally { finish(); }
    },
  };
}

/** First text answer of a completion, or an empty string. */
export async function completeText(
  provider: LocalProvider,
  system: string,
  user: string,
  options?: { maxOutputTokens?: number; temperature?: number; repeatPenalty?: number },
): Promise<string> {
  const result = await provider.complete([{ role: "system", content: system }, { role: "user", content: user }], [], options);
  const message = result.completion.choices[0]?.message;
  const content = typeof message?.content === "string" ? message.content : "";
  if (content.trim()) return content;
  const toolCalls = message && "tool_calls" in message ? message.tool_calls : undefined;
  if (Array.isArray(toolCalls) && toolCalls.length > 0) {
    const first = toolCalls[0];
    if (first && typeof first === "object" && "function" in first && first.function && typeof first.function === "object") {
      const fn = first.function as { name?: unknown; arguments?: unknown };
      return JSON.stringify({ name: fn.name, arguments: fn.arguments ?? {} });
    }
  }
  return content;
}

export const CODING_COMPLETE_OPTIONS = { maxOutputTokens: 4096, temperature: 0.15, repeatPenalty: 1 } as const;

/**
 * One provider interaction. Remembers the API key that was used so error
 * messages can be redacted even when the provider echoes it back.
 */
export class ProviderSession {
  secret: string | undefined;

  constructor(
    private readonly data: DesktopData,
    private readonly factory: typeof createLocalOpenRouterProvider,
    private readonly runtime: InferenceCoordinator,
  ) {}

  async config(): Promise<ProviderConfig> {
    const config = await this.data.providerConfig();
    this.secret = config.apiKey || process.env.OPENAI_API_KEY;
    return config;
  }

  /**
   * Provider for `model`, or for the configured model when omitted.
   * The mode is captured here and kept until `complete` finishes. A local
   * failure never opens the BYOK client, and a BYOK failure never opens
   * the local runtime.
   */
  async open(model?: string): Promise<LocalProvider> {
    const mode = this.runtime.mode();
    const release = this.runtime.acquire(mode);
    try {
      const provider = mode === "local" ? await this.openLocal() : await this.openByok(model);
      return bindRelease(provider, release);
    } catch (error) {
      release();
      throw error;
    }
  }

  private async openLocal(): Promise<LocalProvider> {
    this.secret = undefined;
    const endpoint = await this.runtime.localEndpoint();
    const publicConfig = await this.data.publicConfig().catch(() => null);
    const localEngine = publicConfig?.localEngine === "colibri" ? "colibri" : "llama";
    const provider = this.factory({
      apiKey: "local",
      model: endpoint.modelId,
      baseURL: endpoint.baseUrl,
      inputPriceUsdPerMillion: 0,
      outputPriceUsdPerMillion: 0,
      zeroCost: true,
      localEngine,
      budgetPath: path.join(this.data.dir, "openai-local-budget.json"),
      envPath: path.join(this.data.dir, ".inference-no-env"),
    });
    return {
      model: provider.model,
      getMonthlyEstimate: () => provider.getMonthlyEstimate(),
      complete: async (messages, tools, options) => {
        const startedAt = Date.now();
        const result = await provider.complete(messages, tools, options);
        const usage = result.completion.usage;
        this.runtime.noteLocalUsage({
          promptTokens: usage?.prompt_tokens ?? 0,
          completionTokens: usage?.completion_tokens ?? 0,
          durationMs: Math.max(1, Date.now() - startedAt),
        });
        return result;
      },
    };
  }

  private async openByok(model?: string): Promise<LocalProvider> {
    const config = await this.config();
    const selected = model === undefined ? config : selectProviderModel(config, model);
    return this.factory({ ...selected, defaultHeaders: byokHeaders("anthropic", selected.baseURL) });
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
  readonly runtime: InferenceCoordinator;
  readonly browser: BrowserController;
  private workspace: WorkspaceIndexer | undefined;
  private alive = true;

  constructor(readonly options: DesktopServerOptions) {
    this.providerFactory = options.providerFactory ?? createLocalOpenRouterProvider;
    this.data = new DesktopData(options.dataDir ?? process.env.AUTOMATON_USER_DATA_DIR ?? path.join(os.homedir(), ".automaton"), options.vault);
    this.runtime = new InferenceCoordinator(this.data, options.modelsDir ?? defaultModelsDir(), options.localRuntime, options.modelCatalog, options.hardwareProbe, options.modelFetch, options.detectOllama);
    this.browser = new BrowserController(options.browserTransport ?? { available: false, navigate: unavailable, collect: unavailable, highlight: unavailable, click: unavailable, type: unavailable, scroll: unavailable, extractText: unavailable, close: async () => undefined });
    this.pulse = options.pulseService ?? new PulseNewsService(this.data, this.providerFactory, options.pulseSearch, Date.now, () => this.session().open());
    this.workflows = new DesktopWorkflowRunner(this.data, (model) => this.session().open(model));
    this.scheduler = new DesktopWorkflowScheduler(this.data, this.workflows);
    this.dictation = options.localTranscriber ?? createLocalTranscriber({ env: process.env, modelDir: path.join(this.data.dir, "models", "whisper"), exists: (file) => fs.existsSync(file), run: runWhisperCpp });
    options.onWorkflowSchedulerReady?.(this.scheduler);
  }

  get isOpen(): boolean {
    return this.alive;
  }

  /** Local project index. Created on first use so idle servers do not watch a folder. */
  workspaceIndex(): WorkspaceIndexer {
    return this.workspace ??= new WorkspaceIndexer(this.data.indexDatabase(), this.data.dir);
  }

  /** Stops background chat work before the database connection is dropped. */
  close(): void {
    if (!this.alive) return;
    this.alive = false;
    this.workspace?.close();
    this.data.close();
  }

  session(): ProviderSession {
    return new ProviderSession(this.data, this.providerFactory, this.runtime);
  }
}
