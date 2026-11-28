import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { hasOnlyKeys, isBoundedText, isModelId, isUuid } from "../../core/validation.js";
import { countRows, ensureSchema } from "./sqlite-schema.js";

export type DesktopAgent = { id: string; name: string; description: string; systemPrompt: string; model: string; skills: string[]; createdAt: string; updatedAt: string };
type AgentRow = { id: string; name: string; description: string; system_prompt: string; model: string; skills_json: string; created_at: string; updated_at: string };

const AGENT_SCHEMA = `CREATE TABLE IF NOT EXISTS nova_desktop_agents (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL,
  system_prompt TEXT NOT NULL, model TEXT NOT NULL, skills_json TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
)`;
const AGENT_COLUMNS = "id, name, description, system_prompt, model, skills_json, created_at, updated_at";
const SKILL_NAME = /^[A-Za-z0-9._/-]{1,100}$/;
const MAX_AGENTS = 200;

function toAgent(row: AgentRow): DesktopAgent {
  return { id: row.id, name: row.name, description: row.description, systemPrompt: row.system_prompt, model: row.model, skills: JSON.parse(row.skills_json) as string[], createdAt: row.created_at, updatedAt: row.updated_at };
}

export class AgentRepository {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = ensureSchema(db, "nova-desktop-agents", AGENT_SCHEMA);
  }

  list(): DesktopAgent[] {
    return (this.db.prepare(`SELECT ${AGENT_COLUMNS} FROM nova_desktop_agents ORDER BY name, id LIMIT 200`).all() as AgentRow[]).map(toAgent);
  }

  find(id: string): DesktopAgent | undefined {
    const row = this.db.prepare(`SELECT ${AGENT_COLUMNS} FROM nova_desktop_agents WHERE id = ?`).get(id) as AgentRow | undefined;
    return row && toAgent(row);
  }

  save(input: Record<string, unknown>): DesktopAgent {
    if (!hasOnlyKeys(input, ["id", "name", "description", "systemPrompt", "model", "skills"])) throw new Error("Invalid field");
    if (input.id !== undefined && !isUuid(input.id)) throw new Error("Invalid identifier");
    const { name, description, systemPrompt, model, skills } = input;
    if (!isBoundedText(name, 100) || !isBoundedText(description, 1000, { allowEmpty: true }) || !isBoundedText(systemPrompt, 8000) || !isModelId(model)
      || !Array.isArray(skills) || skills.length > 50 || skills.some((skill) => typeof skill !== "string" || !SKILL_NAME.test(skill))) throw new Error("Invalid agent");
    const id = typeof input.id === "string" ? input.id : randomUUID();
    const existing = this.find(id);
    if (input.id && !existing) throw new Error("Unknown agent");
    if (!existing && countRows(this.db, "SELECT COUNT(*) AS n FROM nova_desktop_agents") >= MAX_AGENTS) throw new Error("Agent limit reached");
    const now = new Date().toISOString();
    this.db.prepare(`INSERT INTO nova_desktop_agents (${AGENT_COLUMNS}) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,system_prompt=excluded.system_prompt,model=excluded.model,skills_json=excluded.skills_json,updated_at=excluded.updated_at`).run(id, name.trim(), description, systemPrompt, model, JSON.stringify(skills), existing?.createdAt ?? now, now);
    return this.find(id)!;
  }
}
