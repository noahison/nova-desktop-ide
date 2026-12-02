import type Database from "better-sqlite3";
import { countRows, ensureSchema } from "./sqlite-schema.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS workspace_index_files (
  root_path TEXT NOT NULL,
  file_path TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  indexed_at TEXT NOT NULL,
  PRIMARY KEY (root_path, file_path)
);
CREATE TABLE IF NOT EXISTS workspace_chunks (
  id INTEGER PRIMARY KEY,
  root_path TEXT NOT NULL,
  file_path TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  metadata TEXT NOT NULL,
  UNIQUE (root_path, file_path, chunk_index)
);
CREATE INDEX IF NOT EXISTS idx_workspace_chunks_file ON workspace_chunks(root_path, file_path);
CREATE VIRTUAL TABLE IF NOT EXISTS workspace_chunks_fts USING fts5(content, tokenize='unicode61');
`;

export interface WorkspaceChunkMetadata {
  fileName: string;
  startLine: number;
  endLine: number;
  hash: string;
}

export interface WorkspaceChunkDraft {
  chunkIndex: number;
  content: string;
  metadata: WorkspaceChunkMetadata;
}

export interface WorkspaceFileFingerprint {
  filePath: string;
  contentHash: string;
  sizeBytes: number;
  mtimeMs: number;
}

export interface WorkspaceChunkHit {
  id: number;
  filePath: string;
  chunkIndex: number;
  content: string;
  metadata: WorkspaceChunkMetadata;
  score: number;
}

interface ChunkRow {
  id: number;
  filePath: string;
  chunkIndex: number;
  content: string;
  metadata: string;
  score: number;
}

/** SQLite store for one workspace's file fingerprints and full-text chunks. */
export class WorkspaceIndexRepository {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = ensureSchema(db, "workspace-index", SCHEMA);
  }

  fingerprints(root: string): WorkspaceFileFingerprint[] {
    return this.db.prepare(
      `SELECT file_path AS filePath, content_hash AS contentHash, size_bytes AS sizeBytes, mtime_ms AS mtimeMs
       FROM workspace_index_files WHERE root_path = ?`,
    ).all(root) as WorkspaceFileFingerprint[];
  }

  counts(root: string): { files: number; chunks: number } {
    return {
      files: countRows(this.db, "SELECT COUNT(*) AS n FROM workspace_index_files WHERE root_path = ?", root),
      chunks: countRows(this.db, "SELECT COUNT(*) AS n FROM workspace_chunks WHERE root_path = ?", root),
    };
  }

  replaceFile(root: string, filePath: string, hash: string, sizeBytes: number, mtimeMs: number, chunks: readonly WorkspaceChunkDraft[]): void {
    const existing = this.db.prepare("SELECT id FROM workspace_chunks WHERE root_path = ? AND file_path = ?").all(root, filePath) as { id: number }[];
    const removeFts = this.db.prepare("DELETE FROM workspace_chunks_fts WHERE rowid = ?");
    const removeChunks = this.db.prepare("DELETE FROM workspace_chunks WHERE root_path = ? AND file_path = ?");
    const insertChunk = this.db.prepare(
      "INSERT INTO workspace_chunks (root_path, file_path, chunk_index, content, metadata) VALUES (?, ?, ?, ?, ?)",
    );
    const insertFts = this.db.prepare("INSERT INTO workspace_chunks_fts (rowid, content) VALUES (?, ?)");
    const upsertFile = this.db.prepare(
      `INSERT INTO workspace_index_files (root_path, file_path, content_hash, size_bytes, mtime_ms, indexed_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(root_path, file_path) DO UPDATE SET
         content_hash = excluded.content_hash,
         size_bytes = excluded.size_bytes,
         mtime_ms = excluded.mtime_ms,
         indexed_at = excluded.indexed_at`,
    );
    const now = new Date().toISOString();
    this.db.transaction(() => {
      for (const row of existing) removeFts.run(row.id);
      removeChunks.run(root, filePath);
      for (const chunk of chunks) {
        const inserted = insertChunk.run(root, filePath, chunk.chunkIndex, chunk.content, JSON.stringify(chunk.metadata));
        insertFts.run(inserted.lastInsertRowid, chunk.content);
      }
      upsertFile.run(root, filePath, hash, sizeBytes, mtimeMs, now);
    })();
  }

  touch(root: string, filePath: string, sizeBytes: number, mtimeMs: number): void {
    this.db.prepare(
      "UPDATE workspace_index_files SET size_bytes = ?, mtime_ms = ? WHERE root_path = ? AND file_path = ?",
    ).run(sizeBytes, mtimeMs, root, filePath);
  }

  deleteFile(root: string, filePath: string): void {
    const existing = this.db.prepare("SELECT id FROM workspace_chunks WHERE root_path = ? AND file_path = ?").all(root, filePath) as { id: number }[];
    const removeFts = this.db.prepare("DELETE FROM workspace_chunks_fts WHERE rowid = ?");
    this.db.transaction(() => {
      for (const row of existing) removeFts.run(row.id);
      this.db.prepare("DELETE FROM workspace_chunks WHERE root_path = ? AND file_path = ?").run(root, filePath);
      this.db.prepare("DELETE FROM workspace_index_files WHERE root_path = ? AND file_path = ?").run(root, filePath);
    })();
  }

  /** Best matches for an already sanitized FTS expression. Empty input matches nothing. */
  search(root: string, match: string, limit: number): WorkspaceChunkHit[] {
    if (!root || !match.trim()) return [];
    const capped = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 32) : 8;
    let rows: ChunkRow[];
    try {
      rows = this.db.prepare(
        `SELECT c.id AS id, c.file_path AS filePath, c.chunk_index AS chunkIndex, c.content AS content, c.metadata AS metadata,
                bm25(workspace_chunks_fts) AS score
         FROM workspace_chunks_fts
         JOIN workspace_chunks c ON c.id = workspace_chunks_fts.rowid
         WHERE workspace_chunks_fts MATCH ? AND c.root_path = ?
         ORDER BY score
         LIMIT ?`,
      ).all(match, root, capped) as ChunkRow[];
    } catch {
      return [];
    }
    return rows.map((row) => ({
      id: row.id,
      filePath: row.filePath,
      chunkIndex: row.chunkIndex,
      content: row.content,
      metadata: readMetadata(row.metadata, row.filePath),
      score: row.score,
    }));
  }
}

function readMetadata(raw: string, filePath: string): WorkspaceChunkMetadata {
  const fallback = filePath.split("/").pop() || filePath;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return { fileName: fallback, startLine: 1, endLine: 1, hash: "" };
    const item = parsed as Record<string, unknown>;
    return {
      fileName: typeof item.fileName === "string" && item.fileName.length > 0 ? item.fileName : fallback,
      startLine: typeof item.startLine === "number" && item.startLine > 0 ? item.startLine : 1,
      endLine: typeof item.endLine === "number" && item.endLine > 0 ? item.endLine : 1,
      hash: typeof item.hash === "string" ? item.hash : "",
    };
  } catch {
    return { fileName: fallback, startLine: 1, endLine: 1, hash: "" };
  }
}
