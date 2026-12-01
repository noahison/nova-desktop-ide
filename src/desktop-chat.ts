import { randomUUID } from "node:crypto";
import fs from "node:fs";
import type Database from "better-sqlite3";
import { extractDocument } from "./desktop-document.js";
import { chunkDocument, searchTerms } from "./memory/desktop-chunks.js";
import { streamTextChunks } from "./memory/desktop-file-stream.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DEFAULT_CHAT_NAME = "Neuer Chat";
const TITLE_DEFAULT = 0;
const TITLE_CUSTOM = 1;
const TITLE_AUTO = 2;
const textTypes = new Set(["text/plain", "text/markdown", "text/csv", "application/json"]);
const imageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
const maxBytes = 1_000_000;
const docTypes = new Set(["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"]);
export type ChatAgent = { id: string; name: string; description: string; systemPrompt: string; model: string; skills: string[] };

/** Local, deterministic routing: no hidden provider request, no skill activation. */
export function routeChatAgent<T extends ChatAgent>(text: string, agents: T[]): T | undefined {
  const categories = [
    { words: /\b(code|coding|programm|python|javascript|typescript|software|debug|entwick|funktion|fehler|sql|html|css)\w*/i, terms: /code|programm|software|entwick|developer|engineering|debug|technik|python|typescript|javascript/i },
    { words: /\b(recherch|research|such|quelle|analyse|analys|fakten|bericht)\w*/i, terms: /recherch|research|analys|quelle|forsch|wissen/i },
    { words: /\b(kreativ|creative|schreib|text|geschichte|werbung|marketing|social|entwurf)\w*/i, terms: /kreativ|creative|schreib|text|autor|marketing|social|content/i },
  ];
  const matched = categories.filter(c => c.words.test(text));
  let best: T | undefined, high = 0;
  for (const agent of agents) {
    const profile = `${agent.name} ${agent.description} ${agent.systemPrompt}`;
    const score = matched.reduce((n, c) => n + (c.terms.test(profile) ? 1 : 0), 0);
    if (score > high) { high = score; best = agent; }
  }
  return best;
}

