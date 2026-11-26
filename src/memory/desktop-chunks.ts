/** Bounded word chunks: lazy iteration avoids allocating an array for every word in a large document. */
export function* chunkDocument(text: string, wordsPerChunk = 900, overlap = 100): Generator<string> {
  if (!Number.isInteger(wordsPerChunk) || !Number.isInteger(overlap) || wordsPerChunk < 1 || overlap < 0 || overlap >= wordsPerChunk) throw new Error("Invalid chunk configuration");
  const words = /\S+/gu;
  let current: string[] = [];
  let emitted = false;
  for (const match of text.matchAll(words)) {
    // Bound pathological single tokens as well as regular prose.
    const word = match[0];
    for (let i = 0; i < word.length; i += 1000) {
      current.push(word.slice(i, i + 1000));
      if (current.length === wordsPerChunk) { yield current.join(" "); emitted = true; current = overlap ? current.slice(-overlap) : []; }
    }
  }
  if (current.length && (!emitted || current.length > overlap)) yield current.join(" ");
}
/** FTS terms come only from the user's question, never raw SQL/FTS operators. */
export function searchTerms(question: string): string {
  return [...new Set((question.toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).slice(0, 32))].map(word => `"${word.slice(0, 64)}"`).join(" OR ");
}
