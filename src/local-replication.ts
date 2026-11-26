import { randomUUID } from "node:crypto";
import type BetterSqlite3 from "better-sqlite3";
import type { ChatCompletionTool } from "openai/resources/chat/completions";
import { executeLocalFilesystemTool } from "./local-filesystem.js";
import {
  ensureLocalEconomySchema,
  getLocalProjectBalance,
  getLocalTotalBalance,
  parseUsdMicros,
} from "./local-economy.js";

export const MAX_ACTIVE_CHILDREN = 3;
export const MAX_CHILD_STEPS = 5;
export const MAX_CHILD_STEP_BYTES = 32 * 1024;
export const MAX_CHILD_BUDGET_USD = 1_000_000;
export const CHILD_AGENT_FIXED_POLICY = [
  "You are a specialized local child agent. You cannot create, spawn, or replicate agents.",
  "You have no shell, Conway, wallet, payment, publishing, or arbitrary-network capability.",
  "Prepare only the assigned bounded result for human review; never claim that a file was executed or published.",
].join(" ");

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type SqliteDatabase = BetterSqlite3.Database;
export type ChildAgentStatus = "active" | "paused" | "terminated";

export interface LocalChildAgent {
  id: string;
  name: string;
  specialization: string;
  systemPrompt: string;
  workspacePath: string;
  budgetMicros: number;
  canReplicate: false;
  status: ChildAgentStatus;
  stepsCompleted: number;
  createdAt: string;
  updatedAt: string;
}

export interface ReplicationEligibility {
  eligible: boolean;
  reason: string;
  qualifyingProjectId?: string;
  netProfitMicros: number;
  availableBudgetMicros: number;
  activeChildren: number;
  maxActiveChildren: number;
}

export interface ChildAgentTask {
  id: string;
  agentId: string;
  description: string;
  status: "queued" | "running" | "completed" | "cancelled";
  artifactPath?: string;
  createdAt: string;
}

export const LOCAL_REPLICATION_TOOLS: Extract<ChatCompletionTool, { type: "function" }>[] = [
  { type: "function", function: { name: "replication_check_eligibility", description: "Check the hard SQLite-backed replication success gate and available reserved budget. This does not create an agent.", parameters: { type: "object", properties: {}, additionalProperties: false } } },
  { type: "function", function: { name: "child_agent_spawn", description: "Create one isolated specialized child only after at least one published project with a linked artifact and positive verified project profit, plus positive total net profit. Maximum three active children; budget must be within uncommitted net profit. Child agents cannot replicate.", parameters: { type: "object", properties: { name: { type: "string" }, specialization: { type: "string" }, system_prompt: { type: "string" }, budget_usd: { type: "string", description: "Positive decimal USD amount reserved from available ledger net profit." } }, required: ["name", "specialization", "system_prompt", "budget_usd"], additionalProperties: false } } },
  { type: "function", function: { name: "child_agent_list", description: "List locally persisted child-agent status and reserved budgets.", parameters: { type: "object", properties: {}, additionalProperties: false } } },
  { type: "function", function: { name: "child_agent_pause", description: "Pause an active child agent without deleting its files or releasing its reserved budget.", parameters: { type: "object", properties: { agent_id: { type: "string" } }, required: ["agent_id"], additionalProperties: false } } },
  { type: "function", function: { name: "child_agent_resume", description: "Resume a paused child if the hard maximum of three active children is not exceeded.", parameters: { type: "object", properties: { agent_id: { type: "string" } }, required: ["agent_id"], additionalProperties: false } } },
  { type: "function", function: { name: "child_agent_terminate", description: "Terminate a child agent without deleting its workspace artifacts.", parameters: { type: "object", properties: { agent_id: { type: "string" } }, required: ["agent_id"], additionalProperties: false } } },
  { type: "function", function: { name: "child_agent_delegate", description: "Queue one bounded task for an active child. A child may complete at most five steps and has no recursive replication capability.", parameters: { type: "object", properties: { agent_id: { type: "string" }, task: { type: "string" } }, required: ["agent_id", "task"], additionalProperties: false } } },
  { type: "function", function: { name: "child_agent_run_step", description: "Complete one queued child task by saving the bounded text result as a new file under that child's isolated workspace. This does not execute code, call a provider, or perform external actions.", parameters: { type: "object", properties: { agent_id: { type: "string" }, task_id: { type: "string" }, result: { type: "string", description: "Text result, maximum 32 KiB; stored but never executed." } }, required: ["agent_id", "task_id", "result"], additionalProperties: false } } },
];

