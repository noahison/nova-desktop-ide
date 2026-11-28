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
const bytes = workerData.bytes ? Buffer.from(workerData.bytes) : undefined;
async function checkDocx() {
  const yauzl = require(workerData.yauzl);
  return await new Promise((resolve, reject) => {
    const open = bytes ? cb => yauzl.fromBuffer(bytes, {lazyEntries:true, validateEntrySizes:true, strictFileNames:true}, cb) : cb => yauzl.open(workerData.path, {lazyEntries:true, validateEntrySizes:true, strictFileNames:true}, cb);
    open((error, zip) => {
      if (error) return reject(error);
      let total=0,count=0,document=false; const names=new Set();
      zip.on('error', reject);
      zip.on('entry', entry => {
        count++; total += entry.uncompressedSize;
        if (count>5000 || total>200_000_000 || entry.uncompressedSize>150_000_000 || (entry.generalPurposeBitFlag & 1) || entry.fileName.includes('\\') || entry.fileName.startsWith('/') || entry.fileName.split('/').includes('..') || names.has(entry.fileName)) { zip.close(); reject(Error('unsafe zip')); return; }
        names.add(entry.fileName);
        if (entry.fileName === 'word/document.xml') document=true;
        zip.readEntry();
      });
      zip.on('end', () => document ? resolve(names) : reject(Error('missing document')));
      zip.readEntry();
    });
  });
}
// Mammoth accepts a ZIP adapter. Open only requested members, never the full archive.
function lazyDocx(names) {
  const yauzl = require(workerData.yauzl);
  return {
    exists: name => names.has(name),
    read: (name, encoding) => new Promise((resolve, reject) => {
      yauzl.open(workerData.path, {lazyEntries:true, validateEntrySizes:true, strictFileNames:true}, (error, zip) => {
        if (error) return reject(error);
        zip.on('error', reject);
        zip.on('end', () => reject(Error('missing zip member')));
        zip.on('entry', entry => {
          if (entry.fileName !== name) return zip.readEntry();
          if (entry.uncompressedSize > 24_000_000) { zip.close(); reject(Error('document member too large')); return; }
          zip.openReadStream(entry, (err, stream) => {
            if (err) { zip.close(); reject(err); return; }
            let size=0; const chunks=[];
            stream.on('data', chunk => { size+=chunk.length; if (size>24_000_000) { stream.destroy(Error('document member too large')); return; } chunks.push(chunk); });
            stream.on('error', err => { zip.close(); reject(err); });
            stream.on('end', () => { zip.close(); const value=Buffer.concat(chunks,size); resolve(encoding ? value.toString(encoding) : new Uint8Array(value)); });
          });
        });
        zip.readEntry();
      });
    })
  };
}
(async()=>{
  let text='';
  if(workerData.kind==='pdf'){
    const pdfjs=await import(pathToFileURL(workerData.pdf).href);
    const task=pdfjs.getDocument({... (bytes ? {data:new Uint8Array(bytes)} : {url:workerData.path,disableStream:true,disableAutoFetch:true,rangeChunkSize:65536}),isEvalSupported:false,disableFontFace:true,useSystemFonts:false,useWorkerFetch:false,stopAtErrors:true});
    const doc=await task.promise;
    try {
      if(doc.numPages>5000)throw Error('too many pages');
      for(let n=1;n<=doc.numPages;n++){
        const page=await doc.getPage(n); const content=await page.getTextContent();
        text += content.items.map(x => typeof x.str==='string' ? x.str : '').join(' ')+'\n';
        if(text.length>24_000_000)throw Error('too much text');
        page.cleanup();
      }
    } finally { await doc.destroy(); }
  } else {
    const names=await checkDocx();
    const mammoth=require(workerData.mammoth);
    const result=await mammoth.extractRawText(bytes ? {buffer:bytes} : {file:lazyDocx(names)}); text=result.value;
  }
  if(!text.trim())throw Error('empty');
  if(text.length>24_000_000)throw Error('too much text');
  parentPort.postMessage({ok:true,text});
})().catch(()=>parentPort.postMessage({ok:false}));
`;

export async function extractDocument(input: Buffer | string, kind: "pdf" | "docx"): Promise<string> {
  const worker = new Worker(workerSource, { eval: true, workerData: { ...(typeof input === "string" ? { path: input } : { bytes: input }), kind, pdf: pdfModule, mammoth: mammothModule, yauzl: yauzlModule }, resourceLimits: { maxOldGenerationSizeMb: 512, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 } });
  let settled = false;
  const settle = (reject: (error: Error) => void, resolve: (text: string) => void, error?: Error, text?: string) => {
    if (settled) return;
    settled = true;
    if (error) reject(error);
    else resolve(text ?? "");
  };
  // A late error from terminate() must not take down the parent process.
  worker.on("error", () => undefined);
  try {
    return await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => settle(reject, resolve, new Error("Die Dokumentenprüfung hat zu lange gedauert.")), 120_000);
      const fail = () => { clearTimeout(timer); settle(reject, resolve, new Error("Dokument konnte nicht sicher ausgelesen werden.")); };
      worker.on("message", (value: unknown) => {
        clearTimeout(timer);
        if (value && typeof value === "object" && "ok" in value && value.ok === true && "text" in value && typeof value.text === "string") settle(reject, resolve, undefined, value.text);
        else settle(reject, resolve, new Error("Dokument ungültig, verschlüsselt, zu groß oder ohne auslesbaren Text."));
      });
      worker.on("error", fail);
      worker.on("exit", code => { if (code !== 0) fail(); });
    });
  } finally { await worker.terminate().catch(() => undefined); }
}
