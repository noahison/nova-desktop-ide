import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RuntimeProvider, RuntimeSetup, LocalWelcome } from "@/components/nova/RuntimeControls";
import LocalStatus from "@/pages/LocalStatus";

const GB = 1024 ** 3;

function reply(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

function snapshot(overrides: Record<string, unknown> = {}) {
  return {
    mode: "byok",
    switchable: true,
    ollamaDetected: false,
    selectionReason: "selected",
    hardware: { ramBytes: 16 * GB, vramBytes: 8 * GB, cpuCores: 8, avx2: true, cpuModel: "Test CPU", gpuName: "Test GPU", freeDiskBytes: 40 * GB },
    setup: { choice: "pending", prompt: true },
    model: {
      id: "qwen2.5-7b-instruct",
      label: "Qwen2.5 7B Instruct Q4_K_M",
      bytes: 1000,
      received: 0,
      supportsTools: true,
      phase: "missing",
      error: null,
      speed: { megabytesPerSecond: 0, megabitsPerSecond: 0 },
    },
    runtime: { phase: "stopped" },
    engine: { missing: false, message: null },
    ...overrides,
  };
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("local setup dialog and download", () => {
  it("shows the detected hardware and does not install when the choice is later or no", async () => {
    let current = snapshot();
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/inference/setup-choice") && init?.method === "POST") {
        const choice = JSON.parse(String(init.body)).choice as string;
        calls.push(choice);
        current = snapshot({ mode: "byok", setup: { choice: choice === "later" ? "later" : "declined", prompt: false } });
        return reply(current);
      }
      if (url.endsWith("/inference")) return reply(current);
      return reply([]);
    }));
    render(<RuntimeProvider><LocalWelcome /><RuntimeSetup /></RuntimeProvider>);
    expect(await screen.findByTestId("local-setup-dialog")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Lokale KI einrichten?" })).toBeTruthy();
    expect(screen.getByTestId("local-setup-cpu").textContent).toContain("Test CPU");
    expect(screen.getByTestId("local-setup-cpu").textContent).toContain("8");
    expect(screen.getByTestId("local-setup-cpu").textContent).toContain("ja");
    expect(screen.getByTestId("local-setup-ram").textContent).toContain("16.0 GB");
    expect(screen.getByTestId("local-setup-gpu").textContent).toContain("Test GPU");
    expect(screen.getByTestId("local-setup-gpu").textContent).toContain("8.0 GB");
    expect(screen.getByTestId("local-setup-accel").textContent).toContain("CPU");
    expect(screen.getByTestId("local-setup-model").textContent).toContain("Qwen2.5 7B Instruct Q4_K_M");
    fireEvent.click(screen.getByTestId("local-setup-later"));
    await waitFor(() => expect(screen.queryByTestId("local-setup-dialog")).toBeNull());
    expect(calls).toEqual(["later"]);
    expect(screen.queryByTestId("download-live")).toBeNull();
  });

  it("shows hardware, the exact model and the speed in Mbps while a download is running", async () => {
    const downloading = snapshot({
      mode: "local",
      setup: { choice: "accepted", prompt: false },
      model: {
        id: "qwen2.5-3b-instruct",
        label: "Qwen2.5 3B Instruct Q4_K_M",
        bytes: 2000,
        received: 500,
        supportsTools: true,
        phase: "downloading",
        error: null,
        speed: { megabytesPerSecond: 1, megabitsPerSecond: 8 },
      },
    });
    vi.stubGlobal("fetch", vi.fn(async () => reply(downloading)));
    render(<RuntimeProvider><LocalWelcome /><RuntimeSetup /></RuntimeProvider>);
    expect(await screen.findByTestId("download-live")).toBeTruthy();
    expect(screen.queryByTestId("local-setup-dialog")).toBeNull();
    expect(screen.getByTestId("download-model").textContent).toBe("Qwen2.5 3B Instruct Q4_K_M");
    expect(screen.getByTestId("download-speed").textContent).toBe("8.0 Mbps · 1.0 MB/s");
    expect(screen.getByTestId("download-hardware").textContent).toContain("Test CPU");
    expect(screen.getByTestId("download-hardware").textContent).toContain("16.0 GB");
    expect(screen.getByTestId("download-integrity").textContent).toContain("SHA-256");
    expect(screen.getByTestId("runtime-progress").getAttribute("aria-valuenow")).toBe("25");
  });

  it("shows the missing-engine sentence and does not offer a cloud download", async () => {
    const blocked = snapshot({
      mode: "local",
      setup: { choice: "accepted", prompt: false },
      runtime: { phase: "missing_binary" },
      engine: { missing: true, message: "Die lokale Inferenz-Engine fehlt in dieser Installation. Es wurde kein Cloud-Anbieter kontaktiert." },
      model: {
        id: "qwen2.5-3b-instruct",
        label: "Qwen2.5 3B Instruct Q4_K_M",
        bytes: 2000,
        received: 0,
        supportsTools: true,
        phase: "failed",
        error: "Die lokale Inferenz-Engine fehlt in dieser Installation. Es wurde kein Cloud-Anbieter kontaktiert.",
        speed: { megabytesPerSecond: 0, megabitsPerSecond: 0 },
      },
    });
    vi.stubGlobal("fetch", vi.fn(async () => reply(blocked)));
    render(<RuntimeProvider><RuntimeSetup /></RuntimeProvider>);
    expect(await screen.findByText("Die lokale Inferenz-Engine fehlt in dieser Installation. Es wurde kein Cloud-Anbieter kontaktiert.")).toBeTruthy();
    expect(screen.queryByTestId("download-live")).toBeNull();
    expect(screen.queryByText("Modell laden")).toBeNull();
  });
});

