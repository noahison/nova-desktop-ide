import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { extractDocument } from "./desktop-document.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const textTypes = new Set(["text/plain", "text/markdown", "text/csv", "application/json"]);
const imageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
const maxBytes = 1_000_000;
const docTypes = new Set(["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"]);
export type ChatAgent = { id: string; name: string; description: string; systemPrompt: string; model: string; skills: string[] };

/** Local, deterministic routing: no hidden provider request, no skill activation. */
export function routeChatAgent(text: string, agents: ChatAgent[]): ChatAgent | undefined {
  const categories = [
    { words: /\b(code|coding|programm|python|javascript|typescript|software|debug|entwick|funktion|fehler|sql|html|css)\w*/i, terms: /code|programm|software|entwick|developer|engineering|debug|technik|python|typescript|javascript/i },
    { words: /\b(recherch|research|such|quelle|analyse|analys|fakten|bericht)\w*/i, terms: /recherch|research|analys|quelle|forsch|wissen/i },
    { words: /\b(kreativ|creative|schreib|text|geschichte|werbung|marketing|social|entwurf)\w*/i, terms: /kreativ|creative|schreib|text|autor|marketing|social|content/i },
  ];
  const matched = categories.filter(c => c.words.test(text));
  let best: ChatAgent | undefined, high = 0;
  for (const agent of agents) {
    const profile = `${agent.name} ${agent.description} ${agent.systemPrompt}`;
    const score = matched.reduce((n, c) => n + (c.terms.test(profile) ? 1 : 0), 0);
    if (score > high) { high = score; best = agent; }
  }
  return best;
}

export class DesktopChats {
  constructor(private db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS nova_chats (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS nova_chat_messages (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('user','assistant','error')), content TEXT NOT NULL, agent_name TEXT, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS nova_chat_messages_chat ON nova_chat_messages(chat_id,created_at);
      CREATE TABLE IF NOT EXISTS nova_chat_files (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, content BLOB NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS nova_chat_files_chat ON nova_chat_files(chat_id);
      CREATE TABLE IF NOT EXISTS nova_chat_file_text (file_id TEXT PRIMARY KEY, text TEXT NOT NULL)`);
  }
  private validId(id: unknown): id is string { return typeof id === "string" && uuid.test(id); }
  exists(id: unknown): id is string { return this.validId(id) && Boolean(this.db.prepare("SELECT id FROM nova_chats WHERE id=?").get(id)); }
  list() { return this.db.prepare("SELECT id,name,created_at AS createdAt,updated_at AS updatedAt FROM nova_chats ORDER BY updated_at DESC,id LIMIT 200").all(); }
  create(name: unknown = "Neuer Chat") {
    if (typeof name !== "string" || !name.trim() || name.length > 100 || /[\x00-\x1f]/.test(name)) throw new Error("Ungültiger Chatname.");
    if ((this.db.prepare("SELECT COUNT(*) AS n FROM nova_chats").get() as {n:number}).n >= 200) throw new Error("Maximale Chatanzahl erreicht.");
    const id = randomUUID(), now = new Date().toISOString();
    this.db.prepare("INSERT INTO nova_chats VALUES (?,?,?,?)").run(id,name.trim(),now,now);
    return {id,name:name.trim(),createdAt:now,updatedAt:now};
  }
  rename(id: unknown, name: unknown) {
    if (!this.exists(id) || typeof name !== "string" || !name.trim() || name.length > 100 || /[\x00-\x1f]/.test(name)) throw new Error("Ungültiger Chat oder Name.");
    this.db.prepare("UPDATE nova_chats SET name=?,updated_at=? WHERE id=?").run(name.trim(),new Date().toISOString(),id);
  }
  remove(id: unknown) {
    if (!this.exists(id)) throw new Error("Chat nicht gefunden.");
    this.db.transaction(() => { this.db.prepare("DELETE FROM nova_chat_messages WHERE chat_id=?").run(id); this.db.prepare("DELETE FROM nova_chat_file_text WHERE file_id IN (SELECT id FROM nova_chat_files WHERE chat_id=?)").run(id); this.db.prepare("DELETE FROM nova_chat_files WHERE chat_id=?").run(id); this.db.prepare("DELETE FROM nova_chats WHERE id=?").run(id); })();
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
    return this.db.prepare("SELECT id,name,mime,length(content) AS size,created_at AS createdAt FROM nova_chat_files WHERE chat_id=? ORDER BY rowid").all(id);
  }
  async addFile(id: unknown, name: unknown, mime: unknown, encoded: unknown) {
    if (!this.exists(id) || typeof name !== "string" || !name.trim() || name.length > 180 || /[\x00-\x1f\\/]/.test(name) || typeof mime !== "string" || (!textTypes.has(mime) && !imageTypes.has(mime) && !docTypes.has(mime)) || typeof encoded !== "string" || encoded.length > Math.ceil(maxBytes/3)*4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) throw new Error("Dateityp oder Datei ungültig.");
    const bytes = Buffer.from(encoded,"base64");
    if (!bytes.length || bytes.length > maxBytes || bytes.toString("base64") !== encoded) throw new Error("Datei zu groß oder ungültig.");
    if (!docTypes.has(mime) && bytes.length > 200_000) throw new Error("Textdateien und Bilder dürfen höchstens 200 KB groß sein.");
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
      if (extracted !== undefined) this.db.prepare("INSERT INTO nova_chat_file_text VALUES (?,?)").run(fileId,extracted);
    })();
    return {id:fileId,name:name.trim(),mime,size:bytes.length,createdAt:now};
  }
  removeFile(chat: unknown, file: unknown) {
    if (!this.exists(chat) || !this.validId(file)) throw new Error("Ungültige Datei.");
    this.db.transaction(() => { if (!this.db.prepare("DELETE FROM nova_chat_files WHERE chat_id=? AND id=?").run(chat,file).changes) throw new Error("Datei nicht gefunden."); this.db.prepare("DELETE FROM nova_chat_file_text WHERE file_id=?").run(file); })();
  }
  attachments(id: unknown) {
    if (!this.exists(id)) throw new Error("Chat nicht gefunden.");
    return this.db.prepare("SELECT f.name,f.mime,f.content,t.text AS extractedText FROM nova_chat_files f LEFT JOIN nova_chat_file_text t ON t.file_id=f.id WHERE f.chat_id=? ORDER BY f.rowid").all(id) as {name:string;mime:string;content:Buffer;extractedText:string|null}[];
  }
}
