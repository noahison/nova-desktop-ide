import path from "node:path";
import type Database from "better-sqlite3";
import { createDatabase } from "./state/database.js";
import { SpendTracker } from "./agent/spend-tracker.js";
import { budgetState, LOCAL_SPEND_LIMIT_USD } from "./core/budget.js";
import { EventLog } from "./core/event-log.js";
import { getLocalUsageSummary } from "./local-provider.js";
import { getActiveSkillInstructions } from "./skills/loader.js";
import { DesktopChats } from "./desktop-chat.js";
import type { ByokProviderId } from "./core/inference-runtime.js";
import { DesktopConfigStore, type SecretVault } from "./infrastructure/persistence/desktop-config-store.js";
import { DocumentRepository } from "./infrastructure/persistence/document-repository.js";
import { PromptRepository } from "./infrastructure/persistence/prompt-repository.js";
import { WorkflowRepository } from "./infrastructure/persistence/workflow-repository.js";
import { ApprovalService } from "./infrastructure/persistence/approval-service.js";
import { AgentRepository } from "./infrastructure/persistence/agent-repository.js";
import { PreferenceRepository } from "./infrastructure/persistence/preference-repository.js";
import { RuntimeReadModel } from "./infrastructure/persistence/runtime-read-model.js";
import { studioDatabase } from "./infrastructure/persistence/studio-schema.js";

export { DesktopConfigError, DesktopSecretError, type SecretVault } from "./infrastructure/persistence/desktop-config-store.js";

type Repositories = {
  documents: DocumentRepository;
  prompts: PromptRepository;
  workflows: WorkflowRepository;
  approvals: ApprovalService;
  agents: AgentRepository;
  preferences: PreferenceRepository;
  runtime: RuntimeReadModel;
  chats: DesktopChats;
};

/**
 * Facade over the desktop persistence adapters. The SQLite connection and the
 * repositories are created lazily and dropped together on `close()`.
 */
export class DesktopData {
  private db: ReturnType<typeof createDatabase> | undefined;
  private repos: Repositories | undefined;
  private readonly events = new EventLog();
  private readonly settings: DesktopConfigStore;

  constructor(readonly dir: string, vault?: SecretVault) {
    if (!path.isAbsolute(dir)) throw new Error("Absolute userData path required");
    this.settings = new DesktopConfigStore(dir, vault, (message) => this.log(message));
    this.log("NOVA Desktop IDE gestartet; lokale Sicherheitsprüfungen aktiv.");
  }

  get configPath(): string { return this.settings.configPath; }

  private database() { return this.db ??= createDatabase(path.join(this.dir, "state.db")); }

  private repositories(): Repositories {
    if (this.repos) return this.repos;
    const db = this.database();
    const documents = new DocumentRepository(db.raw);
    this.repos = {
      documents,
      prompts: new PromptRepository(db.raw),
      workflows: new WorkflowRepository(db.raw),
      approvals: new ApprovalService(db, this.dir, documents, (message) => this.log(message)),
      agents: new AgentRepository(db.raw),
      preferences: new PreferenceRepository(db),
      runtime: new RuntimeReadModel(db.raw),
      chats: new DesktopChats(db.raw),
    };
    return this.repos;
  }

  chats() { return this.repositories().chats; }
  /** Shared SQLite connection for the locally persisted Pulse news index. */
  pulseDatabase(): Database.Database { return this.database().raw; }
  /** Shared connection with the studio tables (workflows, approvals, …) guaranteed to exist. */
  studioDatabase(): Database.Database { return studioDatabase(this.database().raw); }
  close() { this.db?.close(); this.db = undefined; this.repos = undefined; }

  log(message: string) { this.events.add(message); }
  logs() { return this.events.recent(); }

  publicConfig() { return this.settings.publicConfig(); }
  providerConfig() { return this.settings.providerConfig(); }
  saveConfig(input: Record<string, unknown>) { return this.settings.save(input); }
  byokProvider(): ByokProviderId | null { return this.settings.byokProvider(); }
  activateByok(input: { provider: ByokProviderId; apiKey?: string; baseURL: string; model: string }) { return this.settings.activateByok(input); }

