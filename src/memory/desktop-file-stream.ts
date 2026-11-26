import { openSync, readSync, closeSync } from "node:fs";
import { TextDecoder } from "node:util";

/** Decode UTF-8 incrementally and index bounded, overlapping word chunks. */
export function* streamTextChunks(path: string): Generator<string> {
  const fd = openSync(path, "r");
  const buffer = Buffer.allocUnsafe(64 * 1024);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let tail = "", words: string[] = [], emitted = false;
  try {
    for (;;) {
      const n = readSync(fd, buffer, 0, buffer.length, null);
      const text = tail + decoder.decode(n ? buffer.subarray(0, n) : undefined, { stream: n > 0 });
      if (text.includes("\0")) throw new Error("Bitte eine UTF-8-Textdatei auswählen.");
      const parts = text.split(/\s+/u);
      tail = n ? parts.pop() ?? "" : "";
      // A huge token cannot be allowed to make the carry-over grow unbounded.
      if (tail.length > 65536) { parts.push(tail.slice(0, -1000)); tail = tail.slice(-1000); }
      for (const part of parts) for (let i = 0; i < part.length; i += 1000) {
        words.push(part.slice(i, i + 1000));
        if (words.length === 900) { yield words.join(" "); emitted = true; words = words.slice(-100); }
      }
      if (!n) break;
    }
    if (words.length && (!emitted || words.length > 100)) yield words.join(" ");
  } catch (error) {
    if (error instanceof TypeError) throw new Error("Bitte eine UTF-8-Textdatei auswählen.");
    throw error;
  } finally { closeSync(fd); }
}
