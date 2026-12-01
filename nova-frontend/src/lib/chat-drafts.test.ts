import { describe, expect, it } from "vitest";
import { clearChatDraft, getChatDraft, moveChatDraft, NEW_CHAT_DRAFT, resetChatDraftStore, setChatDraft } from "./chat-drafts";

describe("chat drafts", () => {
  it("keeps each chat draft and moves the empty composer onto a new id", () => {
    resetChatDraftStore();
    setChatDraft("", "fix das");
    setChatDraft("alpha", "alpha text");
    expect(getChatDraft("")).toBe("fix das");
    expect(getChatDraft(NEW_CHAT_DRAFT)).toBe("fix das");
    moveChatDraft("", "created");
    expect(getChatDraft("")).toBe("");
    expect(getChatDraft("created")).toBe("fix das");
    expect(getChatDraft("alpha")).toBe("alpha text");
    clearChatDraft("created");
    expect(getChatDraft("created")).toBe("");
    expect(getChatDraft("alpha")).toBe("alpha text");
  });
});
