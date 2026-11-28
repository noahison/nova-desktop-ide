import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const pdfModule = require.resolve("pdfjs-dist/legacy/build/pdf.mjs");
const mammothModule = require.resolve("mammoth");
const yauzlModule = require.resolve("yauzl");

const POOL_SIZE = 2;
const JOB_TIMEOUT_MS = 120_000;
/** pdfjs keeps parsed pages in memory, so a process is recycled after a few documents. */
const JOBS_PER_PROCESS = 4;

/**
 * Parsing runs in a child process, not a worker thread. A native crash or an
 * out-of-memory kill then takes down only that child; the desktop backend and
 * the test runner keep running and the pool replaces the process.
 */
const workerSource = String.raw`
const { pathToFileURL } = require('node:url');
function readJob(workerData) {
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
  return (async () => {
    let text = '';
    if (workerData.kind === 'pdf') {
      const pdfjs = await import(pathToFileURL(workerData.pdf).href);
      const task = pdfjs.getDocument({ ...(bytes ? { data: new Uint8Array(bytes) } : { url: workerData.path, disableStream: true, disableAutoFetch: true, rangeChunkSize: 65536 }), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, useWorkerFetch: false, stopAtErrors: true });
      const doc = await task.promise;
      try {
        if (doc.numPages > 5000) throw Error('too many pages');
        for (let n = 1; n <= doc.numPages; n++) {
          const page = await doc.getPage(n); const content = await page.getTextContent();
          text += content.items.map(x => typeof x.str === 'string' ? x.str : '').join(' ') + '\n';
          if (text.length > 24_000_000) throw Error('too much text');
          page.cleanup();
        }
      } finally { await doc.destroy(); }
    } else {
      const names = await checkDocx();
      const mammoth = require(workerData.mammoth);
      const result = await mammoth.extractRawText(bytes ? { buffer: bytes } : { file: lazyDocx(names) });
      text = result.value;
    }
    if (!text.trim()) throw Error('empty');
    if (text.length > 24_000_000) throw Error('too much text');
    return text;
  })();
}
process.on('message', (workerData) => {
  if (workerData && workerData.kind === 'crash' && process.env.NOVA_DOCUMENT_POOL_TEST === '1') process.exit(1);
  readJob(workerData).then(
    (text) => process.send({ id: workerData.id, ok: true, text }),
    () => process.send({ id: workerData && workerData.id, ok: false }),
  ).catch(() => process.exit(1));
});
`;

type JobPayload = {
  id: string;
  kind: "pdf" | "docx" | "crash";
  path?: string;
  bytes?: Buffer;
  pdf: string;
  mammoth: string;
  yauzl: string;
};

type Slot = { child: ChildProcess; jobs: number; dead: boolean };

const INVALID = "Dokument ungültig, verschlüsselt, zu groß oder ohne auslesbaren Text.";
const FAILED = "Dokument konnte nicht sicher ausgelesen werden.";
const TIMEOUT = "Die Dokumentenprüfung hat zu lange gedauert.";

let scriptPath = "";

function workerScript(): string {
  if (scriptPath && fs.existsSync(scriptPath)) return scriptPath;
  scriptPath = path.join(os.tmpdir(), `nova-document-worker-${process.pid}.cjs`);
  fs.writeFileSync(scriptPath, workerSource);
  return scriptPath;
}

function startChild(): ChildProcess {
  const child = spawn(process.execPath, [workerScript()], {
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    windowsHide: true,
  });
  // An idle parser must not keep the backend or the test runner alive.
  child.unref();
  child.on("error", () => undefined);
  return child;
}

class DocumentProcessPool {
  private readonly idle: Slot[] = [];
  private readonly waiting: Array<(slot: Slot) => void> = [];
  private live = 0;

  private spawn(): Slot {
    const slot: Slot = { child: startChild(), jobs: 0, dead: false };
    this.live += 1;
    slot.child.once("exit", () => {
      slot.dead = true;
      this.live -= 1;
      const index = this.idle.indexOf(slot);
      if (index >= 0) this.idle.splice(index, 1);
      this.drain();
    });
    return slot;
  }

  private acquire(): Promise<Slot> {
    const free = this.idle.pop();
    if (free && !free.dead && free.child.connected) return Promise.resolve(free);
    if (this.live < POOL_SIZE) return Promise.resolve(this.spawn());
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  private release(slot: Slot): void {
    if (slot.dead || slot.jobs >= JOBS_PER_PROCESS) {
      if (!slot.dead) slot.child.kill();
      this.drain();
      return;
    }
    const next = this.waiting.shift();
    if (next) next(slot);
    else this.idle.push(slot);
  }

  /** Hands a free or replacement process to whoever is waiting. */
  private drain(): void {
    while (this.waiting.length > 0 && (this.idle.length > 0 || this.live < POOL_SIZE)) {
      const next = this.waiting.shift();
      const free = this.idle.pop();
      if (!next) return;
      if (free && !free.dead && free.child.connected) next(free);
      else next(this.spawn());
    }
  }

  run(payload: JobPayload): Promise<string> {
    return this.acquire().then((slot) => new Promise<string>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error, text?: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        slot.child.off("message", onMessage);
        slot.child.off("exit", onExit);
        slot.jobs += 1;
        if (error) {
          slot.dead = true;
          if (slot.child.connected) slot.child.kill();
          reject(error);
          this.drain();
        } else {
          resolve(text ?? "");
          this.release(slot);
        }
      };
      const timer = setTimeout(() => finish(new Error(TIMEOUT)), JOB_TIMEOUT_MS);
      const onMessage = (value: unknown) => {
        if (!value || typeof value !== "object" || !("id" in value) || value.id !== payload.id) return;
        if ("ok" in value && value.ok === true && "text" in value && typeof value.text === "string") finish(undefined, value.text);
        else finish(new Error(INVALID));
      };
      const onExit = () => finish(new Error(FAILED));
      slot.child.on("message", onMessage);
      slot.child.on("exit", onExit);
      try { slot.child.send(payload); }
      catch { finish(new Error(FAILED)); }
    }));
  }

  /** Test hook: a child that exits must reject the job and leave this process alive. */
  crashOne(): Promise<void> {
    return this.run({ id: randomUUID(), kind: "crash", pdf: pdfModule, mammoth: mammothModule, yauzl: yauzlModule }).then(() => undefined, () => undefined);
  }
}

const pool = new DocumentProcessPool();

export async function extractDocument(input: Buffer | string, kind: "pdf" | "docx"): Promise<string> {
  return pool.run({
    id: randomUUID(),
    kind,
    ...(typeof input === "string" ? { path: input } : { bytes: input }),
    pdf: pdfModule,
    mammoth: mammothModule,
    yauzl: yauzlModule,
  });
}

export function crashDocumentWorkerForTest(): Promise<void> {
  if (process.env.NOVA_DOCUMENT_POOL_TEST !== "1") throw new Error("Document worker crash test is disabled.");
  return pool.crashOne();
}