const TOOL_NAMES = new Set(LOCAL_REPLICATION_TOOLS.map((tool) => tool.function.name));

/** Additive SQLite schema; all creation is idempotent and uses the shared state DB. */
export function ensureLocalReplicationSchema(db: SqliteDatabase): void {
  ensureLocalEconomySchema(db);
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS local_child_agents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
      specialization TEXT NOT NULL CHECK(length(specialization) BETWEEN 1 AND 240),
      system_prompt TEXT NOT NULL CHECK(length(system_prompt) BETWEEN 1 AND 6000),
      workspace_path TEXT NOT NULL UNIQUE,
      budget_microusd INTEGER NOT NULL CHECK(budget_microusd > 0),
      can_replicate INTEGER NOT NULL DEFAULT 0 CHECK(can_replicate = 0),
      status TEXT NOT NULL CHECK(status IN ('active','paused','terminated')),
      steps_completed INTEGER NOT NULL DEFAULT 0 CHECK(steps_completed BETWEEN 0 AND ${MAX_CHILD_STEPS}),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_local_child_agents_status ON local_child_agents(status);
    CREATE TABLE IF NOT EXISTS local_child_agent_tasks (
      id TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL REFERENCES local_child_agents(id),
      description TEXT NOT NULL CHECK(length(description) BETWEEN 1 AND 2000),
      status TEXT NOT NULL CHECK(status IN ('queued','running','completed','cancelled')),
      artifact_path TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_local_child_tasks_agent ON local_child_agent_tasks(agent_id,status,created_at);
  `);
}

export function checkReplicationEligibility(db: SqliteDatabase): ReplicationEligibility {
  ensureLocalReplicationSchema(db);
  const balance = getLocalTotalBalance(db);
  const rows = db.prepare(`
    SELECT p.id
    FROM local_economy_projects p
    WHERE p.status = 'published'
      AND EXISTS (SELECT 1 FROM local_economy_artifacts a WHERE a.project_id = p.id)
    ORDER BY p.updated_at DESC, p.id
  `).all() as { id: string }[];
  const qualifyingProjectId = rows.find((row) => getLocalProjectBalance(db, row.id).netProfitMicros > 0)?.id;
  const activeChildren = (db.prepare("SELECT COUNT(*) AS n FROM local_child_agents WHERE status='active'").get() as { n: number }).n;
  const committedBudgetMicros = (db.prepare("SELECT COALESCE(SUM(budget_microusd),0) AS n FROM local_child_agents WHERE status IN ('active','paused')").get() as { n: number }).n;
  const availableBudgetMicros = Math.max(0, balance.netProfitMicros - committedBudgetMicros);
  let reason = "Replication gate passed: a published artifact has positive ledger profit and total net profit is positive.";
  if (!qualifyingProjectId) reason = "Blocked: no published project with a linked artifact and positive project net profit is recorded.";
  else if (balance.netProfitMicros <= 0) reason = "Blocked: total persisted net profit must be greater than zero.";
  else if (activeChildren >= MAX_ACTIVE_CHILDREN) reason = `Blocked: the hard limit of ${MAX_ACTIVE_CHILDREN} active child agents is reached.`;
  else if (availableBudgetMicros <= 0) reason = "Blocked: no uncommitted positive ledger profit remains for a child budget.";
  return {
    eligible: Boolean(qualifyingProjectId) && balance.netProfitMicros > 0 && activeChildren < MAX_ACTIVE_CHILDREN && availableBudgetMicros > 0,
    reason,
    ...(qualifyingProjectId ? { qualifyingProjectId } : {}),
    netProfitMicros: balance.netProfitMicros,
    availableBudgetMicros,
    activeChildren,
    maxActiveChildren: MAX_ACTIVE_CHILDREN,
  };
}

export function listChildAgents(db: SqliteDatabase): LocalChildAgent[] {
  ensureLocalReplicationSchema(db);
  const rows = db.prepare(`SELECT id,name,specialization,system_prompt,workspace_path,budget_microusd,can_replicate,status,steps_completed,created_at,updated_at
    FROM local_child_agents ORDER BY created_at,id`).all() as ChildAgentRow[];
  return rows.map(deserializeAgent);
}

export function getChildAgent(db: SqliteDatabase, agentId: string): LocalChildAgent | undefined {
  ensureLocalReplicationSchema(db);
  if (!isUuid(agentId)) return undefined;
  const row = db.prepare(`SELECT id,name,specialization,system_prompt,workspace_path,budget_microusd,can_replicate,status,steps_completed,created_at,updated_at
    FROM local_child_agents WHERE id=?`).get(agentId) as ChildAgentRow | undefined;
  return row ? deserializeAgent(row) : undefined;
}

/** Creation is fail-closed: reserve budget and active slot transactionally, then create an isolated workspace via the hardened workspace tool. */
export async function spawnChildAgent(
  db: SqliteDatabase,
  workspaceRoot: string,
  input: { name: string; specialization: string; systemPrompt: string; budgetUsd: string },
): Promise<LocalChildAgent> {
  ensureLocalReplicationSchema(db);
  const name = requireText(input.name, "name", 80);
  const specialization = requireText(input.specialization, "specialization", 240);
  const requestedPrompt = requireText(input.systemPrompt, "system prompt", 4_000);
  const systemPrompt = `${requestedPrompt}\n\n${CHILD_AGENT_FIXED_POLICY}`;
  const budgetMicros = parseUsdMicros(input.budgetUsd);
  if (budgetMicros > MAX_CHILD_BUDGET_USD * 1_000_000) throw new ReplicationError("Child budget exceeds the hard per-agent ceiling.");
  const id = randomUUID();
  const workspacePath = `agents/${id}`;
  const reserveAndInsert = db.transaction(() => {
    const gate = checkReplicationEligibility(db);
    if (!gate.eligible) throw new ReplicationError(gate.reason);
    if (budgetMicros > gate.availableBudgetMicros) throw new ReplicationError("Requested child budget exceeds uncommitted positive ledger profit.");
    db.prepare(`INSERT INTO local_child_agents (id,name,specialization,system_prompt,workspace_path,budget_microusd,can_replicate,status)
      VALUES (?,?,?,?,?,?,0,'active')`).run(id, name, specialization, systemPrompt, workspacePath, budgetMicros);
  }).immediate;
  reserveAndInsert();

  const manifest = [
    `# ${name}`,
    "",
    `- Agent ID: ${id}`,
    `- Specialization: ${specialization}`,
    `- Reserved budget (USD micros): ${budgetMicros}`,
    "- Can replicate: false",
    "- Status: active",
    "",
    "## Child system prompt",
    systemPrompt,
    "",
    "This directory is private to this child agent. Steps are bounded, text-only artifacts; no scripts are executed.",
  ].join("\n");
  const writeResult = await executeLocalFilesystemTool("workspace_write", JSON.stringify({ path: `${workspacePath}/AGENT.md`, content: manifest }), workspaceRoot);
  if (!writeResult.startsWith("Wrote ")) {
    db.prepare("UPDATE local_child_agents SET status='terminated',updated_at=datetime('now') WHERE id=?").run(id);
    throw new ReplicationError(`Could not safely create the isolated child workspace: ${writeResult.slice(0, 200)}`);
  }
  const agent = getChildAgent(db, id);
  if (!agent) throw new ReplicationError("Child agent reservation could not be read back.");
  return agent;
}

