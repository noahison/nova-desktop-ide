/** One-shot handoff from the overview composer into a chat that was just created. */
export type ChatLaunch = {
  chatId: string;
  text: string;
  name: string;
  /** False opens the text as a draft. Omitted or true sends it in that new chat. */
  send?: boolean;
};

let pending: ChatLaunch | null = null;
let claimedId = "";

export function queueChatLaunch(launch: ChatLaunch): void {
  pending = launch;
  claimedId = "";
}

export function peekChatLaunch(): ChatLaunch | null {
  return pending;
}

/** Returns the pending launch once. A second claim is ignored until it is released. */
export function claimChatLaunch(): ChatLaunch | null {
  if (!pending || claimedId === pending.chatId) return null;
  claimedId = pending.chatId;
  return pending;
}

export function completeChatLaunch(chatId: string): void {
  if (pending?.chatId === chatId) pending = null;
  if (claimedId === chatId) claimedId = "";
}

/** Lets a cancelled effect claim the same launch again. A completed launch stays done. */
export function releaseChatLaunch(chatId: string): void {
  if (claimedId === chatId && pending?.chatId === chatId) claimedId = "";
}

export function resetChatLaunch(): void {
  pending = null;
  claimedId = "";
}
