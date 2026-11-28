import { describe, expect, it } from "vitest";
import { bytesToBase64, downsampleTo16k, floatToPcm16 } from "./local-capture";

describe("local dictation audio", () => {
  it("downsamples microphone audio to 16 kHz and encodes signed 16-bit samples", () => {
    const input = new Float32Array([0, 1, -1, 0.5]);
    expect(Array.from(downsampleTo16k(input, 16000))).toEqual([0, 1, -1, 0.5]);
    const down = downsampleTo16k(input, 32000);
    expect(down).toHaveLength(2);
    expect(down[0]).toBeCloseTo(0.5);
    expect(down[1]).toBeCloseTo(-0.25);
    const pcm = floatToPcm16(new Float32Array([0, 1, -1]));
    const view = new DataView(pcm.buffer);
    expect(view.getInt16(0, true)).toBe(0);
    expect(view.getInt16(2, true)).toBe(0x7fff);
    expect(view.getInt16(4, true)).toBe(-0x8000);
    expect(bytesToBase64(pcm)).toBe(btoa(String.fromCharCode(...pcm)));
  });
});
