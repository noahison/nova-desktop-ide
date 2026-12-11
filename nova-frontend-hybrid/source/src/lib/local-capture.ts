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

export function createMicrophoneCapture(onAudio?: () => void): PcmCapture {
  let stream: MediaStream | null = null;
  let context: AudioContext | null = null;
  let processor: ScriptProcessorNode | null = null;
  const chunks: Float32Array[] = [];
  return {
    async start() {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      context = new AudioContext();
      await context.resume().catch(() => undefined);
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
    },
    async stop() {
      const rate = context?.sampleRate ?? 16000;
      processor?.disconnect();
      stream?.getTracks().forEach((track) => track.stop());
      await context?.close().catch(() => undefined);
      processor = null;
      stream = null;
      context = null;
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
