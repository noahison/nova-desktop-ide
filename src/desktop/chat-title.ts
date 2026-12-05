export const CHAT_TITLE_SYSTEM_PROMPT = [
  "Benenne diesen Chat anhand der ersten Nutzernachricht.",
  "Antworte mit genau einem kompakten Titel aus 3 bis 4 Wörtern in der Sprache der Nutzernachricht.",
  "Keine Anführungszeichen, kein Punkt, keine Erklärung und keine weiteren Zeilen.",
  "Kopiere niemals den gesamten Nutzernachrichtentext 1:1.",
].join("\n");

const QUOTE = new Set(["\"", "'", "`", "“", "”", "„", "«", "»"]);

function stripWrappingQuotes(value: string): string {
  let current = value.trim();
  while (current.length >= 2 && QUOTE.has(current.charAt(0)) && QUOTE.has(current.charAt(current.length - 1))) {
    current = current.slice(1, -1).trim();
  }
  return current;
}

function wordsOf(value: string): string[] {
  return stripWrappingQuotes(value.replace(/[\u0000-\u001f]/g, " ")).split(/\s+/).filter(Boolean);
}

/** Model output becomes a single title of at most four words, or an empty string. */
export function normalizeChatTitle(raw: string): string {
  const line = raw.split(/\r?\n/).map((item) => item.trim()).find(Boolean) ?? "";
  const words = wordsOf(line.replace(/[.。]+$/g, ""));
  if (!words.length) return "";
  return words.slice(0, 4).join(" ").slice(0, 100).trim();
}

/** First three or four words of the user message when the model title is unavailable. */
export function fallbackChatTitle(text: string): string {
  const words = wordsOf(text);
  if (!words.length) return "";
  const count = words.length >= 4 ? 4 : words.length;
  return words.slice(0, count).join(" ").slice(0, 100).trim();
}

export interface ChatTitleHost {
  readonly busy: boolean;
  run<T>(task: () => Promise<T>): Promise<T>;
  complete(userText: string): Promise<string>;
  acceptsTitle(chatId: string): boolean;
  applyTitle(chatId: string, title: string): boolean;
}

export type ChatTitleSource = "model" | "fallback" | "skipped";

/**
 * Names a chat after the answer is already stored. A busy or failed model
 * falls back immediately so the next user message is not queued behind the title.
 */
export async function assignChatTitle(host: ChatTitleHost, chatId: string, userText: string): Promise<ChatTitleSource> {
  if (!host.acceptsTitle(chatId)) return "skipped";
  let generated = "";
  if (!host.busy) {
    try {
      generated = await host.run(async () => {
        if (!host.acceptsTitle(chatId)) return "";
        return normalizeChatTitle(await host.complete(userText));
      });
    } catch {
      generated = "";
    }
  }
  if (!host.acceptsTitle(chatId)) return "skipped";
  const title = generated || fallbackChatTitle(userText);
  if (!title || !host.applyTitle(chatId, title)) return "skipped";
  return generated ? "model" : "fallback";
}