  async status() {
    const spend = new SpendTracker(this.database().raw);
    const usage = getLocalUsageSummary(this.settings.budgetPath);
    const dailyLimitUsd = this.settings.dailyLimitUsd();
    return {
      agent: "stopped",
      heartbeat: "stopped",
      autonomousAvailable: false,
      heartbeatAvailable: false,
      selfModificationAvailable: false,
      reason: "Autonomer Agent und Selbstmodifikation sind nicht verbunden; Workflow-Zeitpläne werden separat freigegeben.",
      monthlyEstimatedUsd: usage.monthlyUsd,
      dailyEstimatedUsd: usage.dailyUsd,
      monthlyLimitUsd: LOCAL_SPEND_LIMIT_USD,
      dailyLimitUsd,
      budgetState: budgetState({ monthlyUsd: usage.monthlyUsd, dailyUsd: usage.dailyUsd, monthlyLimitUsd: LOCAL_SPEND_LIMIT_USD, dailyLimitUsd }),
      legacyInferenceCents: spend.getDailySpend("inference"),
      legacyTransferCents: spend.getDailySpend("transfer"),
      legacyX402Cents: spend.getDailySpend("x402"),
    };
  }

  documents(query = "") { return this.repositories().documents.search(query); }
  saveDocument(input: Record<string, unknown>) { return this.repositories().documents.save(input); }
  deleteDocument(id: string) { return this.repositories().documents.delete(id); }

  prompts() { return this.repositories().prompts.list(); }
  promptVersion(id: string, version: number) { return this.repositories().prompts.version(id, version); }
  savePrompt(input: Record<string, unknown>) { return this.repositories().prompts.save(input); }

  workflows() { return this.repositories().workflows.list(); }
  workflow(id: string) { return this.repositories().workflows.find(id); }
  saveWorkflow(input: Record<string, unknown>) { return this.repositories().workflows.save(input); }

  quarantinedSkills() { return this.repositories().approvals.quarantinedSkills(); }
  proposeSkill(id: unknown) { return this.repositories().approvals.proposeSkill(id); }
  approvals() { return this.repositories().approvals.list(); }
  createApproval(input: Record<string, unknown>) { return this.repositories().approvals.create(input); }
  decideApproval(input: Record<string, unknown>) { return this.repositories().approvals.decide(input); }

  selectedSkillInstructions(names: string[]) {
    const selected = this.database().getSkills(true).filter((skill) => names.includes(skill.name)).map((skill) => ({ ...skill, autoActivate: true }));
    return getActiveSkillInstructions(selected);
  }

  agents() { return this.repositories().agents.list(); }
  agent(id: string) { return this.repositories().agents.find(id); }
  saveAgent(input: Record<string, unknown>) { return this.repositories().agents.save(input); }

  onboardingCompleted() { return this.repositories().preferences.onboardingCompleted(); }
  completeOnboarding() { return this.repositories().preferences.completeOnboarding(); }
  proOnboardingCompleted() { return this.repositories().preferences.proOnboardingCompleted(); }
  completeProOnboarding() { return this.repositories().preferences.completeProOnboarding(); }
  sidebarPreferences() { return this.repositories().preferences.sidebar(); }
  setSidebarPreference(name: unknown, collapsed: unknown) { return this.repositories().preferences.setSidebar(name, collapsed); }
  mode() { return this.repositories().preferences.mode(); }
  setMode(value: unknown) {
    const mode = this.repositories().preferences.setMode(value);
    this.settings.setUiMode(mode);
    return mode;
  }
  codeWorkspace() { return this.repositories().preferences.codeWorkspace(); }
  setCodeWorkspace(root: string) { return this.repositories().preferences.setCodeWorkspace(root); }
  projectContext() { return this.repositories().preferences.projectContext(); }
  setProjectContext(paths: unknown) { return this.repositories().preferences.setProjectContext(paths); }
  workspaceRag() { return this.repositories().preferences.workspaceRag(); }
  setWorkspaceRag(enabled: unknown) { return this.repositories().preferences.setWorkspaceRag(enabled); }
  /** Shared SQLite connection for the local workspace chunk index. */
  indexDatabase(): Database.Database { return this.database().raw; }

  tasks() { return this.repositories().runtime.tasks(); }
  audit() { return this.repositories().runtime.audit(); }
  memory(query: string) { return this.repositories().runtime.memory(query); }
  deleteMemory(kind: string, id: string) {
    const deleted = this.repositories().runtime.deleteMemory(kind, id);
    if (deleted) this.log("Ein einzelner Gedächtniseintrag wurde gelöscht.");
    return deleted;
  }
}
