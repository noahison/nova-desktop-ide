import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { hasOnlyKeys, isUuid, likePattern } from "../../core/validation.js";
import { countRows } from "./sqlite-schema.js";
import { studioDatabase } from "./studio-schema.js";

export const DOCUMENT_COLLECTIONS = ["projects", "notes", "documentation"] as const;
export type DocumentCollection = (typeof DOCUMENT_COLLECTIONS)[number];
export type DocumentRecord = { id: string; collection: DocumentCollection; title: string; content: string; updatedAt: string };
export type DocumentDraft = { collection: DocumentCollection; title: string; content: string };

const MAX_DOCUMENTS = 10_000;

/** Validates collection/title/content shared by direct saves and approval proposals. */
export function isDocumentDraft(input: Record<string, unknown>): input is Record<string, unknown> & DocumentDraft {
  return DOCUMENT_COLLECTIONS.includes(input.collection as DocumentCollection)
    && typeof input.title === "string" && input.title.trim().length > 0 && input.title.length <= 200
    && typeof input.content === "string" && input.content.length <= 10_000;
}

export class DocumentRepository {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = studioDatabase(db);
  }

  search(query = ""): DocumentRecord[] {
    const term = likePattern(query);
    return this.db.prepare("SELECT id,collection,title,content,updated_at AS updatedAt FROM nova_documents WHERE title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT 200").all(term, term) as DocumentRecord[];
  }

  save(input: Record<string, unknown>): DocumentRecord {
    if (!hasOnlyKeys(input, ["id", "collection", "title", "content"]) || (input.id !== undefined && !isUuid(input.id)) || !isDocumentDraft(input)) throw new Error("Invalid document");
    const id = typeof input.id === "string" ? input.id : randomUUID();
    if (input.id && !this.db.prepare("SELECT id FROM nova_documents WHERE id=?").get(id)) throw new Error("Unknown document");
    if (!input.id && countRows(this.db, "SELECT COUNT(*) AS n FROM nova_documents") >= MAX_DOCUMENTS) throw new Error("Document limit reached");
    const now = new Date().toISOString();
    const title = input.title.trim();
    this.db.prepare("INSERT INTO nova_documents (id,collection,title,content,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET collection=excluded.collection,title=excluded.title,content=excluded.content,updated_at=excluded.updated_at").run(id, input.collection, title, input.content, now);
    return { id, collection: input.collection, title, content: input.content, updatedAt: now };
  }

  delete(id: string): boolean {
    if (!isUuid(id)) throw new Error("Invalid document id");
    return this.db.prepare("DELETE FROM nova_documents WHERE id=?").run(id).changes === 1;
  }
}
