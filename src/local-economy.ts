import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type BetterSqlite3 from "better-sqlite3";
import type { ChatCompletionTool } from "openai/resources/chat/completions";

export const LOCAL_PROJECT_STATUSES = ["idea", "in_progress", "ready_for_review", "published"] as const;
export type LocalProjectStatus = typeof LOCAL_PROJECT_STATUSES[number];
export const LOCAL_LEDGER_TYPES = ["revenue", "api_cost", "other_cost"] as const;
export type LocalLedgerType = typeof LOCAL_LEDGER_TYPES[number];
export const LOCAL_ECONOMY_TOOLS: Extract<ChatCompletionTool, { type: "function" }>[] = [
  {
    type: "function",
    function: {
      name: "project_create",
      description: "Create one local project record for the current goal. This does not publish, sell, or spend money.",
      parameters: { type: "object", properties: { title: { type: "string" }, description: { type: "string" } }, required: ["title", "description"], additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "project_set_status",
      description: "Set the current project's local workflow status. The agent may use idea, in_progress, or ready_for_review only; publishing remains a manual action.",
      parameters: { type: "object", properties: { project_id: { type: "string" }, status: { type: "string", enum: ["idea", "in_progress", "ready_for_review"] } }, required: ["project_id", "status"], additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "project_link_artifact",
      description: "Link an existing regular file inside workspace/ to a project. Absolute paths, traversal, symlinks and files outside workspace are refused.",
      parameters: { type: "object", properties: { project_id: { type: "string" }, path: { type: "string", description: "Relative file path inside workspace/" } }, required: ["project_id", "path"], additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "project_balance",
      description: "Read the project's persisted ledger totals and net profit. Never infer or claim income not recorded in the ledger.",
      parameters: { type: "object", properties: { project_id: { type: "string" } }, required: ["project_id"], additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "economy_total_balance",
      description: "Read persisted revenue, costs and net profit across all local projects. The ledger is the only source of economic claims.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
];

const MICRO_USD = 1_000_000;
type SqliteDatabase = BetterSqlite3.Database;

export interface LocalProject {
  id: string;
  title: string;
  description: string;
  status: LocalProjectStatus;
  artifacts: string[];
  createdAt: string;
  updatedAt: string;
}
export interface LocalBalance {
  revenueMicros: number;
  apiCostMicros: number;
  otherCostMicros: number;
  totalCostMicros: number;
  netProfitMicros: number;
  currency: "USD";
}
export interface LedgerEntryInput {
  projectId: string;
  type: LocalLedgerType;
  amountMicros: number;
  note: string;
  estimated?: boolean;
}

class EconomyError extends Error {}

/** Idempotent additive schema, shared with the existing Automaton state database. */
export function ensureLocalEconomySchema(db: SqliteDatabase): void {
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS local_economy_projects (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
      description TEXT NOT NULL CHECK(length(description) BETWEEN 1 AND 4000),
      status TEXT NOT NULL CHECK(status IN ('idea','in_progress','ready_for_review','published')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS local_economy_artifacts (
      project_id TEXT NOT NULL REFERENCES local_economy_projects(id) ON DELETE CASCADE,
      path TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY(project_id, path)
    );
    CREATE TABLE IF NOT EXISTS local_economy_ledger (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES local_economy_projects(id),
      entry_type TEXT NOT NULL CHECK(entry_type IN ('revenue','api_cost','other_cost')),
      amount_microusd INTEGER NOT NULL CHECK(amount_microusd > 0),
      estimated INTEGER NOT NULL DEFAULT 0 CHECK(estimated IN (0,1)),
      note TEXT NOT NULL CHECK(length(note) BETWEEN 1 AND 1000),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_local_economy_ledger_project ON local_economy_ledger(project_id, entry_type);
    CREATE TABLE IF NOT EXISTS local_economy_goal_projects (
      goal_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES local_economy_projects(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
}

export function createLocalProject(
  db: SqliteDatabase,
  input: { title: string; description: string; status?: LocalProjectStatus },
): LocalProject {
  ensureLocalEconomySchema(db);
  const title = requireText(input.title, "title", 120);
  const description = requireText(input.description, "description", 4_000);
  const status = input.status ?? "idea";
  assertProjectStatus(status);
  const id = randomUUID();
  db.prepare("INSERT INTO local_economy_projects (id,title,description,status) VALUES (?,?,?,?)")
    .run(id, title, description, status);
  return getLocalProject(db, id)!;
}

export function getLocalProject(db: SqliteDatabase, projectId: string): LocalProject | undefined {
  ensureLocalEconomySchema(db);
  const row = db.prepare("SELECT id,title,description,status,created_at,updated_at FROM local_economy_projects WHERE id=?")
    .get(projectId) as { id: string; title: string; description: string; status: string; created_at: string; updated_at: string } | undefined;
  if (!row) return undefined;
  const artifacts = db.prepare("SELECT path FROM local_economy_artifacts WHERE project_id=? ORDER BY created_at,path")
    .all(projectId) as { path: string }[];
  return { id: row.id, title: row.title, description: row.description, status: assertProjectStatus(row.status), artifacts: artifacts.map((item) => item.path), createdAt: row.created_at, updatedAt: row.updated_at };
}

export function updateLocalProjectStatus(db: SqliteDatabase, projectId: string, status: LocalProjectStatus): void {
  ensureLocalEconomySchema(db);
  if (!getLocalProject(db, projectId)) throw new EconomyError("Project does not exist.");
  assertProjectStatus(status);
  db.prepare("UPDATE local_economy_projects SET status=?,updated_at=datetime('now') WHERE id=?").run(status, projectId);
}

/** Verifies every path component and canonical path before storing a workspace-relative artifact. */
export async function linkLocalProjectArtifact(
  db: SqliteDatabase,
  projectId: string,
  relativePath: string,
  workspaceRoot: string,
): Promise<string> {
  ensureLocalEconomySchema(db);
  if (!getLocalProject(db, projectId)) throw new EconomyError("Project does not exist.");
  const safeRelative = validateArtifactPath(relativePath);
  const root = path.resolve(workspaceRoot);
  let rootStat;
  try { rootStat = await fs.lstat(root); } catch { throw new EconomyError("Workspace is unavailable."); }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new EconomyError("Workspace root must be a real directory.");
  const realRoot = await fs.realpath(root);
  const segments = safeRelative.split("/");
  let current = root;
  for (let index = 0; index < segments.length; index++) {
    current = path.join(current, segments[index]!);
    let stat;
    try { stat = await fs.lstat(current); } catch { throw new EconomyError("Artifact file does not exist inside workspace."); }
    if (stat.isSymbolicLink()) throw new EconomyError("Symlink artifacts are not allowed.");
    if (index < segments.length - 1 && !stat.isDirectory()) throw new EconomyError("Artifact parent is not a directory.");
    if (index === segments.length - 1 && (!stat.isFile() || stat.nlink > 1)) throw new EconomyError("Artifact must be a regular, non-hardlinked file.");
    const real = await fs.realpath(current);
    assertInside(realRoot, real);
  }
  db.prepare("INSERT OR IGNORE INTO local_economy_artifacts (project_id,path) VALUES (?,?)").run(projectId, safeRelative);
  return safeRelative;
}

export function recordLocalLedgerEntry(db: SqliteDatabase, input: LedgerEntryInput): string {
  ensureLocalEconomySchema(db);
  if (!getLocalProject(db, input.projectId)) throw new EconomyError("Project does not exist.");
  if (!(LOCAL_LEDGER_TYPES as readonly string[]).includes(input.type)) throw new EconomyError("Ledger type is invalid.");
  if (!Number.isSafeInteger(input.amountMicros) || input.amountMicros <= 0) throw new EconomyError("Ledger amount must be a positive safe integer in micro-USD.");
  const note = requireText(input.note, "note", 1_000);
  const id = randomUUID();
  db.prepare("INSERT INTO local_economy_ledger (id,project_id,entry_type,amount_microusd,estimated,note) VALUES (?,?,?,?,?,?)")
    .run(id, input.projectId, input.type, input.amountMicros, input.estimated ? 1 : 0, note);
  return id;
}

export function parseUsdMicros(value: string): number {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,8})(?:\.\d{1,6})?$/.test(value)) {
    throw new EconomyError("Amount must be a non-negative USD decimal with at most six fractional digits.");
  }
  const [whole, fractional = ""] = value.split(".");
  const micros = Number(whole) * MICRO_USD + Number(fractional.padEnd(6, "0"));
  if (!Number.isSafeInteger(micros) || micros <= 0) throw new EconomyError("Amount must be greater than zero and within the supported range.");
  return micros;
}

export function getLocalProjectBalance(db: SqliteDatabase, projectId: string): LocalBalance {
  ensureLocalEconomySchema(db);
  if (!getLocalProject(db, projectId)) throw new EconomyError("Project does not exist.");
  return aggregateBalance(db.prepare(`SELECT
    COALESCE(SUM(CASE WHEN entry_type='revenue' THEN amount_microusd ELSE 0 END),0) AS revenue,
    COALESCE(SUM(CASE WHEN entry_type='api_cost' THEN amount_microusd ELSE 0 END),0) AS api_cost,
    COALESCE(SUM(CASE WHEN entry_type='other_cost' THEN amount_microusd ELSE 0 END),0) AS other_cost
    FROM local_economy_ledger WHERE project_id=?`).get(projectId) as Record<string, number>);
}

export function getLocalTotalBalance(db: SqliteDatabase): LocalBalance {
  ensureLocalEconomySchema(db);
  return aggregateBalance(db.prepare(`SELECT
    COALESCE(SUM(CASE WHEN entry_type='revenue' THEN amount_microusd ELSE 0 END),0) AS revenue,
    COALESCE(SUM(CASE WHEN entry_type='api_cost' THEN amount_microusd ELSE 0 END),0) AS api_cost,
    COALESCE(SUM(CASE WHEN entry_type='other_cost' THEN amount_microusd ELSE 0 END),0) AS other_cost
    FROM local_economy_ledger`).get() as Record<string, number>);
}

export function getProjectForLocalGoal(db: SqliteDatabase, goalId: string): string | undefined {
  ensureLocalEconomySchema(db);
  return (db.prepare("SELECT project_id FROM local_economy_goal_projects WHERE goal_id=?").get(goalId) as { project_id: string } | undefined)?.project_id;
}

export function finalizeLocalGoalProject(db: SqliteDatabase, goalId: string): void {
  ensureLocalEconomySchema(db);
  const projectId = getProjectForLocalGoal(db, goalId);
  if (!projectId) return;
  const row = db.prepare("SELECT COUNT(*) AS count FROM local_economy_artifacts WHERE project_id=?").get(projectId) as { count: number };
  const current = getLocalProject(db, projectId);
  if (row.count > 0 && current?.status !== "published") updateLocalProjectStatus(db, projectId, "ready_for_review");
}

export function recordEstimatedLocalApiCostForGoal(db: SqliteDatabase, goalId: string, amountUsd: number): string | undefined {
  const projectId = getProjectForLocalGoal(db, goalId);
  if (!projectId || !Number.isFinite(amountUsd) || amountUsd <= 0) return undefined;
  const amountMicros = Math.round(amountUsd * MICRO_USD);
  if (amountMicros <= 0) return undefined;
  return recordLocalLedgerEntry(db, { projectId, type: "api_cost", amountMicros, estimated: true, note: "Local provider usage estimate recorded by autonomous run." });
}

export async function executeLocalEconomyTool(
  name: string,
  rawArguments: string,
  db: SqliteDatabase,
  workspaceRoot: string,
  goalId?: string,
): Promise<string> {
  if (!(LOCAL_ECONOMY_TOOLS as ChatCompletionTool[]).some((tool) => tool.type === "function" && tool.function.name === name)) {
    return `Economy tool '${name}' is not available.`;
  }
  try {
    const parsed: unknown = JSON.parse(rawArguments || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new EconomyError("arguments must be a JSON object.");
    const args = parsed as Record<string, unknown>;
    if (name === "economy_total_balance") return JSON.stringify(getLocalTotalBalance(db));
    if (name === "project_create") {
      const title = requireArgText(args.title, "title");
      const description = requireArgText(args.description, "description");
      const existing = goalId ? getProjectForLocalGoal(db, goalId) : undefined;
      if (existing) throw new EconomyError("This goal already has a linked project.");
      const project = createLocalProject(db, { title, description });
      if (goalId) db.prepare("INSERT INTO local_economy_goal_projects (goal_id,project_id) VALUES (?,?)").run(goalId, project.id);
      return JSON.stringify({ id: project.id, title: project.title, status: project.status });
    }
    const projectId = requireArgText(args.project_id, "project_id");
    if (goalId && getProjectForLocalGoal(db, goalId) !== projectId) throw new EconomyError("Project is not linked to the current local goal.");
    if (name === "project_set_status") {
      const status = args.status;
      if (status !== "idea" && status !== "in_progress" && status !== "ready_for_review") throw new EconomyError("Agent status changes are limited to idea, in_progress, or ready_for_review; publishing is manual.");
      updateLocalProjectStatus(db, projectId, status);
      return JSON.stringify({ projectId, status });
    }
    if (name === "project_link_artifact") {
      const filePath = requireArgText(args.path, "path");
      const linked = await linkLocalProjectArtifact(db, projectId, filePath, workspaceRoot);
      return JSON.stringify({ projectId, artifact: `workspace/${linked}` });
    }
    if (name === "project_balance") return JSON.stringify({ projectId, ...getLocalProjectBalance(db, projectId) });
    return `Economy tool '${name}' is not available.`;
  } catch (error) {
    return `Economy operation refused or failed safely: ${error instanceof EconomyError ? error.message : "operation could not be completed"}`;
  }
}

export function formatLocalBalance(balance: LocalBalance): string {
  const usd = (micros: number) => `$${(micros / MICRO_USD).toFixed(6)}`;
  return JSON.stringify({ currency: balance.currency, revenue: usd(balance.revenueMicros), apiCosts: usd(balance.apiCostMicros), otherCosts: usd(balance.otherCostMicros), totalCosts: usd(balance.totalCostMicros), netProfit: usd(balance.netProfitMicros) });
}

function aggregateBalance(row: Record<string, number>): LocalBalance {
  const revenueMicros = Number(row.revenue ?? 0);
  const apiCostMicros = Number(row.api_cost ?? 0);
  const otherCostMicros = Number(row.other_cost ?? 0);
  const totalCostMicros = apiCostMicros + otherCostMicros;
  return { revenueMicros, apiCostMicros, otherCostMicros, totalCostMicros, netProfitMicros: revenueMicros - totalCostMicros, currency: "USD" };
}

function validateArtifactPath(value: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 1_024 || value.includes("\0")) throw new EconomyError("Artifact path is invalid.");
  const normalized = value.replace(/\\/g, "/");
  if (normalized.startsWith("/") || path.isAbsolute(value) || path.win32.isAbsolute(value)) throw new EconomyError("Artifact path must be relative to workspace.");
  const segments = normalized.split("/");
  if (segments.some((part) => !part || part === "." || part === ".." || /[\u0000-\u001f<>:"|?*]/.test(part) || /[. ]$/.test(part))) {
    throw new EconomyError("Artifact path contains an unsafe component.");
  }
  return segments.join("/");
}

function assertInside(root: string, candidate: string): void {
  const relative = path.relative(root, candidate);
  if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) throw new EconomyError("Artifact resolves outside workspace.");
}

function assertProjectStatus(value: string): LocalProjectStatus {
  if (!(LOCAL_PROJECT_STATUSES as readonly string[]).includes(value)) throw new EconomyError("Project status is invalid.");
  return value as LocalProjectStatus;
}

function requireText(value: unknown, name: string, maxLength: number): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) throw new EconomyError(`${name} must contain 1-${maxLength} characters.`);
  return value.trim();
}

function requireArgText(value: unknown, name: string): string {
  return requireText(value, name, 4_000);
}
