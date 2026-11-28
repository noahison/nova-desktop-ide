import type Database from "better-sqlite3";
import { likePattern } from "../../core/validation.js";

const MEMORY_TABLES = {
  working: { table: "working_memory", text: "content", title: "content_type", date: "created_at" },
  episodic: { table: "episodic_memory", text: "summary", title: "event_type", date: "created_at" },
  semantic: { table: "semantic_memory", text: "value", title: "key", date: "created_at" },
  procedural: { table: "procedural_memory", text: "description", title: "name", date: "created_at" },
  relationship: { table: "relationship_memory", text: "COALESCE(notes, '')", title: "COALESCE(entity_name, relationship_type)", date: "created_at" },
  summary: { table: "session_summaries", text: "summary", title: "session_id", date: "created_at" },
} as const;
export type MemoryKind = keyof typeof MEMORY_TABLES;
export type MemoryEntry = { kind: MemoryKind; id: string; title: string; content: string; created_at: string };

export type TaskSummary = { id: string; goal_id: string; title: string; status: string; dependencies: string; goal_title: string };
export type AuditEntry = { created_at: string; tool_name: string; risk_level: string; decision: string; reason: string };

const MEMORY_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** Read-only views over the agent runtime tables, plus single-entry memory deletion. */
export class RuntimeReadModel {
  constructor(private readonly db: Database.Database) {}

  tasks(): TaskSummary[] {
    return this.db.prepare("SELECT t.id,t.goal_id,t.title,t.status,t.dependencies,g.title AS goal_title FROM task_graph t JOIN goals g ON g.id=t.goal_id ORDER BY t.created_at DESC LIMIT 100").all() as TaskSummary[];
  }

  audit(): AuditEntry[] {
    return this.db.prepare("SELECT created_at,tool_name,risk_level,decision,reason FROM policy_decisions ORDER BY created_at DESC LIMIT 100").all() as AuditEntry[];
  }

  memory(query: string): MemoryEntry[] {
    const term = likePattern(query);
    return (Object.entries(MEMORY_TABLES) as [MemoryKind, (typeof MEMORY_TABLES)[MemoryKind]][]).flatMap(([kind, spec]) => {
      const sql = `SELECT id, ${spec.title} AS title, ${spec.text} AS content, ${spec.date} AS created_at FROM ${spec.table} WHERE ${spec.text} LIKE ? ESCAPE '\\' OR ${spec.title} LIKE ? ESCAPE '\\' ORDER BY ${spec.date} DESC LIMIT 50`;
      return (this.db.prepare(sql).all(term, term) as Omit<MemoryEntry, "kind">[]).map((row) => ({ kind, ...row }));
    }).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 100);
  }

  /** Returns whether exactly one entry was deleted. Throws for unknown kinds or malformed ids. */
  deleteMemory(kind: string, id: string): boolean {
    if (!Object.hasOwn(MEMORY_TABLES, kind) || !MEMORY_ID.test(id)) throw new Error("Invalid memory identifier");
    const spec = MEMORY_TABLES[kind as MemoryKind];
    return this.db.prepare(`DELETE FROM ${spec.table} WHERE id = ?`).run(id).changes === 1;
  }
}
