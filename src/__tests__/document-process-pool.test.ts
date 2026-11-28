import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { crashDocumentWorkerForTest, extractDocument } from "../infrastructure/documents/document-process-pool.js";

const require = createRequire(import.meta.url);
const dirs: string[] = [];
afterAll(() => { for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true }); });

async function docxFile(text: string): Promise<string> {
  const JSZip = createRequire(require.resolve("mammoth"))("jszip") as { new (): { file: (name: string, data: string) => void; generateAsync: (options: { type: "nodebuffer" }) => Promise<Buffer> } };
  const zip = new JSZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file("word/document.xml", `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-pool-"));
  dirs.push(dir);
  const filename = path.join(dir, "note.docx");
  fs.writeFileSync(filename, await zip.generateAsync({ type: "nodebuffer" }));
  return filename;
}

describe("document process pool", () => {
  it("extracts a document in a child process and keeps working after that child crashes", async () => {
    process.env.NOVA_DOCUMENT_POOL_TEST = "1";
    const parent = process.pid;
    try {
      const first = await docxFile("Erster Absatz");
      expect(await extractDocument(first, "docx")).toContain("Erster Absatz");
      await crashDocumentWorkerForTest();
      expect(process.pid).toBe(parent);
      const second = await docxFile("Zweiter Absatz");
      expect(await extractDocument(second, "docx")).toContain("Zweiter Absatz");
      await expect(extractDocument(Buffer.from("not a pdf"), "pdf")).rejects.toThrow(/Dokument/);
    } finally {
      delete process.env.NOVA_DOCUMENT_POOL_TEST;
    }
  }, 60_000);
});
