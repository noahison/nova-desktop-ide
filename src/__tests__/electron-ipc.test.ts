import { describe, expect, it } from "vitest";
import { parseBackendMessage } from "../../electron/ipc-protocol.js";
import { handleVaultRequest, secureStorageAvailable, type SafeStorageLike } from "../../electron/vault-bridge.js";

function storage(overrides: Partial<SafeStorageLike> = {}): SafeStorageLike {
  return {
    isEncryptionAvailable: () => true,
    selectedStorageBackend: () => "gnome_libsecret",
    encryptString: (value) => Buffer.from(`enc:${value}`),
    decryptString: (value) => value.toString("utf8").replace(/^enc:/, ""),
    ...overrides,
  };
}

describe("backend IPC protocol", () => {
  it("accepts well-formed messages", () => {
    expect(parseBackendMessage({ type: "desktop-ready", port: 4321, sqliteVerified: true })).toEqual({ type: "desktop-ready", port: 4321, sqliteVerified: true, vaultVerified: false });
    expect(parseBackendMessage({ type: "desktop-monitor-status", status: { active: false } })).toEqual({ type: "desktop-monitor-status", active: false });
    expect(parseBackendMessage({ type: "desktop-notification", message: "Budget erreicht" })).toEqual({ type: "desktop-notification", message: "Budget erreicht" });
    expect(parseBackendMessage({ type: "vault-request", id: "a".repeat(32), operation: "available" })).toMatchObject({ type: "vault-request", id: "a".repeat(32) });
    expect(parseBackendMessage({ type: "runtime-request", id: "b".repeat(32), operation: "start", modelPath: "C:/models/a.gguf", contextTokens: 8192 })).toMatchObject({ type: "runtime-request", operation: "start", contextTokens: 8192 });
    expect(parseBackendMessage({ type: "runtime-request", id: "b".repeat(32), operation: "start", modelPath: "C:/models/a.gguf", gpuLayers: 33 })).toMatchObject({ operation: "start", gpuLayers: 33 });
    expect(parseBackendMessage({ type: "runtime-request", id: "b".repeat(32), operation: "start", modelPath: "C:/models/a.gguf", gpuLayers: 999, vramBytes: 8 * 1024 * 1024 * 1024 })).toMatchObject({ gpuLayers: 999, vramBytes: 8 * 1024 * 1024 * 1024 });
    expect(parseBackendMessage({ type: "runtime-request", id: "b".repeat(32), operation: "status" })).toMatchObject({ type: "runtime-request", operation: "status" });
    expect(parseBackendMessage({ type: "runtime-request", id: "d".repeat(32), operation: "inspect" })).toMatchObject({ type: "runtime-request", operation: "inspect" });
    expect(parseBackendMessage({ type: "browser-request", id: "c".repeat(32), operation: "navigate", url: "https://example.com" })).toMatchObject({ type: "browser-request", operation: "navigate" });
    expect(parseBackendMessage({ type: "browser-request", id: "c".repeat(32), operation: "type", uid: "n1", text: "secret-value" })?.type).toBe("browser-request");
  });

  it("rejects malformed or unknown messages", () => {
    for (const message of [null, [], "desktop-ready", { type: "desktop-ready", port: 0 }, { type: "desktop-ready", port: 70000 }, { type: "desktop-ready", port: 1.5 },
      { type: "desktop-monitor-status", status: { active: "yes" } }, { type: "desktop-notification", message: "x".repeat(201) },
      { type: "vault-request", id: "../../x" }, { type: "shell-exec", command: "rm" },
      { type: "runtime-request", id: "b".repeat(32), operation: "start", modelPath: "C:/models/a.gguf", gpuLayers: -1 },
      { type: "runtime-request", id: "b".repeat(32), operation: "start", modelPath: "C:/models/a.gguf", gpuLayers: 1.5 },
      { type: "runtime-request", id: "b".repeat(32), operation: "start", modelPath: "C:/models/a.gguf", gpuLayers: 1000 },
      { type: "runtime-request", id: "b".repeat(32), operation: "start", modelPath: "C:/models/a.gguf", vramBytes: 0 },
      { type: "runtime-request", id: "b".repeat(32), operation: "start", modelPath: "C:/models/a.gguf", vramBytes: 1.5 }]) {
      expect(parseBackendMessage(message)).toBeNull();
    }
  });
});

describe("vault bridge", () => {
  it("round-trips secrets through the OS storage", () => {
    const encrypted = handleVaultRequest("encrypt", "sk-test", storage(), "win32");
    expect(encrypted.ok).toBe(true);
    expect(handleVaultRequest("decrypt", encrypted.result, storage(), "win32")).toEqual({ ok: true, result: "sk-test" });
  });

  it("refuses plaintext fallbacks and oversized or malformed input", () => {
    expect(secureStorageAvailable(storage({ selectedStorageBackend: () => "basic_text" }), "linux")).toBe(false);
    expect(secureStorageAvailable(storage({ selectedStorageBackend: () => "basic_text" }), "win32")).toBe(true);
    expect(handleVaultRequest("available", undefined, storage({ isEncryptionAvailable: () => false }), "win32")).toEqual({ ok: true, result: false });
    expect(handleVaultRequest("encrypt", "x", storage({ isEncryptionAvailable: () => false }), "win32")).toEqual({ ok: false, result: null });
    expect(handleVaultRequest("encrypt", "x".repeat(513), storage(), "win32").ok).toBe(false);
    expect(handleVaultRequest("decrypt", "not base64!", storage(), "win32").ok).toBe(false);
    expect(handleVaultRequest("delete", "x", storage(), "win32").ok).toBe(false);
  });

  it("never throws when the keychain fails", () => {
    const failing = storage({ decryptString: () => { throw new Error("keychain locked"); } });
    expect(handleVaultRequest("decrypt", Buffer.from("x").toString("base64"), failing, "darwin")).toEqual({ ok: false, result: null });
  });
});