describe("local agent status", () => {
  it("renders live cpu, memory, token and context meters", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (!String(input).endsWith("/inference/monitor")) return reply([]);
      return reply({
        process: { cpuPercent: 25, rssBytes: 512 * 1024 * 1024, vramBytes: 256 * 1024 * 1024, ramPercent: 50, vramPercent: 25 },
        session: { totalTokens: 40, tokensPerSecond: 12.5, contextPercent: 25, contextTokens: 8192 },
        model: { label: "Qwen2.5 3B Instruct Q4_K_M", contextTokens: 8192 },
        hardware: { ramBytes: 16 * GB, vramBytes: 8 * GB },
      });
    }));
    render(<LocalStatus />);
    expect((await screen.findByTestId("monitor-cpu")).textContent).toContain("25%");
    expect(screen.getByRole("heading", { name: "Local Agent Status" })).toBeTruthy();
    expect(screen.getByTestId("monitor-ram").textContent).toContain("50%");
    expect(screen.getByTestId("monitor-vram").textContent).toContain("25%");
    expect(screen.getByTestId("monitor-tokens").textContent).toContain("12.5");
    expect(screen.getByTestId("monitor-total").textContent).toContain("40");
    expect(screen.getByTestId("monitor-context").textContent).toContain("25%");
    expect(screen.getByTestId("monitor-gpu").textContent).toContain("CPU");
  });

  it("shows CUDA in the monitor when the runtime reports GPU layers", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({
      process: { cpuPercent: 10, rssBytes: 1024, vramBytes: 1024, ramPercent: 10, vramPercent: 10 },
      session: { totalTokens: 1, tokensPerSecond: 1, contextPercent: 1, contextTokens: 8192 },
      model: { label: "Qwen", contextTokens: 8192 },
      hardware: { ramBytes: 16 * GB, vramBytes: 8 * GB, gpuName: "NVIDIA GeForce RTX 4070", gpuBackend: "cuda", cuda: true, metal: false },
      gpu: { backend: "cuda", preference: "auto", layers: 33, capacity: 33 },
    })));
    render(<LocalStatus />);
    expect((await screen.findByTestId("monitor-gpu")).textContent).toContain("NVIDIA CUDA");
    expect(screen.getByTestId("monitor-gpu").textContent).toContain("Automatisch");
    expect(screen.getByTestId("monitor-gpu").textContent).toContain("NVIDIA GeForce RTX 4070");
  });
});

describe("GPU acceleration choice", () => {
  it("shows CUDA in the welcome dialog and can switch the engine to the CPU", async () => {
    let current = snapshot({
      hardware: { ramBytes: 16 * GB, vramBytes: 8 * GB, cpuCores: 8, avx2: true, cpuModel: "Test CPU", gpuName: "NVIDIA GeForce RTX 4070", freeDiskBytes: 40 * GB, cuda: true, metal: false, gpuBackend: "cuda" },
      gpu: { backend: "cuda", preference: "auto", layers: 33, capacity: 33 },
    });
    const posts: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/inference/gpu") && init?.method === "POST") {
        const preference = JSON.parse(String(init.body)).preference as string;
        posts.push(preference);
        current = snapshot({
          ...current,
          gpu: { backend: "cuda", preference, layers: preference === "off" ? 0 : 33, capacity: 33 },
        });
        return reply(current);
      }
      return reply(current);
    }));
    render(<RuntimeProvider><LocalWelcome /></RuntimeProvider>);
    expect((await screen.findByTestId("local-setup-accel")).textContent).toContain("NVIDIA CUDA");
    expect(screen.getByTestId("local-setup-accel").textContent).toContain("Automatisch");
    expect(screen.getByTestId("local-setup-gpu").textContent).toContain("NVIDIA CUDA");
    fireEvent.click(screen.getByTestId("gpu-accel-off"));
    await waitFor(() => expect(posts).toEqual(["off"]));
    await waitFor(() => expect(screen.getByTestId("local-setup-accel").textContent).toContain("CPU"));
    expect(screen.getByTestId("gpu-accel-gpu").textContent).toContain("Grafikkarte verwenden");
    expect(screen.queryByTestId("gpu-accel-layers")).toBeNull();
  });

  it("shows what each local model is for and stores the choice", async () => {
    let current = snapshot({
      models: [
        { id: "qwen2.5-7b-instruct", label: "Qwen2.5 7B Instruct Q4_K_M", bytes: 4 * GB, fits: true, recommended: true },
        { id: "qwen2.5-3b-instruct", label: "Qwen2.5 3B Instruct Q4_K_M", bytes: 2 * GB, fits: true, recommended: false },
      ],
    });
    const posts: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/inference/model") && init?.method === "POST") {
        const id = JSON.parse(String(init.body)).id as string;
        posts.push(id);
        current = snapshot({
          ...current,
          model: { ...current.model as object, id, label: id === "qwen2.5-3b-instruct" ? "Qwen2.5 3B Instruct Q4_K_M" : "Qwen2.5 7B Instruct Q4_K_M" },
        });
        return reply(current);
      }
      return reply(current);
    }));
    render(<RuntimeProvider><LocalWelcome /></RuntimeProvider>);
    expect((await screen.findByTestId("local-model-qwen2.5-7b-instruct")).textContent).toContain("Coding");
    expect(screen.getByTestId("local-model-qwen2.5-3b-instruct").textContent).toContain("Alltag");
    expect(screen.getByTestId("local-model-qwen2.5-7b-instruct").getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByTestId("local-model-qwen2.5-3b-instruct"));
    await waitFor(() => expect(posts).toEqual(["qwen2.5-3b-instruct"]));
    await waitFor(() => expect(screen.getByTestId("local-setup-model").textContent).toContain("Qwen2.5 3B"));
  });
});
