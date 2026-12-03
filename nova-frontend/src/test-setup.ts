import { afterEach } from "vitest";
import { resetChatLaunch } from "./lib/chat-launch";

class TestResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
globalThis.ResizeObserver = TestResizeObserver as typeof ResizeObserver;
import { resetChatDraftStore } from "./lib/chat-drafts";
import i18n from "./lib/i18n";
import { queryClient } from "./lib/queryClient";

afterEach(async () => {
  resetChatDraftStore();
  resetChatLaunch();
  queryClient.clear();
  if (!i18n.resolvedLanguage?.startsWith("de")) await i18n.changeLanguage("de");
  try { window.localStorage.removeItem("nova.locale"); } catch { /* some tests replace localStorage */ }
});
