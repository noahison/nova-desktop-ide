import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { hasOnlyKeys, isBoundedText, isUuid } from "../../core/validation.js";
import { countRows } from "./sqlite-schema.js";
import { studioDatabase } from "./studio-schema.js";

export type PromptVersion = { version: number; body: string; createdAt: string };
export type PromptRecord = { id: string; name: string; createdAt: string; versions: PromptVersion[] };

const MAX_PROMPTS = 200;
const MAX_VERSIONS = 100;

export class PromptRepository {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = studioDatabase(db);
  }

  list(): PromptRecord[] {
    const prompts = this.db.prepare("SELECT id,name,created_at AS createdAt FROM nova_prompts ORDER BY created_at DESC LIMIT 200").all() as Omit<PromptRecord, "versions">[];
    const versions = this.db.prepare("SELECT version,body,created_at AS createdAt FROM nova_prompt_versions WHERE prompt_id=? ORDER BY version DESC LIMIT 100");
    return prompts.map((prompt) => ({ ...prompt, versions: versions.all(prompt.id) as PromptVersion[] }));
  }

  version(id: string, version: number): { body: string } | undefined {
    if (!isUuid(id) || !Number.isInteger(version) || version < 1 || version > MAX_VERSIONS) return undefined;
    return this.db.prepare("SELECT body FROM nova_prompt_versions WHERE prompt_id=? AND version=?").get(id, version) as { body: string } | undefined;
  }

  /** Creates a prompt or appends a new immutable version to an existing one. */
  save(input: Record<string, unknown>): { id: string; name: string; version: number; body: string; createdAt: string } {
    if (!hasOnlyKeys(input, ["id", "name", "body"]) || (input.id !== undefined && !isUuid(input.id)) || typeof input.name !== "string" || !input.name.trim() || input.name.length > 200 || !isBoundedText(input.body, 10_000)) throw new Error("Invalid prompt");
    const db = this.db, existing = typeof input.id === "string", id = existing ? input.id as string : randomUUID(), now = new Date().toISOString();
    const name = input.name.trim(), body = input.body;
    return db.transaction(() => {
      if (existing && !db.prepare("SELECT id FROM nova_prompts WHERE id=?").get(id)) throw new Error("Unknown prompt");
      if (!existing) {
        if (countRows(db, "SELECT COUNT(*) AS n FROM nova_prompts") >= MAX_PROMPTS) throw new Error("Prompt limit reached");
        db.prepare("INSERT INTO nova_prompts (id,name,created_at) VALUES (?,?,?)").run(id, name, now);
      } else db.prepare("UPDATE nova_prompts SET name=? WHERE id=?").run(name, id);
      const version = countRows(db, "SELECT COALESCE(MAX(version),0) AS n FROM nova_prompt_versions WHERE prompt_id=?", id) + 1;
      if (version > MAX_VERSIONS) throw new Error("Version limit reached");
      db.prepare("INSERT INTO nova_prompt_versions (prompt_id,version,body,created_at) VALUES (?,?,?,?)").run(id, version, body, now);
      return { id, name, version, body, createdAt: now };
    })();
  }
}
