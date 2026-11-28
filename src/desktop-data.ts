import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { createDatabase } from "./state/database.js";
import { SpendTracker } from "./agent/spend-tracker.js";
import { getLocalUsageSummary, loadProjectOpenAiEnv, LOCAL_SPEND_LIMIT_USD } from "./local-provider.js";
import { inspectQuarantinedSkill, activeSkill } from "./skills/desktop-review.js";
import { getActiveSkillInstructions } from "./skills/loader.js";
import { DesktopChats } from "./desktop-chat.js";

export interface SecretVault { encrypt(value: string): Promise<string>; decrypt(value: string): Promise<string>; available(): Promise<boolean>; }
export class DesktopSecretError extends Error { constructor() { super("API-Schlüssel konnte nicht entschlüsselt werden. Bitte sicheren Speicher prüfen und den Schlüssel erneut speichern."); this.name = "DesktopSecretError"; } }
type Config = { apiKey?: string; encryptedApiKey?: string; model?: string; baseURL?: string; dailyLimitUsd?: number | null; inputPriceUsdPerMillion?: number; outputPriceUsdPerMillion?: number; priceModel?: string; allowUnknownModelPrices?: boolean };
const tables = {
  working: { table: "working_memory", text: "content", title: "content_type", date: "created_at" },
  episodic: { table: "episodic_memory", text: "summary", title: "event_type", date: "created_at" },
  semantic: { table: "semantic_memory", text: "value", title: "key", date: "created_at" },
  procedural: { table: "procedural_memory", text: "description", title: "name", date: "created_at" },
  relationship: { table: "relationship_memory", text: "COALESCE(notes, '')", title: "COALESCE(entity_name, relationship_type)", date: "created_at" },
  summary: { table: "session_summaries", text: "summary", title: "session_id", date: "created_at" },
} as const;
type MemoryKind = keyof typeof tables;

