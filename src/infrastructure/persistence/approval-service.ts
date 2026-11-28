import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { AutomatonDatabase } from "../../types.js";
import { hasOnlyKeys, isPlainObject, isUuid } from "../../core/validation.js";
import { activeSkill, inspectQuarantinedSkill } from "../../skills/desktop-review.js";
import { isDocumentDraft, type DocumentRepository } from "./document-repository.js";
import { countRows } from "./sqlite-schema.js";
import { studioDatabase } from "./studio-schema.js";

export type ApprovalStatus = "pending" | "approved" | "denied";
export type ApprovalRecord = { id: string; action: string; detail: string; status: ApprovalStatus; createdAt: string; decidedAt: string | null; payload: unknown; execution: unknown };
export type QuarantinedSkill = { id: string; name: string; repository: string; commit: string; digest: string; files: number; preview: string };
type SkillPayload = QuarantinedSkill;
type ApprovalRow = { action: string; status: ApprovalStatus; payload_json: string | null };

const MAX_APPROVALS = 10_000;

/**
 * Human-in-the-loop approvals. Approving executes exactly the reviewed payload:
 * a document save or the activation of a quarantined skill whose digest is
 * re-verified at decision time.
 */
export class ApprovalService {
  private readonly db: Database.Database;

  constructor(
    private readonly runtime: AutomatonDatabase,
    private readonly dataDir: string,
    private readonly documents: DocumentRepository,
    private readonly log: (message: string) => void,
  ) {
    this.db = studioDatabase(runtime.raw);
  }

  list(): ApprovalRecord[] {
    const rows = this.db.prepare("SELECT a.id,a.action,a.detail,a.status,a.created_at AS createdAt,a.decided_at AS decidedAt,x.payload_json,x.result_json FROM nova_approvals a LEFT JOIN nova_approval_actions x ON x.approval_id=a.id ORDER BY a.created_at DESC LIMIT 200").all() as (Omit<ApprovalRecord, "payload" | "execution"> & { payload_json: string | null; result_json: string | null })[];
    return rows.map(({ payload_json, result_json, ...item }) => ({ ...item, payload: payload_json ? JSON.parse(payload_json) as unknown : null, execution: result_json ? JSON.parse(result_json) as unknown : null }));
  }

  private insert(action: string, detail: string, payload: unknown, limitMessage: string): { id: string; createdAt: string } {
    const id = randomUUID(), createdAt = new Date().toISOString();
    this.db.transaction(() => {
      if (countRows(this.db, "SELECT COUNT(*) AS n FROM nova_approvals") >= MAX_APPROVALS) throw new Error(limitMessage);
      this.db.prepare("INSERT INTO nova_approvals (id,action,detail,status,created_at) VALUES (?,?,?,'pending',?)").run(id, action, detail, createdAt);
      if (payload !== undefined) this.db.prepare("INSERT INTO nova_approval_actions (approval_id,payload_json) VALUES (?,?)").run(id, JSON.stringify(payload));
    })();
    return { id, createdAt };
  }

  create(input: Record<string, unknown>) {
    if (!hasOnlyKeys(input, ["action", "detail", "payload"]) || typeof input.action !== "string" || !input.action.trim() || input.action.length > 200 || typeof input.detail !== "string" || input.detail.length > 4000) throw new Error("Invalid approval");
    let payload: Record<string, unknown> | undefined;
    if (input.payload !== undefined) {
      if (input.action !== "save_document" || !isPlainObject(input.payload)) throw new Error("Unsupported action");
      payload = input.payload;
      if (!hasOnlyKeys(payload, ["collection", "title", "content"]) || !isDocumentDraft(payload)) throw new Error("Invalid document proposal");
    } else if (input.action === "save_document") throw new Error("Document payload required");
    const { id, createdAt } = this.insert(input.action, input.detail, payload, "Approval limit reached");
    return { id, action: input.action, detail: input.detail, payload: payload ?? null, status: "pending" as const, createdAt, executed: false };
  }

  quarantinedSkills(): QuarantinedSkill[] {
    const root = path.join(this.dataDir, "skill-quarantine");
    if (!fs.existsSync(root)) return [];
    return fs.readdirSync(root).flatMap((id) => {
      try {
        const item = inspectQuarantinedSkill(this.dataDir, id);
        return [{ id, name: item.meta.name, repository: item.meta.repository, commit: item.meta.commit, digest: item.digest, files: item.files, preview: item.preview }];
      } catch { return []; }
    });
  }

