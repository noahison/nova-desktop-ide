import { describe, it, expect } from "vitest";
import Database from "better-sqlite3";
import { DesktopChats } from "../desktop-chat.js";

// Minimal real OOXML document, containing only non-sensitive test text.
const docx = Buffer.from("UEsDBBQAAAAIAEmMel3MVIwQ4QAAAJwBAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbH2QTU7DMBCFr2J5i2KHLhBCSbqAsgQW5QCWM0ks7BnLMw3h9iht6QIV1u/ne3rNdklRzVA4ELb61tRaAXrqA46tft8/V/d62zX7rwyslhSRWz2J5Adr2U+QHBvKgEuKA5XkhA2V0WbnP9wIdlPXd9YTCqBUsnbornmCwR2iqN0igCdsgchaPZ6MK6vVLucYvJNAaGfsf1GqM8EUiEcPTyHzzZKitlcJq/I34Jx7naGU0IN6c0VeXIJW208qve3JHxKgmP9rruykYQgeLvm1LRfywBxwTNFclOQC/uy3x7u7b1BLAwQUAAAACABJjHpdNlfe3KQAAAAYAQAACwAAAF9yZWxzLy5yZWxzjc+xCsIwFAXQXwlvN2kdRKRpFxG6Sv2AkLy2wSQvJFHr37s4WHFwvVzO5Tbd4h27Y8qWgoSaV8AwaDI2TBIuw2mzh65tzuhUsRTybGNmi3chS5hLiQchsp7Rq8wpYli8Gyl5VTKnNImo9FVNKLZVtRPp04C1yXojIfWmBjY8I/5j0zhajUfSN4+h/Jj4agAbVJqwSHhQMsK8Y754B6JtxOpi+wJQSwMEFAAAAAgASYx6XVvEd+ijAAAA0wAAABEAAAB3b3JkL2RvY3VtZW50LnhtbEXOvQ6CMBQF4FdpukvRwRgCGH/iKIsaVywXaNL2NrdF6tub4uDyneXk5JT7aDR7A3mFtuLrLOcMrMRO2aHi99tlteP7upyLDuVkwAYWjba+mCs+huAKIbwcwbQ+Qwc2Gt0jmTb4DGkQM1LnCCV4r+xgtNjk+VaYVlmeJl/YfVK6BCVCfW5OT3YE5Z0CHSAG1k9A7No8DqVIhSQtusXfiPgfrL9QSwECFAAUAAAACABJjHpdzFSMEOEAAACcAQAAEwAAAAAAAAAAAAAAgAEAAAAAW0NvbnRlbnRfVHlwZXNdLnhtbFBLAQIUABQAAAAIAEmMel02V97cpAAAABgBAAALAAAAAAAAAAAAAACAARIBAABfcmVscy8ucmVsc1BLAQIUABQAAAAIAEmMel1bxHfoowAAANMAAAARAAAAAAAAAAAAAACAAd8BAAB3b3JkL2RvY3VtZW50LnhtbFBLBQYAAAAAAwADALkAAACxAgAAAAA=", "base64");
function pdf(): Buffer {
  const stream = "BT /F1 18 Tf 40 100 Td (PDF Beispieltext fuer NOVA) Tj ET";
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`];
  let body="%PDF-1.4\n"; const offsets=[0];
  objects.forEach((value,index)=>{ offsets.push(Buffer.byteLength(body)); body += `${index+1} 0 obj\n${value}\nendobj\n`; });
  const start=Buffer.byteLength(body); body += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const n of offsets.slice(1)) body += `${String(n).padStart(10,"0")} 00000 n \n`;
  body += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(body);
}
const mimeDocx="application/vnd.openxmlformats-officedocument.wordprocessingml.document";
describe("chat document attachments",()=>{
  it("extracts PDF and DOCX into chat-scoped SQLite context",async()=>{
    const db=new Database(":memory:"); try { const chats=new DesktopChats(db), a=chats.create("A"),b=chats.create("B");
      const first=await chats.addFile(a.id,"a.pdf","application/pdf",pdf().toString("base64"));
      await chats.addFile(a.id,"b.docx",mimeDocx,docx.toString("base64"));
      expect(chats.attachments(a.id)[0].extractedText).toContain("PDF Beispieltext fuer NOVA");
      expect(chats.attachments(a.id)[1].extractedText).toContain("DOCX Beispieltext fuer NOVA");
      expect(chats.attachments(b.id)).toEqual([]);
      chats.removeFile(a.id,first.id);
      expect(db.prepare("SELECT count(*) AS n FROM nova_chat_file_text WHERE file_id=?").get(first.id)).toEqual({n:0});
    } finally {db.close();}
  },30000);
  it("rejects broken, mismatched and empty documents without saving",async()=>{
    const db=new Database(":memory:"); try {const chats=new DesktopChats(db),a=chats.create();
      await expect(chats.addFile(a.id,"bad.pdf","application/pdf",Buffer.from("%PDF- broken").toString("base64"))).rejects.toThrow();
      await expect(chats.addFile(a.id,"bad.docx",mimeDocx,Buffer.from("not a zip").toString("base64"))).rejects.toThrow();
      expect(chats.files(a.id)).toEqual([]);
    } finally {db.close();}
  },30000);
});
