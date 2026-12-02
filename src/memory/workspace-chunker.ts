/** Line-oriented chunks of about 900 tokens, with a short overlap for the next chunk. */

export const CHUNK_TARGET_TOKENS = 900;
export const CHUNK_OVERLAP_TOKENS = 100;

export interface SourceChunk {
  index: number;
  content: string;
  startLine: number;
  endLine: number;
}

/** Same conservative estimate the project-context budget uses: 4 characters per token. */
export function estimateChunkTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

interface Piece {
  text: string;
  line: number;
  tokens: number;
  /** Separator written before this piece when it is not the first in a chunk. */
  join: "\n" | "";
}

/**
 * Splits source into chunks of at most `targetTokens`.
 * Consecutive chunks share about `overlapTokens` when the pieces are small enough to advance.
 */
export function chunkSource(text: string, targetTokens = CHUNK_TARGET_TOKENS, overlapTokens = CHUNK_OVERLAP_TOKENS): SourceChunk[] {
  if (!Number.isInteger(targetTokens) || !Number.isInteger(overlapTokens) || targetTokens < 2 || overlapTokens < 0 || overlapTokens >= targetTokens) {
    throw new Error("Invalid chunk configuration");
  }
  const normalized = text.replace(/\r\n/g, "\n");
  if (normalized.length === 0) return [];
  const pieces = splitPieces(normalized, targetTokens, overlapTokens);
  const chunks: SourceChunk[] = [];
  let start = 0;
  while (start < pieces.length) {
    let tokens = 0;
    let end = start;
    while (end < pieces.length) {
      const next = pieces[end];
      if (!next) break;
      if (end > start && tokens + next.tokens > targetTokens) break;
      tokens += next.tokens;
      end += 1;
    }
    const slice = pieces.slice(start, end);
    const content = joinPieces(slice);
    const first = slice[0];
    const last = slice[slice.length - 1];
    if (first && last && content.length > 0) {
      chunks.push({ index: chunks.length, content, startLine: first.line, endLine: last.line });
    }
    if (end >= pieces.length) break;
    let back = end;
    let overlap = 0;
    while (back > start && overlap < overlapTokens) {
      back -= 1;
      overlap += pieces[back]?.tokens ?? 0;
    }
    let nextStart = back < end ? back : end;
    if (nextStart <= start) nextStart = end;
    if (nextStart <= start || nextStart >= pieces.length) break;
    start = nextStart;
  }
  return chunks;
}

function splitPieces(text: string, targetTokens: number, overlapTokens: number): Piece[] {
  const lines = text.split("\n");
  const pieces: Piece[] = [];
  const width = targetTokens * 4;
  const step = Math.max(1, width - overlapTokens * 4);
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex] ?? "";
    const lineNo = lineIndex + 1;
    if (estimateChunkTokens(line) <= targetTokens) {
      pieces.push({ text: line, line: lineNo, tokens: Math.max(1, estimateChunkTokens(line)), join: "\n" });
      continue;
    }
    for (let offset = 0; offset < line.length; offset += step) {
      const slice = line.slice(offset, offset + width);
      pieces.push({
        text: slice,
        line: lineNo,
        tokens: Math.max(1, estimateChunkTokens(slice)),
        join: offset === 0 ? "\n" : "",
      });
      if (offset + width >= line.length) break;
    }
  }
  return pieces;
}

function joinPieces(pieces: readonly Piece[]): string {
  let out = "";
  for (let index = 0; index < pieces.length; index += 1) {
    const piece = pieces[index];
    if (!piece) continue;
    if (index > 0) out += piece.join;
    out += piece.text;
  }
  return out;
}
