/**
 * Social Signing Module
 *
 * Canonical signing for runtime messages. Uses an EVM account when one is
 * configured. Local inference does not require a wallet.
 */

import {
  type PrivateKeyAccount,
  keccak256,
  toBytes,
} from "viem";
import type { SignedMessagePayload } from "../types.js";

export const MESSAGE_LIMITS = {
  maxContentLength: 64_000, // 64KB
  maxTotalSize: 128_000, // 128KB
  replayWindowMs: 300_000, // 5 minutes
  maxOutboundPerHour: 100,
} as const;

/**
 * Sign a send message payload.
 *
 * Canonical format: NOVA:send:{to_lowercase}:{keccak256(toBytes(content))}:{signed_at_iso}
 */
export async function signSendPayload(
  signer: PrivateKeyAccount,
  to: string,
  content: string,
  replyTo?: string,
): Promise<SignedMessagePayload> {
  if (content.length > MESSAGE_LIMITS.maxContentLength) {
    throw new Error(
      `Message content too long: ${content.length} bytes (max ${MESSAGE_LIMITS.maxContentLength})`,
    );
  }

  const signedAt = new Date().toISOString();
  const contentHash = keccak256(toBytes(content));
  const normalizedTo = to.toLowerCase();
  const canonical = `NOVA:send:${normalizedTo}:${contentHash}:${signedAt}`;
  const signature = await signer.signMessage({ message: canonical });

  return {
    from: signer.address.toLowerCase(),
    to: normalizedTo,
    content,
    signed_at: signedAt,
    signature,
    reply_to: replyTo,
  };
}

/**
 * Sign a poll payload.
 *
 * Canonical format: NOVA:poll:{address_lowercase}:{timestamp_iso}
 */
export async function signPollPayload(
  signer: PrivateKeyAccount,
): Promise<{ address: string; signature: string; timestamp: string }> {
  const timestamp = new Date().toISOString();
  const address = signer.address.toLowerCase();
  const canonical = `NOVA:poll:${address}:${timestamp}`;
  const signature = await signer.signMessage({ message: canonical });

  return {
    address,
    signature,
    timestamp,
  };
}