export function pauseChildAgent(db: SqliteDatabase, agentId: string): LocalChildAgent {
  return changeChildStatus(db, agentId, "paused");
}

export function resumeChildAgent(db: SqliteDatabase, agentId: string): LocalChildAgent {
  ensureLocalReplicationSchema(db);
  const change = db.transaction(() => {
    const agent = getChildAgent(db, agentId);
    if (!agent) throw new ReplicationError("Child agent does not exist.");
    if (agent.status === "terminated") throw new ReplicationError("A terminated child cannot be resumed.");
    if (agent.status !== "paused") throw new ReplicationError("Only a paused child agent can be resumed.");
    const active = (db.prepare("SELECT COUNT(*) AS n FROM local_child_agents WHERE status='active'").get() as { n: number }).n;
    if (active >= MAX_ACTIVE_CHILDREN) throw new ReplicationError(`The hard limit of ${MAX_ACTIVE_CHILDREN} active child agents would be exceeded.`);
    db.prepare("UPDATE local_child_agents SET status='active',updated_at=datetime('now') WHERE id=?").run(agentId);
  }).immediate;
  change();
  return getChildAgent(db, agentId)!;
}

export function terminateChildAgent(db: SqliteDatabase, agentId: string): LocalChildAgent {
  return changeChildStatus(db, agentId, "terminated");
}