export class DesktopData {
  private db: ReturnType<typeof createDatabase> | undefined;
  private chatsInstance?: DesktopChats;
  chats() { return this.chatsInstance ??= new DesktopChats(this.database().raw); }
  private events: { time: string; message: string }[] = [];
  readonly configPath: string;
  private migration?: Promise<void>;
  private writes: Promise<unknown> = Promise.resolve();
  constructor(readonly dir: string, private readonly vault?: SecretVault) {
    if (!path.isAbsolute(dir)) throw new Error("Absolute userData path required");
    this.configPath = path.join(dir, "desktop-config.json");
    this.log("Command Center gestartet; lokale Sicherheitsprüfungen aktiv.");
  }
  private database() { return this.db ??= createDatabase(path.join(this.dir, "state.db")); }
  /** Shared SQLite connection for the locally persisted Pulse news index. */
  pulseDatabase(): Database.Database { return this.database().raw; }
  close() { this.db?.close(); this.db = undefined; this.chatsInstance = undefined; }
  log(message: string) { this.events.push({ time: new Date().toISOString(), message }); if (this.events.length > 200) this.events.shift(); }
  logs() { return this.events.slice(-100); }
  private config(): Config {
    if (!fs.existsSync(this.configPath)) return {};
    const data: unknown = JSON.parse(fs.readFileSync(this.configPath, "utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid configuration");
    return data as Config;
  }
  private writeConfig(c: Config) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = path.join(this.dir, `desktop-config.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`);
    try { fs.writeFileSync(tmp, JSON.stringify(c, null, 2), { encoding: "utf8", mode: 0o600, flag: "wx" }); fs.renameSync(tmp, this.configPath); }
    finally { try { fs.unlinkSync(tmp); } catch { /* already moved */ } }
  }
  private async migrateLegacy(): Promise<void> {
    const c = this.config();
    if (typeof c.apiKey !== "string" || !c.apiKey) return;
    if (!this.vault || !(await this.vault.available())) throw new Error("Secure storage unavailable; legacy key not migrated.");
    if (!c.encryptedApiKey) c.encryptedApiKey = await this.vault.encrypt(c.apiKey);
    delete c.apiKey;
    this.writeConfig(c);
  }
  private async ready() {
    this.migration ??= this.migrateLegacy().catch(e => { this.migration = undefined; throw e; });
    await this.migration;
  }
  async publicConfig() {
    await this.ready();
    const c = this.config();
    loadProjectOpenAiEnv(path.join(this.dir, ".env"));
    let baseURL = c.baseURL || process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
    try { const parsed = new URL(baseURL); parsed.username = ""; parsed.password = ""; parsed.search = ""; parsed.hash = ""; baseURL = parsed.toString().replace(/\/$/, ""); } catch { baseURL = ""; }
    const secureStorageAvailable = Boolean(this.vault && await this.vault.available());
    return { hasApiKey: Boolean(c.encryptedApiKey || process.env.OPENAI_API_KEY), maskedApiKey: c.encryptedApiKey || process.env.OPENAI_API_KEY ? "••••••••" : "", keySource: c.encryptedApiKey ? "safeStorage" : process.env.OPENAI_API_KEY ? "environment" : "none", secureStorageAvailable, model: c.model || process.env.OPENAI_MODEL || "gpt-4o", baseURL, dailyLimitUsd: c.dailyLimitUsd ?? null, inputPriceUsdPerMillion: c.priceModel === (c.model || process.env.OPENAI_MODEL || "gpt-4o") ? c.inputPriceUsdPerMillion ?? null : null, outputPriceUsdPerMillion: c.priceModel === (c.model || process.env.OPENAI_MODEL || "gpt-4o") ? c.outputPriceUsdPerMillion ?? null : null, allowUnknownModelPrices: c.allowUnknownModelPrices === true, monthlyLimitUsd: LOCAL_SPEND_LIMIT_USD, secretStorage: "electron-safeStorage" };
  }
  async providerConfig() {
    await this.ready();
    const c = this.config();
    let apiKey: string | undefined;
    if (c.encryptedApiKey) {
      try { if (!this.vault) throw new Error(); apiKey = await this.vault.decrypt(c.encryptedApiKey); if (!apiKey) throw new Error(); }
      catch { throw new DesktopSecretError(); }
    }
    loadProjectOpenAiEnv(path.join(this.dir, ".env"));
    const model = c.model || process.env.OPENAI_MODEL || "gpt-4o";
    const matches = c.priceModel === model;
    return { apiKey, model: c.model, baseURL: c.baseURL, dailyLimitUsd: c.dailyLimitUsd ?? undefined, inputPriceUsdPerMillion: matches ? c.inputPriceUsdPerMillion : undefined, outputPriceUsdPerMillion: matches ? c.outputPriceUsdPerMillion : undefined, allowUnknownModelPrices: c.allowUnknownModelPrices === true, envPath: path.join(this.dir, ".env"), budgetPath: path.join(this.dir, "openai-local-budget.json") };
  }
  async saveConfig(input: Record<string, unknown>) {
    const operation = this.writes.then(() => this.saveConfigOnce(input));
    this.writes = operation.catch(() => {});
    return operation;
  }
  private async saveConfigOnce(input: Record<string, unknown>) {
    await this.ready();
    const allowed = ["apiKey", "model", "baseURL", "dailyLimitUsd", "inputPriceUsdPerMillion", "outputPriceUsdPerMillion", "allowUnknownModelPrices"];
    if (Object.keys(input).some(k => !allowed.includes(k))) throw new Error("Unknown configuration field");
    const old = this.config();
    if (input.apiKey !== undefined) {
      if (typeof input.apiKey !== "string" || input.apiKey.length > 512 || /[\r\n\0]/.test(input.apiKey)) throw new Error("Invalid API key");
      if (input.apiKey.trim()) {
        if (!this.vault || !(await this.vault.available())) throw new Error("Secure storage unavailable");
        old.encryptedApiKey = await this.vault.encrypt(input.apiKey.trim());
      }
    }
    if (input.model !== undefined) {
      if (typeof input.model !== "string" || !/^[A-Za-z0-9._:/-]{1,120}$/.test(input.model)) throw new Error("Invalid model");
      old.model = input.model;
    }
    if (input.baseURL !== undefined) {
      if (typeof input.baseURL !== "string" || input.baseURL.length > 500) throw new Error("Invalid endpoint");
      const url = new URL(input.baseURL);
      if (url.username || url.password || url.search || url.hash || (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) throw new Error("Invalid endpoint");
      old.baseURL = url.toString().replace(/\/$/, "");
    }
    if (input.allowUnknownModelPrices !== undefined) {
      if (typeof input.allowUnknownModelPrices !== "boolean") throw new Error("Invalid unknown-model preference");
      old.allowUnknownModelPrices = input.allowUnknownModelPrices;
    }
    const priceFields = ["inputPriceUsdPerMillion", "outputPriceUsdPerMillion"] as const;
    if (priceFields.some(k => Object.hasOwn(input, k))) {
      const [i, o] = priceFields.map(k => input[k]);
      if (i === null && o === null) { delete old.inputPriceUsdPerMillion; delete old.outputPriceUsdPerMillion; delete old.priceModel; }
      else {
        if (typeof i !== "number" || typeof o !== "number" || !Number.isFinite(i) || !Number.isFinite(o) || i < 0 || o < 0 || i > 100000 || o > 100000) throw new Error("Enter both valid model prices");
        old.inputPriceUsdPerMillion = i; old.outputPriceUsdPerMillion = o; old.priceModel = old.model || process.env.OPENAI_MODEL || "gpt-4o";
      }
    }
    if (input.dailyLimitUsd !== undefined) {
      if (input.dailyLimitUsd !== null && (typeof input.dailyLimitUsd !== "number" || !Number.isFinite(input.dailyLimitUsd) || input.dailyLimitUsd <= 0 || input.dailyLimitUsd > LOCAL_SPEND_LIMIT_USD)) throw new Error("Daily limit must be greater than zero and at most the monthly limit");
      old.dailyLimitUsd = input.dailyLimitUsd as number | null;
    }
    this.writeConfig(old);
    this.log("Einstellungen gespeichert (ohne Ausgabe von Schlüsseln).");
    return this.publicConfig();
  }
  async status() {
    const db = this.database();
    const spend = new SpendTracker(db.raw);
    const usage = getLocalUsageSummary(path.join(this.dir, "openai-local-budget.json"));
    return { agent: "stopped", heartbeat: "stopped", autonomousAvailable: false, heartbeatAvailable: false, selfModificationAvailable: false, reason: "Autonomer Agent und Selbstmodifikation sind nicht verbunden; Workflow-Zeitpläne werden separat freigegeben.", monthlyEstimatedUsd: usage.monthlyUsd, dailyEstimatedUsd: usage.dailyUsd, monthlyLimitUsd: LOCAL_SPEND_LIMIT_USD, dailyLimitUsd: (await this.publicConfig()).dailyLimitUsd, legacyInferenceCents: spend.getDailySpend("inference"), legacyTransferCents: spend.getDailySpend("transfer"), legacyX402Cents: spend.getDailySpend("x402") };
  }
  private studioDb() {
    const db = this.database().raw;
    db.exec(`CREATE TABLE IF NOT EXISTS nova_workflows (id TEXT PRIMARY KEY, name TEXT NOT NULL, graph_json TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS nova_approvals (id TEXT PRIMARY KEY, action TEXT NOT NULL, detail TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','approved','denied')), created_at TEXT NOT NULL, decided_at TEXT);
      CREATE TABLE IF NOT EXISTS nova_approval_actions (approval_id TEXT PRIMARY KEY REFERENCES nova_approvals(id), payload_json TEXT NOT NULL, result_json TEXT);
      CREATE TABLE IF NOT EXISTS nova_documents (id TEXT PRIMARY KEY, collection TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS nova_prompts (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS nova_prompt_versions (prompt_id TEXT NOT NULL REFERENCES nova_prompts(id), version INTEGER NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(prompt_id,version))`);
    return db;
  }
  documents(query = "") {
    const term = `%${query.slice(0, 100).replace(/[\\%_]/g, "\\$&")}%`;
    return this.studioDb().prepare("SELECT id,collection,title,content,updated_at AS updatedAt FROM nova_documents WHERE title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT 200").all(term, term);
  }
  saveDocument(input: Record<string, unknown>) {
    if (Object.keys(input).some(k => !["id", "collection", "title", "content"].includes(k)) || (input.id !== undefined && (typeof input.id !== "string" || !/^[0-9a-f-]{36}$/.test(input.id))) || !["projects", "notes", "documentation"].includes(input.collection as string) || typeof input.title !== "string" || !input.title.trim() || input.title.length > 200 || typeof input.content !== "string" || input.content.length > 10000) throw new Error("Invalid document");
    const db = this.studioDb(), id = typeof input.id === "string" ? input.id : randomUUID();
    if (input.id && !db.prepare("SELECT id FROM nova_documents WHERE id=?").get(id)) throw new Error("Unknown document");
    if (!input.id && (db.prepare("SELECT COUNT(*) AS n FROM nova_documents").get() as { n: number }).n >= 10000) throw new Error("Document limit reached");
    const now = new Date().toISOString();
    db.prepare("INSERT INTO nova_documents (id,collection,title,content,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET collection=excluded.collection,title=excluded.title,content=excluded.content,updated_at=excluded.updated_at").run(id, input.collection, input.title.trim(), input.content, now);
    return { id, collection: input.collection, title: input.title.trim(), content: input.content, updatedAt: now };
  }
  deleteDocument(id: string) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error("Invalid document id");
    return this.studioDb().prepare("DELETE FROM nova_documents WHERE id=?").run(id).changes === 1;
  }
  prompts() {
    const db = this.studioDb();
    const prompts = db.prepare("SELECT id,name,created_at AS createdAt FROM nova_prompts ORDER BY created_at DESC LIMIT 200").all() as { id: string; name: string; createdAt: string }[];
    return prompts.map(p => ({ ...p, versions: db.prepare("SELECT version,body,created_at AS createdAt FROM nova_prompt_versions WHERE prompt_id=? ORDER BY version DESC LIMIT 100").all(p.id) }));
  }
  promptVersion(id: string, version: number) {
    if (!/^[0-9a-f-]{36}$/.test(id) || !Number.isInteger(version) || version < 1 || version > 100) return undefined;
    return this.studioDb().prepare("SELECT body FROM nova_prompt_versions WHERE prompt_id=? AND version=?").get(id, version) as { body: string } | undefined;
  }
  savePrompt(input: Record<string, unknown>) {
    if (Object.keys(input).some(k => !["id", "name", "body"].includes(k)) || (input.id !== undefined && (typeof input.id !== "string" || !/^[0-9a-f-]{36}$/.test(input.id))) || typeof input.name !== "string" || !input.name.trim() || input.name.length > 200 || typeof input.body !== "string" || !input.body.trim() || input.body.length > 10000) throw new Error("Invalid prompt");
    const db = this.studioDb(), id = typeof input.id === "string" ? input.id : randomUUID(), now = new Date().toISOString();
    return db.transaction(() => {
      if (input.id && !db.prepare("SELECT id FROM nova_prompts WHERE id=?").get(id)) throw new Error("Unknown prompt");
      if (!input.id) {
        if ((db.prepare("SELECT COUNT(*) AS n FROM nova_prompts").get() as { n: number }).n >= 200) throw new Error("Prompt limit reached");
        db.prepare("INSERT INTO nova_prompts (id,name,created_at) VALUES (?,?,?)").run(id, (input.name as string).trim(), now);
      } else db.prepare("UPDATE nova_prompts SET name=? WHERE id=?").run((input.name as string).trim(), id);
      const version = (db.prepare("SELECT COALESCE(MAX(version),0) AS n FROM nova_prompt_versions WHERE prompt_id=?").get(id) as { n: number }).n + 1;
      if (version > 100) throw new Error("Version limit reached");
      db.prepare("INSERT INTO nova_prompt_versions (prompt_id,version,body,created_at) VALUES (?,?,?,?)").run(id, version, input.body, now);
      return { id, name: (input.name as string).trim(), version, body: input.body, createdAt: now };
    })();
  }
  workflows() {
    const rows = this.studioDb().prepare("SELECT id,name,graph_json,updated_at FROM nova_workflows ORDER BY updated_at DESC LIMIT 200").all() as { id: string; name: string; graph_json: string; updated_at: string }[];
    return rows.map(x => ({ id: x.id, name: x.name, graph: JSON.parse(x.graph_json) as unknown, updatedAt: x.updated_at }));
  }
  saveWorkflow(input: Record<string, unknown>) {
    if (Object.keys(input).some(k => !["id", "name", "graph"].includes(k)) || (input.id !== undefined && (typeof input.id !== "string" || !/^[0-9a-f-]{36}$/.test(input.id))) || typeof input.name !== "string" || !input.name.trim() || input.name.length > 100 || !input.graph || typeof input.graph !== "object" || Array.isArray(input.graph)) throw new Error("Invalid workflow");
    const graph = input.graph as Record<string, unknown>;
    if (!Array.isArray(graph.nodes) || !Array.isArray(graph.edges) || graph.nodes.length > 100 || graph.edges.length > 200) throw new Error("Invalid workflow graph");
    const ids = new Set<string>();
    for (const item of graph.nodes) {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Invalid node");
      const node = item as Record<string, unknown>;
      if (typeof node.id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(node.id) || ids.has(node.id) || typeof node.type !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(node.type)) throw new Error("Invalid node");
      ids.add(node.id);
    }
    for (const item of graph.edges) {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Invalid edge");
      const edge = item as Record<string, unknown>;
      if (typeof edge.source !== "string" || typeof edge.target !== "string" || !ids.has(edge.source) || !ids.has(edge.target)) throw new Error("Invalid edge");
    }
    const json = JSON.stringify(graph);
    if (Buffer.byteLength(json) > 12000) throw new Error("Graph too large");
    const db = this.studioDb(), id = typeof input.id === "string" ? input.id : randomUUID();
    if (input.id && !db.prepare("SELECT id FROM nova_workflows WHERE id=?").get(id)) throw new Error("Unknown workflow");
    if (!input.id && (db.prepare("SELECT COUNT(*) AS n FROM nova_workflows").get() as { n: number }).n >= 200) throw new Error("Workflow limit reached");
    const now = new Date().toISOString();
    db.transaction(() => {
      const previous = db.prepare("SELECT graph_json FROM nova_workflows WHERE id=?").get(id) as {graph_json:string}|undefined;
      if (previous && previous.graph_json !== json && db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='nova_workflow_schedules'").get()) {
        // A changed graph needs renewed consent before it can run in the background.
        db.prepare("UPDATE nova_workflow_schedules SET enabled=0,next_run_at=NULL WHERE workflow_id=?").run(id);
      }
      db.prepare("INSERT INTO nova_workflows (id,name,graph_json,updated_at) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,graph_json=excluded.graph_json,updated_at=excluded.updated_at").run(id, (input.name as string).trim(), json, now);
    })();
    return { id, name: input.name.trim(), graph, updatedAt: now, executed: false };
  }
  quarantinedSkills() {
    const root=path.join(this.dir,"skill-quarantine"); if(!fs.existsSync(root)) return [];
    return fs.readdirSync(root).flatMap(id=>{try {const item=inspectQuarantinedSkill(this.dir,id); return [{id,name:item.meta.name,repository:item.meta.repository,commit:item.meta.commit,digest:item.digest,files:item.files,preview:item.preview}];}catch{return [];}});
  }
  proposeSkill(id:unknown) {
    if(typeof id!=="string") throw new Error("Ungültige Skill-ID.");
    const skill=inspectQuarantinedSkill(this.dir,id); const db=this.studioDb();
    const pending=this.approvals().find(a=>a.action==="activate_skill" && a.status==="pending" && (a.payload as {id?:string}|null)?.id===id);
    if(pending) return pending;
    const approvalId=randomUUID(),now=new Date().toISOString();
    const payload={id,name:skill.meta.name,repository:skill.meta.repository,commit:skill.meta.commit,digest:skill.digest,files:skill.files,preview:skill.preview};
    db.transaction(()=>{if((db.prepare("SELECT COUNT(*) AS n FROM nova_approvals").get() as {n:number}).n>=10000)throw new Error("Freigabelimit erreicht.");db.prepare("INSERT INTO nova_approvals (id,action,detail,status,created_at) VALUES (?,'activate_skill',?,'pending',?)").run(approvalId,`Skill ${skill.meta.name} aus ${skill.meta.repository} prüfen`,now);db.prepare("INSERT INTO nova_approval_actions (approval_id,payload_json) VALUES (?,?)").run(approvalId,JSON.stringify(payload));})();
    return {id:approvalId,action:"activate_skill",payload,status:"pending"};
  }
  selectedSkillInstructions(names:string[]) {
    const selected=this.database().getSkills(true).filter(s=>names.includes(s.name)).map(s=>({...s,autoActivate:true}));
    return getActiveSkillInstructions(selected);
  }
  private approveSkill(id:string, payloadJson:string) {
    const db=this.studioDb(), payload=JSON.parse(payloadJson) as {id:string;digest:string;name:string;repository:string;commit:string;preview:string;files:number};
    const inspected=inspectQuarantinedSkill(this.dir,payload.id);
    if(inspected.digest!==payload.digest||inspected.meta.name!==payload.name||inspected.meta.repository!==payload.repository||inspected.meta.commit!==payload.commit||inspected.preview!==payload.preview||inspected.files!==payload.files)throw new Error("Skill hat sich seit der Prüfung verändert.");
    if(db.prepare("SELECT name FROM skills WHERE name = ? COLLATE NOCASE").get(payload.name))throw new Error("Ein Skill mit diesem Namen ist bereits registriert.");
    const activeRoot=path.join(this.dir,"skills");fs.mkdirSync(activeRoot,{recursive:true,mode:0o700});
    const rootStat=fs.lstatSync(activeRoot);if(!rootStat.isDirectory()||rootStat.isSymbolicLink())throw new Error("Unsicherer Skill-Ordner.");
    const target=path.join(activeRoot,payload.name);if(fs.existsSync(target))throw new Error("Skill-Ziel existiert bereits.");
    const skill=activeSkill(inspected.parsed,target);
    // Commit a disabled registry record before moving the folder: a crash must never auto-enable it.
    this.database().upsertSkill(skill);
    let moved=false;
    try {
      fs.renameSync(inspected.repo,target);moved=true;
      const execution={type:"activate_skill",name:skill.name,path:target};
      db.transaction(()=>{const updated=db.prepare("UPDATE nova_approvals SET status='approved',decided_at=? WHERE id=? AND status='pending'").run(new Date().toISOString(),id);if(updated.changes!==1)throw new Error("Freigabe nicht offen.");db.prepare("UPDATE skills SET enabled=1 WHERE name=? AND enabled=0").run(skill.name);db.prepare("UPDATE nova_approval_actions SET result_json=? WHERE approval_id=?").run(JSON.stringify(execution),id);})();
      this.log(`Skill ${skill.name} nach Freigabe registriert.`);return {id,status:"approved",executed:true,execution};
    } catch(e) {
      if(moved) { try {fs.renameSync(target,inspected.repo);} catch { /* leave disabled registry entry; manual recovery required */ throw new Error("Aktivierung fehlgeschlagen; Skill bleibt deaktiviert, Wiederherstellung nötig.");} }
      db.prepare("DELETE FROM skills WHERE name=? AND enabled=0").run(skill.name); throw e;
    }
  }
  approvals() {
    const rows = this.studioDb().prepare("SELECT a.id,a.action,a.detail,a.status,a.created_at AS createdAt,a.decided_at AS decidedAt,x.payload_json,x.result_json FROM nova_approvals a LEFT JOIN nova_approval_actions x ON x.approval_id=a.id ORDER BY a.created_at DESC LIMIT 200").all() as { id: string; action: string; detail: string; status: string; createdAt: string; decidedAt: string | null; payload_json: string | null; result_json: string | null }[];
    return rows.map(({ payload_json, result_json, ...item }) => ({ ...item, payload: payload_json ? JSON.parse(payload_json) : null, execution: result_json ? JSON.parse(result_json) : null }));
  }
  createApproval(input: Record<string, unknown>) {
    if (Object.keys(input).some(k => !["action", "detail", "payload"].includes(k)) || typeof input.action !== "string" || !input.action.trim() || input.action.length > 200 || typeof input.detail !== "string" || input.detail.length > 4000) throw new Error("Invalid approval");
    let payload: Record<string, unknown> | undefined;
    if (input.payload !== undefined) {
      if (input.action !== "save_document" || !input.payload || typeof input.payload !== "object" || Array.isArray(input.payload)) throw new Error("Unsupported action");
      payload = input.payload as Record<string, unknown>;
      if (Object.keys(payload).some(k => !["collection", "title", "content"].includes(k)) || !["projects", "notes", "documentation"].includes(payload.collection as string) || typeof payload.title !== "string" || !payload.title.trim() || payload.title.length > 200 || typeof payload.content !== "string" || payload.content.length > 10000) throw new Error("Invalid document proposal");
    } else if (input.action === "save_document") throw new Error("Document payload required");
    const db = this.studioDb();
    const id = randomUUID(), now = new Date().toISOString();
    db.transaction(() => {
      if ((db.prepare("SELECT COUNT(*) AS n FROM nova_approvals").get() as { n: number }).n >= 10000) throw new Error("Approval limit reached");
      db.prepare("INSERT INTO nova_approvals (id,action,detail,status,created_at) VALUES (?,?,?,'pending',?)").run(id, input.action, input.detail, now);
      if (payload) db.prepare("INSERT INTO nova_approval_actions (approval_id,payload_json) VALUES (?,?)").run(id, JSON.stringify(payload));
    })();
    return { id, action: input.action, detail: input.detail, payload: payload ?? null, status: "pending", createdAt: now, executed: false };
  }
  decideApproval(input: Record<string, unknown>) {
    if (Object.keys(input).some(k => !["id", "decision"].includes(k)) || typeof input.id !== "string" || !/^[0-9a-f-]{36}$/.test(input.id) || (input.decision !== "approved" && input.decision !== "denied")) throw new Error("Invalid approval decision");
    const db = this.studioDb(), id = input.id, decision = input.decision;
    if(decision==="approved") { const skillRow=db.prepare("SELECT a.action,a.status,x.payload_json FROM nova_approvals a LEFT JOIN nova_approval_actions x ON x.approval_id=a.id WHERE a.id=?").get(id) as {action:string;status:string;payload_json:string|null}|undefined; if(skillRow?.action==="activate_skill") {if(skillRow.status!=="pending"||!skillRow.payload_json)throw new Error("Freigabe nicht offen.");return this.approveSkill(id,skillRow.payload_json);} }
    return db.transaction(() => {
      const row = db.prepare("SELECT a.action,a.status,x.payload_json FROM nova_approvals a LEFT JOIN nova_approval_actions x ON x.approval_id=a.id WHERE a.id=?").get(id) as { action: string; status: string; payload_json: string | null } | undefined;
      if (!row || row.status !== "pending") throw new Error("Approval not pending");
      let execution: { type: string; documentId: string } | null = null;
      if (decision === "approved" && row.payload_json) {
        if (row.action !== "save_document") throw new Error("Unsupported action");
        const doc = this.saveDocument(JSON.parse(row.payload_json) as Record<string, unknown>);
        execution = { type: "save_document", documentId: doc.id };
        db.prepare("UPDATE nova_approval_actions SET result_json=? WHERE approval_id=?").run(JSON.stringify(execution), id);
      }
      const result = db.prepare("UPDATE nova_approvals SET status=?,decided_at=? WHERE id=? AND status='pending'").run(decision, new Date().toISOString(), id);
      if (result.changes !== 1) throw new Error("Approval not pending");
      return { id, status: decision, executed: execution !== null, execution };
    })();
  }
  private agentDb() {
    const db = this.database().raw;
    db.exec(`CREATE TABLE IF NOT EXISTS nova_desktop_agents (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL,
      system_prompt TEXT NOT NULL, model TEXT NOT NULL, skills_json TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )`);
    return db;
  }
  agents() {
    const rows = this.agentDb().prepare("SELECT id, name, description, system_prompt, model, skills_json, created_at, updated_at FROM nova_desktop_agents ORDER BY name, id LIMIT 200").all() as { id: string; name: string; description: string; system_prompt: string; model: string; skills_json: string; created_at: string; updated_at: string }[];
    return rows.map(row => ({ id: row.id, name: row.name, description: row.description, systemPrompt: row.system_prompt, model: row.model, skills: JSON.parse(row.skills_json) as string[], createdAt: row.created_at, updatedAt: row.updated_at }));
  }
  agent(id: string) { return this.agents().find(item => item.id === id); }
  saveAgent(input: Record<string, unknown>) {
    const fields = ["id", "name", "description", "systemPrompt", "model", "skills"];
    if (Object.keys(input).some(k => !fields.includes(k))) throw new Error("Invalid field");
    if (input.id !== undefined && (typeof input.id !== "string" || !/^[0-9a-f-]{36}$/.test(input.id))) throw new Error("Invalid identifier");
    const validText = (value: unknown, max: number) => typeof value === "string" && value.length <= max && !value.includes("\0");
    if (!validText(input.name, 100) || !(input.name as string).trim() || !validText(input.description, 1000) || !validText(input.systemPrompt, 8000) || !(input.systemPrompt as string).trim() || typeof input.model !== "string" || !/^[A-Za-z0-9._:/-]{1,120}$/.test(input.model) || !Array.isArray(input.skills) || input.skills.length > 50 || input.skills.some(skill => typeof skill !== "string" || !/^[A-Za-z0-9._/-]{1,100}$/.test(skill))) throw new Error("Invalid agent");
    const db = this.agentDb();
    const id = typeof input.id === "string" ? input.id : randomUUID();
    const existing = this.agent(id);
    if (input.id && !existing) throw new Error("Unknown agent");
    if (!existing && (db.prepare("SELECT COUNT(*) AS n FROM nova_desktop_agents").get() as { n: number }).n >= 200) throw new Error("Agent limit reached");
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO nova_desktop_agents (id,name,description,system_prompt,model,skills_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,system_prompt=excluded.system_prompt,model=excluded.model,skills_json=excluded.skills_json,updated_at=excluded.updated_at`).run(id, (input.name as string).trim(), input.description, input.systemPrompt, input.model, JSON.stringify(input.skills), existing?.createdAt ?? now, now);
    return this.agent(id)!;
  }
  onboardingCompleted() { return this.database().getKV("nova_tour_completed") === "true"; }
  completeOnboarding() { this.database().setKV("nova_tour_completed", "true"); return { completed: true }; }
  proOnboardingCompleted() { return this.database().getKV("pro_tour_completed") === "true"; }
  completeProOnboarding() { this.database().setKV("pro_tour_completed", "true"); return { completed: true }; }
  sidebarPreferences() { const db=this.database(); return {navigation:db.getKV("desktop_sidebar_navigation") === "collapsed", chat:db.getKV("desktop_sidebar_chat") === "collapsed"}; }
  setSidebarPreference(name: unknown, collapsed: unknown) {
    if ((name !== "navigation" && name !== "chat") || typeof collapsed !== "boolean") throw new Error("Invalid sidebar preference");
    this.database().setKV(`desktop_sidebar_${name}`, collapsed ? "collapsed" : "expanded");
    return this.sidebarPreferences();
  }
  mode(): "simple" | "pro" {
    return this.database().getKV("desktop_ui_mode") === "pro" ? "pro" : "simple";
  }
  setMode(value: unknown): "simple" | "pro" {
    if (value !== "simple" && value !== "pro") throw new Error("Invalid desktop mode");
    this.database().setKV("desktop_ui_mode", value);
    return value;
  }
  codeWorkspace(): string | null {
    const value = this.database().getKV("desktop_code_workspace");
    if (!value || !path.isAbsolute(value) || value.includes("\0") || value.length > 1024) return null;
    return value;
  }
  setCodeWorkspace(root: string): { root: string } {
    if (typeof root !== "string" || !path.isAbsolute(root) || root.includes("\0") || root.length > 1024) throw new Error("Invalid workspace");
    const resolved = path.resolve(root);
    this.database().setKV("desktop_code_workspace", resolved);
    return { root: resolved };
  }
  tasks() {
    return this.database().raw.prepare("SELECT t.id,t.goal_id,t.title,t.status,t.dependencies,g.title AS goal_title FROM task_graph t JOIN goals g ON g.id=t.goal_id ORDER BY t.created_at DESC LIMIT 100").all();
  }
  audit() { return this.database().raw.prepare("SELECT created_at,tool_name,risk_level,decision,reason FROM policy_decisions ORDER BY created_at DESC LIMIT 100").all(); }
  memory(query: string) {
    const db = this.database().raw; const term = `%${query.slice(0, 100).replace(/[\\%_]/g, "\\$&")}%`;
    return (Object.entries(tables) as [MemoryKind, typeof tables[MemoryKind]][]).flatMap(([kind, spec]) => {
      const sql = `SELECT id, ${spec.title} AS title, ${spec.text} AS content, ${spec.date} AS created_at FROM ${spec.table} WHERE ${spec.text} LIKE ? ESCAPE '\\' OR ${spec.title} LIKE ? ESCAPE '\\' ORDER BY ${spec.date} DESC LIMIT 50`;
      return (db.prepare(sql).all(term, term) as { id: string; title: string; content: string; created_at: string }[]).map(row => ({ kind, ...row }));
    }).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 100);
  }
  deleteMemory(kind: string, id: string) {
    if (!Object.hasOwn(tables, kind) || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new Error("Invalid memory identifier");
    const spec = tables[kind as MemoryKind];
    const result = this.database().raw.prepare(`DELETE FROM ${spec.table} WHERE id = ?`).run(id);
    if (result.changes) this.log("Ein einzelner Gedächtniseintrag wurde gelöscht.");
    return result.changes === 1;
  }
}
