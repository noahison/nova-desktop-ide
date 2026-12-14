import { deadline } from "@/lib/speech-dictation";

export function downsampleTo16k(input: Float32Array, inputRate: number): Float32Array {
  if (inputRate === 16000) return input;
  const ratio = inputRate / 16000;
  const length = Math.max(0, Math.floor(input.length / ratio));
  const out = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    const start = Math.floor(index * ratio);
    const end = Math.min(input.length, Math.floor((index + 1) * ratio));
    let sum = 0;
    for (let cursor = start; cursor < end; cursor += 1) sum += input[cursor] ?? 0;
    out[index] = sum / Math.max(1, end - start);
  }
  return out;
}

export function floatToPcm16(samples: Float32Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2);
  const view = new DataView(out.buffer);
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index] ?? 0));
    view.setInt16(index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export type PcmCapture = {
  start: () => Promise<void>;
  stop: () => Promise<{ audioBase64: string; sampleRate: number }>;
};

const MAX_PCM_BYTES = 960_000;
/** A device that never answers (busy or exclusive) must not freeze the whole dictation session. */
export const MIC_OPEN_TIMEOUT_MS = 6_000;
export const AUDIO_CLOSE_TIMEOUT_MS = 1_500;

export class CaptureStallError extends Error {
  readonly stage: "microphone" | "audio-context";
  constructor(stage: "microphone" | "audio-context") {
    super(`Audio capture stalled while waiting for ${stage}.`);
    this.stage = stage;
    this.name = "CaptureStallError";
  }
}

export function createMicrophoneCapture(onAudio?: () => void, timeouts: { open?: number; close?: number } = {}): PcmCapture {
  const openMs = timeouts.open ?? MIC_OPEN_TIMEOUT_MS;
  const closeMs = timeouts.close ?? AUDIO_CLOSE_TIMEOUT_MS;
  let stream: MediaStream | null = null;
  let context: AudioContext | null = null;
  let processor: ScriptProcessorNode | null = null;
  const chunks: Float32Array[] = [];

  function release(): Promise<void> {
    const closing = context;
    processor?.disconnect();
    stream?.getTracks().forEach((track) => track.stop());
    processor = null;
    stream = null;
    context = null;
    if (!closing) return Promise.resolve();
    return deadline(closing.close(), closeMs, () => new CaptureStallError("audio-context")).catch(() => undefined);
  }

  return {
    async start() {
      const opening = navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      try {
        stream = await deadline(opening, openMs, () => new CaptureStallError("microphone"));
      } catch (error) {
        // A late answer from the device must still release the microphone.
        void opening.then((late) => late.getTracks().forEach((track) => track.stop())).catch(() => undefined);
        throw error;
      }
      try {
        context = new AudioContext();
        await deadline(context.resume(), closeMs, () => new CaptureStallError("audio-context")).catch(() => undefined);
        const source = context.createMediaStreamSource(stream);
        processor = context.createScriptProcessor(4096, 1, 1);
        const mute = context.createGain();
        mute.gain.value = 0;
        processor.onaudioprocess = (event) => {
          const data = event.inputBuffer.getChannelData(0);
          chunks.push(new Float32Array(data));
          onAudio?.();
        };
        source.connect(processor);
        processor.connect(mute);
        mute.connect(context.destination);
      } catch (error) {
        await release();
        throw error;
      }
    },
    async stop() {
      const rate = context?.sampleRate ?? 16000;
      await release();
      const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      const merged = new Float32Array(length);
      let offset = 0;
      for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; }
      const pcm = floatToPcm16(downsampleTo16k(merged, rate)).subarray(0, MAX_PCM_BYTES);
      const even = pcm.length - (pcm.length % 2);
      return { audioBase64: bytesToBase64(pcm.subarray(0, even)), sampleRate: 16000 };
    },
  };
}