export function delegateChildAgentTask(db: SqliteDatabase, agentId: string, description: string): ChildAgentTask {
  ensureLocalReplicationSchema(db);
  const task = requireText(description, "task", 2_000);
  const id = randomUUID();
  const createTask = db.transaction(() => {
    const agent = getChildAgent(db, agentId);
    if (!agent || agent.status !== "active") throw new ReplicationError("Only an active child agent can receive a task.");
    if (agent.canReplicate) throw new ReplicationError("Child-agent recursion is forbidden.");
    const n = (db.prepare("SELECT COUNT(*) AS n FROM local_child_agent_tasks WHERE agent_id=?").get(agentId) as { n: number }).n;
    if (n >= MAX_CHILD_STEPS) throw new ReplicationError(`Child agent has reached its hard limit of ${MAX_CHILD_STEPS} tasks/steps.`);
    const pending = (db.prepare("SELECT COUNT(*) AS n FROM local_child_agent_tasks WHERE agent_id=? AND status IN ('queued','running')").get(agentId) as { n: number }).n;
    if (pending > 0) throw new ReplicationError("Complete or terminate the child's pending task before delegating another.");
    db.prepare("INSERT INTO local_child_agent_tasks (id,agent_id,description,status) VALUES (?,?,?,'queued')").run(id, agentId, task);
  }).immediate;
  createTask();
  return getChildTask(db, id)!;
}