  /** Idempotent: an already pending activation request for the same skill is returned as is. */
  proposeSkill(id: unknown) {
    if (typeof id !== "string") throw new Error("Ungültige Skill-ID.");
    const skill = inspectQuarantinedSkill(this.dataDir, id);
    const pending = this.list().find((approval) => approval.action === "activate_skill" && approval.status === "pending" && (approval.payload as { id?: string } | null)?.id === id);
    if (pending) return pending;
    const payload: SkillPayload = { id, name: skill.meta.name, repository: skill.meta.repository, commit: skill.meta.commit, digest: skill.digest, files: skill.files, preview: skill.preview };
    const { id: approvalId } = this.insert("activate_skill", `Skill ${skill.meta.name} aus ${skill.meta.repository} prüfen`, payload, "Freigabelimit erreicht.");
    return { id: approvalId, action: "activate_skill", payload, status: "pending" as const };
  }

  decide(input: Record<string, unknown>) {
    if (!hasOnlyKeys(input, ["id", "decision"]) || !isUuid(input.id) || (input.decision !== "approved" && input.decision !== "denied")) throw new Error("Invalid approval decision");
    const db = this.db, id = input.id, decision = input.decision;
    const lookup = db.prepare("SELECT a.action,a.status,x.payload_json FROM nova_approvals a LEFT JOIN nova_approval_actions x ON x.approval_id=a.id WHERE a.id=?");
    if (decision === "approved") {
      const row = lookup.get(id) as ApprovalRow | undefined;
      if (row?.action === "activate_skill") {
        if (row.status !== "pending" || !row.payload_json) throw new Error("Freigabe nicht offen.");
        return this.approveSkill(id, row.payload_json);
      }
    }
    return db.transaction(() => {
      const row = lookup.get(id) as ApprovalRow | undefined;
      if (!row || row.status !== "pending") throw new Error("Approval not pending");
      let execution: { type: string; documentId: string } | null = null;
      if (decision === "approved" && row.payload_json) {
        if (row.action !== "save_document") throw new Error("Unsupported action");
        const doc = this.documents.save(JSON.parse(row.payload_json) as Record<string, unknown>);
        execution = { type: "save_document", documentId: doc.id };
        db.prepare("UPDATE nova_approval_actions SET result_json=? WHERE approval_id=?").run(JSON.stringify(execution), id);
      }
      const result = db.prepare("UPDATE nova_approvals SET status=?,decided_at=? WHERE id=? AND status='pending'").run(decision, new Date().toISOString(), id);
      if (result.changes !== 1) throw new Error("Approval not pending");
      return { id, status: decision, executed: execution !== null, execution };
    })();
  }

  private approveSkill(id: string, payloadJson: string) {
    const db = this.db, payload = JSON.parse(payloadJson) as SkillPayload;
    const inspected = inspectQuarantinedSkill(this.dataDir, payload.id);
    if (inspected.digest !== payload.digest || inspected.meta.name !== payload.name || inspected.meta.repository !== payload.repository || inspected.meta.commit !== payload.commit || inspected.preview !== payload.preview || inspected.files !== payload.files) throw new Error("Skill hat sich seit der Prüfung verändert.");
    if (db.prepare("SELECT name FROM skills WHERE name = ? COLLATE NOCASE").get(payload.name)) throw new Error("Ein Skill mit diesem Namen ist bereits registriert.");
    const activeRoot = path.join(this.dataDir, "skills");
    fs.mkdirSync(activeRoot, { recursive: true, mode: 0o700 });
    const rootStat = fs.lstatSync(activeRoot);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error("Unsicherer Skill-Ordner.");
    const target = path.join(activeRoot, payload.name);
    if (fs.existsSync(target)) throw new Error("Skill-Ziel existiert bereits.");
    const skill = activeSkill(inspected.parsed, target);
    // Commit a disabled registry record before moving the folder: a crash must never auto-enable it.
    this.runtime.upsertSkill(skill);
    let moved = false;
    try {
      fs.renameSync(inspected.repo, target);
      moved = true;
      const execution = { type: "activate_skill", name: skill.name, path: target };
      db.transaction(() => {
        const updated = db.prepare("UPDATE nova_approvals SET status='approved',decided_at=? WHERE id=? AND status='pending'").run(new Date().toISOString(), id);
        if (updated.changes !== 1) throw new Error("Freigabe nicht offen.");
        db.prepare("UPDATE skills SET enabled=1 WHERE name=? AND enabled=0").run(skill.name);
        db.prepare("UPDATE nova_approval_actions SET result_json=? WHERE approval_id=?").run(JSON.stringify(execution), id);
      })();
      this.log(`Skill ${skill.name} nach Freigabe registriert.`);
      return { id, status: "approved" as const, executed: true, execution };
    } catch (error) {
      if (moved) {
        try { fs.renameSync(target, inspected.repo); }
        catch { throw new Error("Aktivierung fehlgeschlagen; Skill bleibt deaktiviert, Wiederherstellung nötig."); }
      }
      db.prepare("DELETE FROM skills WHERE name=? AND enabled=0").run(skill.name);
      throw error;
    }
  }
}
