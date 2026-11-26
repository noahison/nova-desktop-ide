import {describe, expect, it} from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createRequire} from "node:module";
import {randomBytes} from "node:crypto";
import Database from "better-sqlite3";
import {DesktopChats} from "../desktop-chat.js";
import {chunkDocument, searchTerms} from "../memory/desktop-chunks.js";

describe("large local chat documents", () => {
  it("chunks with overlap and sanitizes FTS query terms", () => {
    const words = Array.from({length: 1800}, (_,i)=>`w${i}`);
    const chunks = [...chunkDocument(words.join(" "))];
    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toContain("w899"); expect(chunks[1]).toContain("w800");
    expect(searchTerms('alpha OR "evil" *')).toBe('"alpha" OR "evil"');
  });
  it("streams a large UTF-8 file and rejects invalid UTF-8 without leaving database rows", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-stream-"));
    const db = new Database(":memory:");
    try {
      const chats = new DesktopChats(db), chat = chats.create("Stream");
      const file = path.join(dir, "data.txt");
      fs.writeFileSync(file, "wort groß ".repeat(500000) + " eindeutigfundstelle");
      const result = await chats.addFilePath(chat.id, "data.txt", "text/plain", file);
      expect(result.size).toBeGreaterThan(5_000_000);
      expect((chats.files(chat.id)[0] as {size:number}).size).toBe(result.size);
      expect((db.prepare("SELECT length(content) AS n FROM nova_chat_files WHERE id=?").get(result.id) as {n:number}).n).toBe(0);
      expect(chats.attachments(chat.id,"eindeutigfundstelle")[0].extractedText).toContain("eindeutigfundstelle");
      fs.writeFileSync(file, Buffer.concat([Buffer.alloc(1_000_001, 65), Buffer.from([255])]));
      await expect(chats.addFilePath(chat.id,"invalid.txt","text/plain",file)).rejects.toThrow();
      expect(chats.files(chat.id)).toHaveLength(1);
      chats.removeFile(chat.id,result.id);
      expect((db.prepare("SELECT count(*) n FROM nova_chat_file_sizes").get() as {n:number}).n).toBe(0);
    } finally {db.close(); fs.rmSync(dir,{recursive:true,force:true});}
  },60000);
  it("extracts a large DOCX from archive members and indexes its text", async () => {
    const req = createRequire(import.meta.url);
    const JSZip = createRequire(req.resolve("mammoth"))("jszip");
    const zip = new JSZip();
    zip.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    zip.file("_rels/.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    zip.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Einzigartigermammut Suchbegriff</w:t></w:r></w:p></w:body></w:document>`);
    zip.file("word/media/blob.bin", randomBytes(10_100_000));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),"nova-docx-stream-")), db = new Database(":memory:");
    try {
      const filename = path.join(dir,"large.docx");
      fs.writeFileSync(filename, await zip.generateAsync({type:"nodebuffer", compression:"STORE"}));
      const chats = new DesktopChats(db), chat = chats.create("DOCX");
      const file = await chats.addFilePath(chat.id,"large.docx","application/vnd.openxmlformats-officedocument.wordprocessingml.document",filename);
      expect(file.size).toBeGreaterThan(10_000_000);
      expect(chats.attachments(chat.id,"Einzigartigermammut")[0].extractedText).toContain("Einzigartigermammut");
    } finally {db.close();fs.rmSync(dir,{recursive:true,force:true});}
  },60000);
  it("indexes and retrieves a >5 MB file only for its chat and removes its index", async () => {
    const db = new Database(":memory:");
    try {
      const chats = new DesktopChats(db), a = chats.create("A"), b = chats.create("B");
      const content = Buffer.from(("common ordinary background filler words ".repeat(160000)) + " uniquefindingzeta rescue relevant content");
      expect(content.length).toBeGreaterThan(5_000_000);
      const file = await chats.addFileBytes(a.id,"large.txt","text/plain",content);
      expect(file.sections).toBeGreaterThan(2);
      const aContext = chats.attachments(a.id,"uniquefindingzeta");
      expect(aContext[0].extractedText).toContain("uniquefindingzeta");
      expect(aContext[0].extractedText!.length).toBeLessThan(40_000);
      expect(chats.attachments(b.id,"uniquefindingzeta")).toEqual([]);
      chats.removeFile(a.id,file.id);
      expect((db.prepare("SELECT COUNT(*) n FROM nova_chat_file_chunks").get() as {n:number}).n).toBe(0);
    } finally { db.close(); }
  },60000);
});