/** Complete a single queued step as inert text under workspace/agents/<id>/steps/. Never runs generated code. */
export async function runChildAgentStep(
  db: SqliteDatabase,
  workspaceRoot: string,
  agentId: string,
  taskId: string,
  result: string,
): Promise<{ task: ChildAgentTask; artifact: string }> {
  ensureLocalReplicationSchema(db);
  if (!isUuid(taskId) || typeof result !== "string" || !result.trim() || Buffer.byteLength(result, "utf8") > MAX_CHILD_STEP_BYTES || result.includes("\0")) {
    throw new ReplicationError(`Step result must be non-empty plain text of at most ${MAX_CHILD_STEP_BYTES} bytes.`);
  }
  const claim = db.transaction(() => {
    const agent = getChildAgent(db, agentId);
    if (!agent || agent.status !== "active") throw new ReplicationError("Only an active child agent can run a step.");
    if (agent.canReplicate) throw new ReplicationError("Child-agent recursion is forbidden.");
    if (agent.stepsCompleted >= MAX_CHILD_STEPS) throw new ReplicationError(`Child agent has reached its hard limit of ${MAX_CHILD_STEPS} steps.`);
    const task = getChildTask(db, taskId);
    if (!task || task.agentId !== agentId || task.status !== "queued") throw new ReplicationError("The task is not queued for this child agent.");
    db.prepare("UPDATE local_child_agent_tasks SET status='running' WHERE id=? AND status='queued'").run(taskId);
    return { agent, task };
  }).immediate;
  const claimed = claim();
  const relativeArtifact = `${claimed.agent.workspacePath}/steps/${taskId}.md`;
  const content = `# ${claimed.task.description}\n\n${result.trim()}\n`;
  const writeResult = await executeLocalFilesystemTool("workspace_write", JSON.stringify({ path: relativeArtifact, content }), workspaceRoot);
  if (!writeResult.startsWith("Wrote ")) {
    db.prepare("UPDATE local_child_agent_tasks SET status='queued' WHERE id=? AND status='running'").run(taskId);
    throw new ReplicationError(`Child step could not safely save its workspace result: ${writeResult.slice(0, 200)}`);
  }
  const finish = db.transaction(() => {
    const agent = getChildAgent(db, agentId);
    if (!agent || agent.status !== "active") {
      const nextStatus = agent?.status === "terminated" ? "cancelled" : "queued";
      db.prepare("UPDATE local_child_agent_tasks SET status=?,completed_at=CASE WHEN ?='cancelled' THEN datetime('now') ELSE NULL END WHERE id=? AND status='running'")
        .run(nextStatus, nextStatus, taskId);
      return false;
    }
    db.prepare("UPDATE local_child_agent_tasks SET status='completed',artifact_path=?,completed_at=datetime('now') WHERE id=? AND status='running'")
      .run(relativeArtifact, taskId);
    db.prepare("UPDATE local_child_agents SET steps_completed=steps_completed+1,updated_at=datetime('now') WHERE id=? AND steps_completed < ?")
      .run(agentId, MAX_CHILD_STEPS);
    return true;
  }).immediate;
  if (!finish()) throw new ReplicationError("Child was paused or terminated before the step could be committed.");
  return { task: getChildTask(db, taskId)!, artifact: `workspace/${relativeArtifact}` };
}

export async function executeLocalReplicationTool(
  name: string,
  rawArguments: string,
  db: SqliteDatabase,
  workspaceRoot: string,
): Promise<string> {
  if (!TOOL_NAMES.has(name)) return `Replication tool '${name}' is not available.`;
  try {
    const args = parseObject(rawArguments);
    if (name === "replication_check_eligibility") return JSON.stringify(checkReplicationEligibility(db));
    if (name === "child_agent_list") {
      return JSON.stringify(listChildAgents(db).map(({ id, name, specialization, workspacePath, budgetMicros, canReplicate, status, stepsCompleted, createdAt, updatedAt }) => ({ id, name, specialization, workspacePath: `workspace/${workspacePath}/`, budgetMicros, canReplicate, status, stepsCompleted, createdAt, updatedAt })));
    }
    if (name === "child_agent_spawn") {
      const agent = await spawnChildAgent(db, workspaceRoot, {
        name: requireArg(args.name, "name"),
        specialization: requireArg(args.specialization, "specialization"),
        systemPrompt: requireArg(args.system_prompt, "system_prompt"),
        budgetUsd: requireArg(args.budget_usd, "budget_usd"),
      });
      return JSON.stringify({ id: agent.id, name: agent.name, specialization: agent.specialization, systemPrompt: agent.systemPrompt, workspacePath: `workspace/${agent.workspacePath}/`, budgetMicros: agent.budgetMicros, canReplicate: agent.canReplicate, status: agent.status });
    }
    const agentId = requireArg(args.agent_id, "agent_id");
    if (name === "child_agent_pause") return JSON.stringify(pauseChildAgent(db, agentId));
    if (name === "child_agent_resume") return JSON.stringify(resumeChildAgent(db, agentId));
    if (name === "child_agent_terminate") return JSON.stringify(terminateChildAgent(db, agentId));
    if (name === "child_agent_delegate") return JSON.stringify(delegateChildAgentTask(db, agentId, requireArg(args.task, "task")));
    if (name === "child_agent_run_step") {
      return JSON.stringify(await runChildAgentStep(db, workspaceRoot, agentId, requireArg(args.task_id, "task_id"), requireArg(args.result, "result")));
    }
    return `Replication tool '${name}' is not available.`;
  } catch (error) {
    return `Replication operation refused or failed safely: ${error instanceof ReplicationError ? error.message : "invalid arguments or database/filesystem error"}`;
  }
}

