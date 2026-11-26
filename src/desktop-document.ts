import { Worker } from "node:worker_threads";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const pdfModule = require.resolve("pdfjs-dist/legacy/build/pdf.mjs");
const mammothModule = require.resolve("mammoth");
const yauzlModule = require.resolve("yauzl");

// Untrusted document parsing is isolated from the backend with bounded memory/time.
const workerSource = String.raw`
const { parentPort, workerData } = require('node:worker_threads');
const { pathToFileURL } = require('node:url');
const bytes = Buffer.from(workerData.bytes);
async function checkDocx() {
  const yauzl = require(workerData.yauzl);
  await new Promise((resolve, reject) => {
    yauzl.fromBuffer(bytes, {lazyEntries:true, validateEntrySizes:true, strictFileNames:true}, (error, zip) => {
      if (error) return reject(error);
      let total=0,count=0,document=false; const names=new Set();
      zip.on('error', reject);
      zip.on('entry', entry => {
        count++; total += entry.uncompressedSize;
        if (count>1000 || total>10_000_000 || entry.uncompressedSize>5_000_000 || (entry.generalPurposeBitFlag & 1) || entry.fileName.includes('\\') || entry.fileName.startsWith('/') || entry.fileName.split('/').includes('..') || names.has(entry.fileName)) { zip.close(); reject(Error('unsafe zip')); return; }
        names.add(entry.fileName);
        if (entry.fileName === 'word/document.xml') document=true;
        zip.readEntry();
      });
      zip.on('end', () => document ? resolve() : reject(Error('missing document')));
      zip.readEntry();
    });
  });
}
(async()=>{
  let text='';
  if(workerData.kind==='pdf'){
    const pdfjs=await import(pathToFileURL(workerData.pdf).href);
    const task=pdfjs.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,disableFontFace:true,useSystemFonts:false,useWorkerFetch:false,stopAtErrors:true});
    const doc=await task.promise;
    try {
      if(doc.numPages>100)throw Error('too many pages');
      for(let n=1;n<=doc.numPages;n++){
        const page=await doc.getPage(n); const content=await page.getTextContent();
        text += content.items.map(x => typeof x.str==='string' ? x.str : '').join(' ')+'\n';
        if(text.length>50_000)throw Error('too much text');
        page.cleanup();
      }
    } finally { await doc.destroy(); }
  } else {
    await checkDocx();
    const mammoth=require(workerData.mammoth);
    const result=await mammoth.extractRawText({buffer:bytes}); text=result.value;
  }
  if(!text.trim())throw Error('empty');
  if(text.length>50_000)throw Error('too much text');
  parentPort.postMessage({ok:true,text});
})().catch(()=>parentPort.postMessage({ok:false}));
`;

export async function extractDocument(bytes: Buffer, kind: "pdf" | "docx"): Promise<string> {
  const worker = new Worker(workerSource, { eval: true, workerData: { bytes, kind, pdf: pdfModule, mammoth: mammothModule, yauzl: yauzlModule }, resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 } });
  try {
    return await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Die Dokumentenprüfung hat zu lange gedauert.")), 12_000);
      worker.once("message", (value: unknown) => {
        clearTimeout(timer);
        if (value && typeof value === "object" && "ok" in value && value.ok === true && "text" in value && typeof value.text === "string") resolve(value.text);
        else reject(new Error("Dokument ungültig, verschlüsselt, zu groß oder ohne auslesbaren Text."));
      });
      worker.once("error", () => { clearTimeout(timer); reject(new Error("Dokument konnte nicht sicher ausgelesen werden.")); });
      worker.once("exit", code => { if (code !== 0) { clearTimeout(timer); reject(new Error("Dokument konnte nicht sicher ausgelesen werden.")); } });
    });
  } finally { await worker.terminate(); }
}
