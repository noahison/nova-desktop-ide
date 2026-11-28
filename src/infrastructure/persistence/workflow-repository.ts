import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { serializeStorableGraph } from "../../core/workflow-graph.js";
import { hasOnlyKeys, isUuid } from "../../core/validation.js";
import { countRows } from "./sqlite-schema.js";
import { studioDatabase } from "./studio-schema.js";

export type WorkflowRecord = { id: string; name: string; graph: unknown; updatedAt: string };

const MAX_WORKFLOWS = 200;

export class WorkflowRepository {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = studioDatabase(db);
  }

  list(): WorkflowRecord[] {
    const rows = this.db.prepare("SELECT id,name,graph_json,updated_at FROM nova_workflows ORDER BY updated_at DESC LIMIT 200").all() as { id: string; name: string; graph_json: string; updated_at: string }[];
    return rows.map((row) => ({ id: row.id, name: row.name, graph: JSON.parse(row.graph_json) as unknown, updatedAt: row.updated_at }));
  }

  find(id: string): WorkflowRecord | undefined {
    const row = this.db.prepare("SELECT id,name,graph_json,updated_at FROM nova_workflows WHERE id=?").get(id) as { id: string; name: string; graph_json: string; updated_at: string } | undefined;
    return row && { id: row.id, name: row.name, graph: JSON.parse(row.graph_json) as unknown, updatedAt: row.updated_at };
  }

  save(input: Record<string, unknown>): WorkflowRecord & { executed: false } {
    if (!hasOnlyKeys(input, ["id", "name", "graph"]) || (input.id !== undefined && !isUuid(input.id)) || typeof input.name !== "string" || !input.name.trim() || input.name.length > 100) throw new Error("Invalid workflow");
    const { graph, json } = serializeStorableGraph(input.graph);
    const db = this.db, id = typeof input.id === "string" ? input.id : randomUUID(), name = input.name.trim();
    if (input.id && !db.prepare("SELECT id FROM nova_workflows WHERE id=?").get(id)) throw new Error("Unknown workflow");
    if (!input.id && countRows(db, "SELECT COUNT(*) AS n FROM nova_workflows") >= MAX_WORKFLOWS) throw new Error("Workflow limit reached");
    const now = new Date().toISOString();
    db.transaction(() => {
      const previous = db.prepare("SELECT graph_json FROM nova_workflows WHERE id=?").get(id) as { graph_json: string } | undefined;
      if (previous && previous.graph_json !== json && db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='nova_workflow_schedules'").get()) {
        // A changed graph needs renewed consent before it can run in the background.
        db.prepare("UPDATE nova_workflow_schedules SET enabled=0,next_run_at=NULL WHERE workflow_id=?").run(id);
      }
      db.prepare("INSERT INTO nova_workflows (id,name,graph_json,updated_at) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,graph_json=excluded.graph_json,updated_at=excluded.updated_at").run(id, name, json, now);
    })();
    return { id, name, graph, updatedAt: now, executed: false };
  }
}