interface ChildAgentRow {
  id: string; name: string; specialization: string; system_prompt: string; workspace_path: string;
  budget_microusd: number; can_replicate: number; status: string; steps_completed: number; created_at: string; updated_at: string;
}
interface ChildTaskRow { id: string; agent_id: string; description: string; status: string; artifact_path: string | null; created_at: string; }

class ReplicationError extends Error {}

function changeChildStatus(db: SqliteDatabase, agentId: string, status: "paused" | "terminated"): LocalChildAgent {
  ensureLocalReplicationSchema(db);
  const change = db.transaction(() => {
    const agent = getChildAgent(db, agentId);
    if (!agent) throw new ReplicationError("Child agent does not exist.");
    if (agent.status === "terminated") throw new ReplicationError("A terminated child cannot be changed or resumed.");
    if (status === "paused" && agent.status !== "active") throw new ReplicationError("Only an active child can be paused.");
    db.prepare("UPDATE local_child_agents SET status=?,updated_at=datetime('now') WHERE id=?").run(status, agentId);
    if (status === "terminated") db.prepare("UPDATE local_child_agent_tasks SET status='cancelled',completed_at=datetime('now') WHERE agent_id=? AND status IN ('queued','running')").run(agentId);
  }).immediate;
  change();
  return getChildAgent(db, agentId)!;
}

function getChildTask(db: SqliteDatabase, id: string): ChildAgentTask | undefined {
  const row = db.prepare("SELECT id,agent_id,description,status,artifact_path,created_at FROM local_child_agent_tasks WHERE id=?").get(id) as ChildTaskRow | undefined;
  if (!row) return undefined;
  return { id: row.id, agentId: row.agent_id, description: row.description, status: assertTaskStatus(row.status), ...(row.artifact_path ? { artifactPath: row.artifact_path } : {}), createdAt: row.created_at };
}

function deserializeAgent(row: ChildAgentRow): LocalChildAgent {
  if (row.can_replicate !== 0) throw new ReplicationError("Child-agent recursive replication invariant was violated.");
  return { id: row.id, name: row.name, specialization: row.specialization, systemPrompt: row.system_prompt, workspacePath: row.workspace_path, budgetMicros: row.budget_microusd, canReplicate: false, status: assertChildStatus(row.status), stepsCompleted: row.steps_completed, createdAt: row.created_at, updatedAt: row.updated_at };
}
function assertChildStatus(value: string): ChildAgentStatus {
  if (value !== "active" && value !== "paused" && value !== "terminated") throw new ReplicationError("Child-agent status is invalid.");
  return value;
}
function assertTaskStatus(value: string): ChildAgentTask["status"] {
  if (value !== "queued" && value !== "running" && value !== "completed" && value !== "cancelled") throw new ReplicationError("Child-agent task status is invalid.");
  return value;
}
function isUuid(value: string): boolean { return typeof value === "string" && UUID_PATTERN.test(value); }
function parseObject(raw: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(raw || "{}"); } catch { throw new ReplicationError("arguments must be valid JSON."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ReplicationError("arguments must be a JSON object.");
  return value as Record<string, unknown>;
}
function requireArg(value: unknown, name: string): string {
  return requireText(value, name, 4_000);
}
function requireText(value: unknown, name: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max || value.includes("\0")) throw new ReplicationError(`${name} must contain 1-${max} characters.`);
  return value.trim();
}
