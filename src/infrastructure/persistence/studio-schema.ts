import type Database from "better-sqlite3";
import { ensureSchema } from "./sqlite-schema.js";

const STUDIO_SCHEMA = `CREATE TABLE IF NOT EXISTS nova_workflows (id TEXT PRIMARY KEY, name TEXT NOT NULL, graph_json TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS nova_approvals (id TEXT PRIMARY KEY, action TEXT NOT NULL, detail TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','approved','denied')), created_at TEXT NOT NULL, decided_at TEXT);
  CREATE TABLE IF NOT EXISTS nova_approval_actions (approval_id TEXT PRIMARY KEY REFERENCES nova_approvals(id), payload_json TEXT NOT NULL, result_json TEXT);
  CREATE TABLE IF NOT EXISTS nova_documents (id TEXT PRIMARY KEY, collection TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS nova_prompts (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS nova_prompt_versions (prompt_id TEXT NOT NULL REFERENCES nova_prompts(id), version INTEGER NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(prompt_id,version))`;

/** Tables of the NOVA studio (documents, prompts, workflows, approvals). */
export function studioDatabase(db: Database.Database): Database.Database {
  return ensureSchema(db, "nova-studio", STUDIO_SCHEMA);
}
