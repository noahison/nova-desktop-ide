import { useCallback, useSyncExternalStore } from "react";

/** Draft bucket used before a chat row exists. */
export const NEW_CHAT_DRAFT = "new-chat";

const drafts = new Map<string, string>();
const listeners = new Set<() => void>();
let lastActiveChatId = "";

function keyFor(chatId: string): string {
  return chatId || NEW_CHAT_DRAFT;
}

function emit(): void {
  for (const listener of listeners) listener();
}

export function getChatDraft(chatId: string): string {
  return drafts.get(keyFor(chatId)) ?? "";
}

export function setChatDraft(chatId: string, value: string): void {
  const key = keyFor(chatId);
  const current = drafts.get(key) ?? "";
  if (current === value) return;
  if (value) drafts.set(key, value);
  else drafts.delete(key);
  emit();
}

export function clearChatDraft(chatId: string): void {
  setChatDraft(chatId, "");
}

/** Keeps typed text when an empty composer becomes a real chat. */
export function moveChatDraft(fromId: string, toId: string): void {
  const from = keyFor(fromId);
  const to = keyFor(toId);
  if (from === to) return;
  const value = drafts.get(from) ?? "";
  if (!value) return;
  drafts.delete(from);
  drafts.set(to, value);
  emit();
}

export function getLastActiveChatId(): string {
  return lastActiveChatId;
}

export function rememberActiveChat(chatId: string): void {
  lastActiveChatId = chatId;
}

export function subscribeChatDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function resetChatDraftStore(): void {
  drafts.clear();
  lastActiveChatId = "";
  emit();
}

export function useChatDraft(chatId: string): readonly [string, (value: string) => void] {
  const value = useSyncExternalStore(subscribeChatDrafts, () => getChatDraft(chatId), () => getChatDraft(chatId));
  const setValue = useCallback((next: string) => { setChatDraft(chatId, next); }, [chatId]);
  return [value, setValue];
}