export class DesktopChats {
  constructor(private db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS nova_chats (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, custom_title INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS nova_chat_messages (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('user','assistant','error')), content TEXT NOT NULL, agent_name TEXT, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS nova_chat_messages_chat ON nova_chat_messages(chat_id,created_at);
      CREATE TABLE IF NOT EXISTS nova_chat_files (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, content BLOB NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS nova_chat_files_chat ON nova_chat_files(chat_id);
      CREATE TABLE IF NOT EXISTS nova_chat_file_text (file_id TEXT PRIMARY KEY, text TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS nova_chat_file_sizes (file_id TEXT PRIMARY KEY, size INTEGER NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS nova_chat_file_chunks USING fts5(file_id UNINDEXED, chunk_index UNINDEXED, content, tokenize='unicode61')`);
    const columns = db.prepare("PRAGMA table_info(nova_chats)").all() as { name: string }[];
    if (!columns.some((column) => column.name === "custom_title")) {
      db.exec("ALTER TABLE nova_chats ADD COLUMN custom_title INTEGER NOT NULL DEFAULT 1");
    }
  }
  private validId(id: unknown): id is string { return typeof id === "string" && uuid.test(id); }
  exists(id: unknown): id is string { return this.validId(id) && Boolean(this.db.prepare("SELECT id FROM nova_chats WHERE id=?").get(id)); }
  list() { return this.db.prepare("SELECT id,name,created_at AS createdAt,updated_at AS updatedAt FROM nova_chats ORDER BY updated_at DESC,id LIMIT 200").all(); }
  private validName(name: string): boolean {
    return Boolean(name.trim()) && name.length <= 100 && !/[\x00-\x1f]/.test(name);
  }
  private titleState(id: string): number | undefined {
    const row = this.db.prepare("SELECT custom_title AS customTitle FROM nova_chats WHERE id=?").get(id) as { customTitle: number } | undefined;
    return row ? Number(row.customTitle) : undefined;
  }
  /** A chat still using the automatic name may receive one generated title. */
  acceptsAutoTitle(id: unknown): id is string {
    return this.exists(id) && this.titleState(id) === TITLE_DEFAULT;
  }
  /** True once, after the first assistant answer and before any title is stored. */
  isFirstAnswer(id: unknown): boolean {
    if (!this.acceptsAutoTitle(id)) return false;
    const count = this.db.prepare("SELECT COUNT(*) AS n FROM nova_chat_messages WHERE chat_id=? AND role='assistant'").get(id) as { n: number };
    return count.n === 1;
  }
  create(name?: unknown) {
    const automatic = name === undefined;
    const label = automatic ? DEFAULT_CHAT_NAME : name;
    if (typeof label !== "string" || !this.validName(label)) throw new Error("Ungültiger Chatname.");
    if ((this.db.prepare("SELECT COUNT(*) AS n FROM nova_chats").get() as {n:number}).n >= 200) throw new Error("Maximale Chatanzahl erreicht.");
    const id = randomUUID(), now = new Date().toISOString();
    this.db.prepare("INSERT INTO nova_chats (id, name, created_at, updated_at, custom_title) VALUES (?,?,?,?,?)").run(id, label.trim(), now, now, automatic ? TITLE_DEFAULT : TITLE_CUSTOM);
    return {id, name: label.trim(), createdAt: now, updatedAt: now};
  }
  rename(id: unknown, name: unknown) {
    if (!this.exists(id) || typeof name !== "string" || !this.validName(name)) throw new Error("Ungültiger Chat oder Name.");
    this.db.prepare("UPDATE nova_chats SET name=?,updated_at=?,custom_title=? WHERE id=?").run(name.trim(), new Date().toISOString(), TITLE_CUSTOM, id);
  }
  /** Stores a generated title only while the user has not chosen one. */
  applyAutoTitle(id: unknown, name: unknown): boolean {
    if (!this.acceptsAutoTitle(id) || typeof name !== "string" || !this.validName(name)) return false;
    return this.db.prepare("UPDATE nova_chats SET name=?,updated_at=?,custom_title=? WHERE id=? AND custom_title=?").run(name.trim(), new Date().toISOString(), TITLE_AUTO, id, TITLE_DEFAULT).changes > 0;
  }
  remove(id: unknown) {
    if (!this.exists(id)) throw new Error("Chat nicht gefunden.");
    this.db.transaction(() => { this.db.prepare("DELETE FROM nova_chat_messages WHERE chat_id=?").run(id); this.db.prepare("DELETE FROM nova_chat_file_chunks WHERE file_id IN (SELECT id FROM nova_chat_files WHERE chat_id=?)").run(id); this.db.prepare("DELETE FROM nova_chat_file_text WHERE file_id IN (SELECT id FROM nova_chat_files WHERE chat_id=?)").run(id); this.db.prepare("DELETE FROM nova_chat_file_sizes WHERE file_id IN (SELECT id FROM nova_chat_files WHERE chat_id=?)").run(id); this.db.prepare("DELETE FROM nova_chat_files WHERE chat_id=?").run(id); this.db.prepare("DELETE FROM nova_chats WHERE id=?").run(id); })();
  }
  messages(id: unknown) {
    if (!this.exists(id)) throw new Error("Chat nicht gefunden.");
    return this.db.prepare("SELECT id,role,content AS text,agent_name AS agentName,created_at AS createdAt FROM (SELECT rowid AS seq,* FROM nova_chat_messages WHERE chat_id=? ORDER BY rowid DESC LIMIT 500) ORDER BY seq ASC").all(id) as {id:string;role:"user"|"assistant"|"error";text:string;agentName:string|null;createdAt:string}[];
  }
  addMessage(id: unknown, role: "user"|"assistant"|"error", content: string, agentName?: string) {
    if (!this.exists(id) || !content || content.length > 20_000) throw new Error("Ungültige Nachricht.");
    const now = new Date().toISOString();
    this.db.transaction(() => { this.db.prepare("INSERT INTO nova_chat_messages VALUES (?,?,?,?,?,?)").run(randomUUID(),id,role,content,agentName ?? null,now); this.db.prepare("UPDATE nova_chats SET updated_at=? WHERE id=?").run(now,id); })();
  }
  files(id: unknown) {
    if (!this.exists(id)) throw new Error("Chat nicht gefunden.");
    return this.db.prepare("SELECT f.id,f.name,f.mime,COALESCE((SELECT size FROM nova_chat_file_sizes s WHERE s.file_id=f.id),length(f.content)) AS size,f.created_at AS createdAt,(SELECT count(*) FROM nova_chat_file_chunks c WHERE c.file_id=f.id) AS sections FROM nova_chat_files f WHERE f.chat_id=? ORDER BY f.rowid").all(id);
  }
  async addFile(id: unknown, name: unknown, mime: unknown, encoded: unknown) {
    if (!this.exists(id) || typeof name !== "string" || !name.trim() || name.length > 180 || /[\x00-\x1f\\/]/.test(name) || typeof mime !== "string" || (!textTypes.has(mime) && !imageTypes.has(mime) && !docTypes.has(mime)) || typeof encoded !== "string" || encoded.length > Math.ceil(maxBytes/3)*4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) throw new Error("Dateityp oder Datei ungültig.");
    const bytes = Buffer.from(encoded,"base64");
    if (!bytes.length || bytes.length > maxBytes || bytes.toString("base64") !== encoded) throw new Error("Datei zu groß oder ungültig.");
    return this.addFileBytes(id, name, mime, bytes);
  }
  /** Large files are indexed from the private spool; the original upload is not retained. */
  async addFilePath(id: unknown, name: unknown, mime: unknown, filename: string) {
    const size = fs.statSync(filename).size;
    if (!this.exists(id) || typeof name !== "string" || !name.trim() || name.length > 180 || /[\x00-\x1f\\/]/.test(name) || typeof mime !== "string" || (!textTypes.has(mime) && !imageTypes.has(mime) && !docTypes.has(mime)) || size <= 0 || size > 150_000_000) throw new Error("Dateityp oder Datei ungültig (maximal 150 MB).");
    if (imageTypes.has(mime) && size > 200_000) throw new Error("Bilder dürfen höchstens 200 KB groß sein.");
    if (size <= 1_000_000) return this.addFileBytes(id, name, mime, await fs.promises.readFile(filename));
    let extracted: string | undefined;
    if (docTypes.has(mime)) {
      const fd = fs.openSync(filename, "r"); const header = Buffer.alloc(5);
      try { fs.readSync(fd, header, 0, 5, 0); } finally { fs.closeSync(fd); }
      const pdf = mime === "application/pdf";
      if (pdf ? header.toString() !== "%PDF-" : header.subarray(0,4).toString("hex") !== "504b0304") throw new Error("Ungültiges Dokument.");
      extracted = await extractDocument(filename, pdf ? "pdf" : "docx");
    }
    const fileId = randomUUID(), now = new Date().toISOString();
    const sections = this.db.transaction(() => {
      if (!this.exists(id)) throw new Error("Chat nicht gefunden.");
      if ((this.db.prepare("SELECT COUNT(*) AS n FROM nova_chat_files WHERE chat_id=?").get(id) as {n:number}).n >= 4) throw new Error("Höchstens vier Dateien pro Chat.");
      this.db.prepare("INSERT INTO nova_chat_files VALUES (?,?,?,?,?,?)").run(fileId,id,name.trim(),mime,Buffer.alloc(0),now);
      this.db.prepare("INSERT INTO nova_chat_file_sizes VALUES (?,?)").run(fileId,size);
      const insert = this.db.prepare("INSERT INTO nova_chat_file_chunks(file_id,chunk_index,content) VALUES (?,?,?)");
      let index = 0;
      for (const chunk of extracted === undefined ? streamTextChunks(filename) : chunkDocument(extracted)) insert.run(fileId,index++,chunk);
      if (!index) throw new Error("Die Datei enthält keinen auslesbaren Text.");
      return index;
    })();
    return {id:fileId,name:name.trim(),mime,size,createdAt:now,sections};
  }
  async addFileBytes(id: unknown, name: unknown, mime: unknown, bytes: Buffer) {
    if (!this.exists(id) || typeof name !== "string" || !name.trim() || name.length > 180 || /[\x00-\x1f\\/]/.test(name) || typeof mime !== "string" || (!textTypes.has(mime) && !imageTypes.has(mime) && !docTypes.has(mime)) || !bytes.length || bytes.length > 150_000_000) throw new Error("Dateityp oder Datei ungültig (maximal 150 MB).");
    if (imageTypes.has(mime) && bytes.length > 200_000) throw new Error("Bilder dürfen höchstens 200 KB groß sein.");
    if (textTypes.has(mime) && (bytes.includes(0) || !Buffer.from(bytes.toString("utf8"),"utf8").equals(bytes))) throw new Error("Bitte eine UTF-8-Textdatei auswählen.");
    if (mime === "image/png" && !bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw new Error("Ungültiges PNG-Bild.");
    if (mime === "image/jpeg" && !(bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)) throw new Error("Ungültiges JPEG-Bild.");
    if (mime === "image/webp" && !(bytes.subarray(0,4).toString()==="RIFF" && bytes.subarray(8,12).toString()==="WEBP")) throw new Error("Ungültiges WebP-Bild.");
    let extracted: string | undefined;
    if (mime === "application/pdf") {
      if (bytes.subarray(0,5).toString() !== "%PDF-") throw new Error("Ungültige PDF-Datei.");
      extracted = await extractDocument(bytes, "pdf");
    } else if (mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
      if (bytes.subarray(0,4).toString("hex") !== "504b0304") throw new Error("Ungültige DOCX-Datei.");
      extracted = await extractDocument(bytes, "docx");
    }
    const fileId=randomUUID(), now=new Date().toISOString();
    this.db.transaction(() => {
      if (!this.exists(id)) throw new Error("Chat nicht gefunden.");
      if ((this.db.prepare("SELECT COUNT(*) AS n FROM nova_chat_files WHERE chat_id=?").get(id) as {n:number}).n >= 4) throw new Error("Höchstens vier Dateien pro Chat.");
      this.db.prepare("INSERT INTO nova_chat_files VALUES (?,?,?,?,?,?)").run(fileId,id,name.trim(),mime,bytes,now);
      const text = extracted ?? (textTypes.has(mime) ? bytes.toString("utf8") : undefined);
      if (text !== undefined && (bytes.length > 1_000_000 || text.length > 50_000)) {
        const insert = this.db.prepare("INSERT INTO nova_chat_file_chunks(file_id,chunk_index,content) VALUES (?,?,?)");
        let index = 0; for (const chunk of chunkDocument(text)) insert.run(fileId,index++,chunk);
      } else if (extracted !== undefined) this.db.prepare("INSERT INTO nova_chat_file_text VALUES (?,?)").run(fileId,extracted);
    })();
    const sections = (this.db.prepare("SELECT count(*) AS n FROM nova_chat_file_chunks WHERE file_id=?").get(fileId) as {n:number}).n;
    return {id:fileId,name:name.trim(),mime,size:bytes.length,createdAt:now,sections};
  }
  removeFile(chat: unknown, file: unknown) {
    if (!this.exists(chat) || !this.validId(file)) throw new Error("Ungültige Datei.");
    this.db.transaction(() => { if (!this.db.prepare("DELETE FROM nova_chat_files WHERE chat_id=? AND id=?").run(chat,file).changes) throw new Error("Datei nicht gefunden."); this.db.prepare("DELETE FROM nova_chat_file_text WHERE file_id=?").run(file); this.db.prepare("DELETE FROM nova_chat_file_sizes WHERE file_id=?").run(file); this.db.prepare("DELETE FROM nova_chat_file_chunks WHERE file_id=?").run(file); })();
  }
  attachments(id: unknown, question = "") {
    if (!this.exists(id)) throw new Error("Chat nicht gefunden.");
    const rows = this.db.prepare("SELECT f.id,f.name,f.mime,CASE WHEN EXISTS (SELECT 1 FROM nova_chat_file_chunks c WHERE c.file_id=f.id) THEN NULL ELSE f.content END AS content,t.text AS extractedText FROM nova_chat_files f LEFT JOIN nova_chat_file_text t ON t.file_id=f.id WHERE f.chat_id=? ORDER BY f.rowid").all(id) as {id:string;name:string;mime:string;content:Buffer|null;extractedText:string|null}[];
    const terms = searchTerms(question);
    return rows.map(file => {
      if (file.content !== null) return {...file,content:file.content};
      const chunks = terms ? this.db.prepare("SELECT chunk_index AS idx,content FROM nova_chat_file_chunks WHERE nova_chat_file_chunks MATCH ? AND file_id=? ORDER BY bm25(nova_chat_file_chunks) LIMIT 3").all(terms,file.id) as {idx:number;content:string}[] : [];
      return {...file,content:Buffer.alloc(0),extractedText:chunks.length ? chunks.map(c=>`[Abschnitt ${Number(c.idx)+1}] ${c.content.slice(0, 12000)}`).join("\n\n") : "Keine relevanten Abschnitte gefunden."};
    });
  }
}
