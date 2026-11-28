/** The subset of Electron's `safeStorage` the vault bridge needs. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  /** Linux only: `basic_text` means secrets would be stored unencrypted. */
  selectedStorageBackend(): string | undefined;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

export const MAX_PLAINTEXT_LENGTH = 512;
export const MAX_CIPHERTEXT_LENGTH = 16_384;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export function secureStorageAvailable(storage: SafeStorageLike, platform: NodeJS.Platform): boolean {
  return storage.isEncryptionAvailable() && (platform !== "linux" || storage.selectedStorageBackend() !== "basic_text");
}

/**
 * Executes one vault operation for the backend. Never throws: any failure,
 * including an unavailable OS keychain, becomes `{ ok: false }` without detail.
 */
export function handleVaultRequest(operation: unknown, value: unknown, storage: SafeStorageLike, platform: NodeJS.Platform): { ok: boolean; result: unknown } {
  try {
    const available = secureStorageAvailable(storage, platform);
    if (operation === "available") return { ok: true, result: available };
    if (!available) return { ok: false, result: null };
    if (operation === "encrypt" && typeof value === "string" && value.length <= MAX_PLAINTEXT_LENGTH) {
      return { ok: true, result: storage.encryptString(value).toString("base64") };
    }
    if (operation === "decrypt" && typeof value === "string" && value.length <= MAX_CIPHERTEXT_LENGTH && BASE64.test(value)) {
      return { ok: true, result: storage.decryptString(Buffer.from(value, "base64")) };
    }
    return { ok: false, result: null };
  } catch {
    return { ok: false, result: null };
  }
}
