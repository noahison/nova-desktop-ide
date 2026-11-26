import { randomUUID } from "node:crypto";
import type BetterSqlite3 from "better-sqlite3";
import type { ChatCompletionTool } from "openai/resources/chat/completions";
import { executeLocalFilesystemTool } from "./local-filesystem.js";

export const MAX_SELF_MOD_PROPOSAL_BYTES = 64 * 1024;
export const PROTECTED_SELF_MOD_TARGETS = [
  "src/local-economy.ts",
  "src/local-replication.ts",
  "src/local-self-mod.ts",
  "src/local-filesystem.ts",
  "src/local-web.ts",
  "src/local-provider.ts",
  ".env",
] as const;

export type SelfModProposalStatus = "proposed" | "validated" | "rejected";
type SqliteDatabase = BetterSqlite3.Database;

export interface LocalSelfModProposal {
  id: string;
  title: string;
  targetPath: string;
  summary: string;
  proposalPath: string;
  status: SelfModProposalStatus;
  validationMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export const LOCAL_SELF_MOD_TOOLS: Extract<ChatCompletionTool, { type: "function" }>[] = [
  { type: "function", function: { name: "self_mod_propose", description: "Save a proposed patch or helper script as inert text under workspace/proposals/ and log it in SQLite. This never changes repository files or executes code; protected targets will be rejected during validation.", parameters: { type: "object", properties: { title: { type: "string" }, target_path: { type: "string", description: "Repository-relative intended target, not a write destination." }, summary: { type: "string" }, proposal: { type: "string", description: "Inert text/patch, maximum 64 KiB; never executed or applied." } }, required: ["title", "target_path", "summary", "proposal"], additionalProperties: false } } },
  { type: "function", function: { name: "self_mod_validate", description: "Validate proposal storage and target policy, recording validated or rejected status. Validation is not application and executes no code.", parameters: { type: "object", properties: { proposal_id: { type: "string" } }, required: ["proposal_id"], additionalProperties: false } } },
  { type: "function", function: { name: "self_mod_reject", description: "Record a proposed self-modification as rejected. No project files are changed.", parameters: { type: "object", properties: { proposal_id: { type: "string" }, reason: { type: "string" } }, required: ["proposal_id", "reason"], additionalProperties: false } } },
  { type: "function", function: { name: "self_mod_list", description: "List the SQLite audit status of saved self-modification proposals.", parameters: { type: "object", properties: {}, additionalProperties: false } } },
];

const TOOL_NAMES = new Set(LOCAL_SELF_MOD_TOOLS.map((tool) => tool.function.name));
type ProposalRow = { id: string; title: string; target_path: string; summary: string; proposal_path: string; proposal_content: string; status: string; validation_message: string | null; created_at: string; updated_at: string };
class SelfModError extends Error {}

/** Additive, durable proposal audit table. No apply/patch-to-repository operation exists. */
export function ensureLocalSelfModSchema(db: SqliteDatabase): void {
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS local_self_mod_proposals (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
      target_path TEXT NOT NULL CHECK(length(target_path) BETWEEN 1 AND 1024),
      summary TEXT NOT NULL CHECK(length(summary) BETWEEN 1 AND 2000),
      proposal_path TEXT NOT NULL UNIQUE,
      proposal_content TEXT NOT NULL CHECK(length(proposal_content) BETWEEN 1 AND ${MAX_SELF_MOD_PROPOSAL_BYTES}),
      status TEXT NOT NULL CHECK(status IN ('proposed','validated','rejected')),
      validation_message TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_local_self_mod_status ON local_self_mod_proposals(status,created_at);
  `);
}

export function listSelfModProposals(db: SqliteDatabase): LocalSelfModProposal[] {
  ensureLocalSelfModSchema(db);
  const rows = db.prepare(`SELECT id,title,target_path,summary,proposal_path,status,validation_message,created_at,updated_at
    FROM local_self_mod_proposals ORDER BY created_at,id`).all() as Omit<ProposalRow, "proposal_content">[];
  return rows.map(deserializeProposal);
}

export function getSelfModProposal(db: SqliteDatabase, proposalId: string): LocalSelfModProposal | undefined {
  ensureLocalSelfModSchema(db);
  const row = db.prepare(`SELECT id,title,target_path,summary,proposal_path,status,validation_message,created_at,updated_at
    FROM local_self_mod_proposals WHERE id=?`).get(proposalId) as Omit<ProposalRow, "proposal_content"> | undefined;
  return row ? deserializeProposal(row) : undefined;
}

export async function proposeSelfModification(
  db: SqliteDatabase,
  workspaceRoot: string,
  input: { title: string; targetPath: string; summary: string; proposal: string },
): Promise<LocalSelfModProposal> {
  ensureLocalSelfModSchema(db);
  const title = requireText(input.title, "title", 120);
  const targetPath = normalizeTargetPath(input.targetPath);
  const summary = requireText(input.summary, "summary", 2_000);
  if (typeof input.proposal !== "string" || !input.proposal.trim() || input.proposal.includes("\0") || Buffer.byteLength(input.proposal, "utf8") > MAX_SELF_MOD_PROPOSAL_BYTES) {
    throw new SelfModError(`Proposal must be non-empty inert text of at most ${MAX_SELF_MOD_PROPOSAL_BYTES} bytes.`);
  }
  const id = randomUUID();
  const proposalPath = `proposals/${id}/proposal.md`;
  const proposalContent = [
    `# ${title}`,
    "",
    `- Intended target (not modified): ${targetPath}`,
    `- Summary: ${summary}`,
    "- State: proposal text only; never applied or executed by Automaton.",
    "",
    "## Proposed content",
    "```text",
    input.proposal,
    "```",
    "",
  ].join("\n");
  db.prepare(`INSERT INTO local_self_mod_proposals (id,title,target_path,summary,proposal_path,proposal_content,status)
    VALUES (?,?,?,?,?,?,'proposed')`).run(id, title, targetPath, summary, proposalPath, proposalContent);
  const writeResult = await executeLocalFilesystemTool("workspace_write", JSON.stringify({ path: proposalPath, content: proposalContent }), workspaceRoot);
  if (!writeResult.startsWith("Wrote ")) {
    db.prepare("UPDATE local_self_mod_proposals SET status='rejected',validation_message=?,updated_at=datetime('now') WHERE id=?")
      .run("Proposal artifact could not be safely saved in workspace/proposals; no repository file was changed.", id);
  }
  const saved = getSelfModProposal(db, id);
  if (!saved) throw new SelfModError("Proposal audit row could not be read back.");
  return saved;
}

export async function validateSelfModificationProposal(
  db: SqliteDatabase,
  workspaceRoot: string,
  proposalId: string,
): Promise<LocalSelfModProposal> {
  ensureLocalSelfModSchema(db);
  const row = getProposalRow(db, proposalId);
  if (!row) throw new SelfModError("Proposal does not exist.");
  if (row.status !== "proposed") throw new SelfModError("Only a proposed item can be validated.");

  const protectedTarget = isProtectedSelfModTarget(row.target_path);
  const artifact = protectedTarget ? "" : await executeLocalFilesystemTool("workspace_read", JSON.stringify({ path: row.proposal_path }), workspaceRoot);
  let status: SelfModProposalStatus;
  let message: string;
  if (protectedTarget) {
    status = "rejected";
    message = "Rejected: target is a protected security, budget, replication, provider, workspace, web, or environment file; no target file was touched.";
  } else if (artifact !== row.proposal_content) {
    status = "rejected";
    message = "Rejected: the isolated proposal artifact is missing, changed, or outside the workspace sandbox; no target file was touched.";
  } else {
    status = "validated";
    message = "Validated: target is not on the protected list and the inert proposal matches its sandbox artifact. No code was executed or applied.";
  }
  db.prepare("UPDATE local_self_mod_proposals SET status=?,validation_message=?,updated_at=datetime('now') WHERE id=? AND status='proposed'")
    .run(status, message, proposalId);
  return getSelfModProposal(db, proposalId)!;
}

export function rejectSelfModificationProposal(db: SqliteDatabase, proposalId: string, reason: string): LocalSelfModProposal {
  ensureLocalSelfModSchema(db);
  const current = getSelfModProposal(db, proposalId);
  if (!current) throw new SelfModError("Proposal does not exist.");
  if (current.status === "rejected") return current;
  const note = requireText(reason, "reason", 1_000);
  db.prepare("UPDATE local_self_mod_proposals SET status='rejected',validation_message=?,updated_at=datetime('now') WHERE id=?")
    .run(note, proposalId);
  return getSelfModProposal(db, proposalId)!;
}

export function normalizeTargetPath(value: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > 1_024 || value.includes("\0")) throw new SelfModError("Target path is invalid.");
  const normalized = value.trim().replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-z]:/i.test(normalized) || normalized.startsWith("//")) throw new SelfModError("Target path must be repository-relative.");
  const segments = normalized.split("/");
  if (segments.some((part) => !part || part === "." || part === ".." || /[\u0000-\u001f<>:"|?*]/.test(part) || /[. ]$/.test(part))) {
    throw new SelfModError("Target path contains an unsafe path component.");
  }
  return segments.join("/");
}

export function isProtectedSelfModTarget(targetPath: string): boolean {
  const normalized = normalizeTargetPath(targetPath).toLocaleLowerCase("en-US");
  const protectedTargets = new Set<string>(PROTECTED_SELF_MOD_TARGETS.map((target) => target.toLocaleLowerCase("en-US")));
  return protectedTargets.has(normalized) || normalized.split("/").some((segment) => segment === ".env" || segment.startsWith(".env."));
}

export async function executeLocalSelfModTool(
  name: string,
  rawArguments: string,
  db: SqliteDatabase,
  workspaceRoot: string,
): Promise<string> {
  if (!TOOL_NAMES.has(name)) return `Self-modification tool '${name}' is not available.`;
  try {
    const args = parseObject(rawArguments);
    if (name === "self_mod_list") return JSON.stringify(listSelfModProposals(db));
    if (name === "self_mod_propose") {
      const proposal = await proposeSelfModification(db, workspaceRoot, {
        title: requireArg(args.title, "title"),
        targetPath: requireArg(args.target_path, "target_path"),
        summary: requireArg(args.summary, "summary"),
        proposal: requireArg(args.proposal, "proposal"),
      });
      return JSON.stringify(proposal);
    }
    const proposalId = requireArg(args.proposal_id, "proposal_id");
    if (name === "self_mod_validate") return JSON.stringify(await validateSelfModificationProposal(db, workspaceRoot, proposalId));
    if (name === "self_mod_reject") return JSON.stringify(rejectSelfModificationProposal(db, proposalId, requireArg(args.reason, "reason")));
    return `Self-modification tool '${name}' is not available.`;
  } catch (error) {
    return `Self-modification operation refused or failed safely: ${error instanceof SelfModError ? error.message : "invalid arguments or sandbox error"}`;
  }
}

function getProposalRow(db: SqliteDatabase, proposalId: string): ProposalRow | undefined {
  return db.prepare(`SELECT id,title,target_path,summary,proposal_path,proposal_content,status,validation_message,created_at,updated_at
    FROM local_self_mod_proposals WHERE id=?`).get(proposalId) as ProposalRow | undefined;
}
function deserializeProposal(row: Omit<ProposalRow, "proposal_content">): LocalSelfModProposal {
  return { id: row.id, title: row.title, targetPath: row.target_path, summary: row.summary, proposalPath: row.proposal_path, status: assertStatus(row.status), validationMessage: row.validation_message, createdAt: row.created_at, updatedAt: row.updated_at };
}
function assertStatus(value: string): SelfModProposalStatus {
  if (value !== "proposed" && value !== "validated" && value !== "rejected") throw new SelfModError("Proposal status is invalid.");
  return value;
}
function parseObject(raw: string): Record<string, unknown> {
  let value: unknown;
  try { value = JSON.parse(raw || "{}"); } catch { throw new SelfModError("arguments must be valid JSON."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new SelfModError("arguments must be a JSON object.");
  return value as Record<string, unknown>;
}
function requireArg(value: unknown, name: string): string {
  return requireText(value, name, name === "proposal" ? MAX_SELF_MOD_PROPOSAL_BYTES : 4_000);
}
function requireText(value: unknown, name: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max || value.includes("\0")) throw new SelfModError(`${name} must contain 1-${max} characters.`);
  return value.trim();
}
