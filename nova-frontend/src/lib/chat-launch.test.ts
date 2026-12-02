import { describe, expect, it } from "vitest";
import { claimChatLaunch, completeChatLaunch, peekChatLaunch, queueChatLaunch, releaseChatLaunch, resetChatLaunch } from "./chat-launch";

const launch = { chatId: "chat-1", text: "Prüfe den Login", name: "Neuer Chat" };

describe("chat launch", () => {
  it("hands a new chat to the composer once", () => {
    resetChatLaunch();
    queueChatLaunch(launch);
    expect(peekChatLaunch()).toEqual(launch);
    expect(claimChatLaunch()).toEqual(launch);
    expect(claimChatLaunch()).toBeNull();
    releaseChatLaunch(launch.chatId);
    expect(claimChatLaunch()?.text).toBe("Prüfe den Login");
    completeChatLaunch(launch.chatId);
    expect(peekChatLaunch()).toBeNull();
    expect(claimChatLaunch()).toBeNull();
  });
});