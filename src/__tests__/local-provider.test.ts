import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type OpenAI from "openai";
import type { ChatCompletion } from "openai/resources/chat/completions";
import { createLocalOpenRouterProvider } from "../local-provider.js";

const originalEnv = { ...process.env };
const scratch: string[] = [];

afterEach(() => {
  process.env = { ...originalEnv };
  for (const dir of scratch.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function makeScratch(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "automaton-local-provider-test-"));
  scratch.push(dir);
  return dir;
}

function fakeCompletion(): ChatCompletion {
  return {
    id: "mock-completion",
    object: "chat.completion",
    created: 1,
    model: "gpt-4o",
    choices: [{
      index: 0,
      finish_reason: "stop",
      message: { role: "assistant", content: "mock response", refusal: null, annotations: [] },
    }],
    usage: { prompt_tokens: 100, completion_tokens: 25, total_tokens: 125 },
  } as unknown as ChatCompletion;
}

function configureMockEnv(): void {
  process.env.OPENAI_MODEL = "gpt-4o";
  process.env.OPENAI_BASE_URL = "https://openrouter.ai/api/v1";
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_INPUT_USD_PER_1M;
  delete process.env.OPENAI_OUTPUT_USD_PER_1M;
}

describe("shared local OpenAI-compatible provider", () => {
  it.each(["openrouter/free", "example/model:free"])("supports OpenRouter free model %s at zero estimated cost", async (model) => {
    configureMockEnv(); const dir = makeScratch(); const create = vi.fn().mockResolvedValue(fakeCompletion());
    const provider = createLocalOpenRouterProvider({ model, client: { chat: { completions: { create } } } as unknown as OpenAI, envPath: path.join(dir,"missing"), budgetPath: path.join(dir,"budget.json") });
    const result = await provider.complete([{ role: "user", content: "hello" }], []);
    expect(create).toHaveBeenCalledOnce(); expect(result.estimatedMonthlySpendUsd).toBe(0);
  });
  it.each(["openrouter/free", "example/model:free"])("allows trusted free model %s despite an exhausted budget without increasing spending", async model => {
    configureMockEnv();
    const dir = makeScratch(), ledger = path.join(dir, "budget.json"), now = new Date();
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const day = `${month}-${String(now.getDate()).padStart(2, "0")}`;
    fs.writeFileSync(ledger, JSON.stringify({ month, spentUsd: 5, day, daySpentUsd: 5 }));
    const create = vi.fn().mockResolvedValue(fakeCompletion());
    const provider = createLocalOpenRouterProvider({ model, client: { chat: { completions: { create } } } as unknown as OpenAI, envPath: path.join(dir,"missing"), budgetPath: ledger, dailyLimitUsd: 1 });
    const reply = await provider.complete([{role:"user",content:"hello"}], []);
    expect(create).toHaveBeenCalledOnce();
    expect(create.mock.calls[0][0].model).toBe(model);
    expect(reply.estimatedMonthlySpendUsd).toBe(5);
    expect(JSON.parse(fs.readFileSync(ledger, "utf8"))).toMatchObject({spentUsd:5, daySpentUsd:5});
  });
  it("does not treat unknown paid models as free even when a budget is exhausted", async () => {
    configureMockEnv(); const dir = makeScratch(), ledger = path.join(dir, "budget.json"), now = new Date();
    const month = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
    fs.writeFileSync(ledger, JSON.stringify({month,spentUsd:5}));
    const create=vi.fn(); const client={chat:{completions:{create}}} as unknown as OpenAI;
    expect(() => createLocalOpenRouterProvider({client,model:"unknown/paid",budgetPath:ledger,envPath:path.join(dir,"missing")})).toThrow(/Preisdaten/);
    const estimated=createLocalOpenRouterProvider({client,model:"unknown/paid",budgetPath:ledger,envPath:path.join(dir,"missing"),allowUnknownModelPrices:true});
    await expect(estimated.complete([{role:"user",content:"hello"}],[])).rejects.toThrow(/limit reached/);
    expect(create).not.toHaveBeenCalled();
  });
  it("requires explicit consent or prices for unknown models and does not assume free on other hosts", async () => {
    configureMockEnv(); const dir = makeScratch(); const create = vi.fn().mockResolvedValue(fakeCompletion());
    const client = { chat: { completions: { create } } } as unknown as OpenAI;
    const opts = { client, envPath: path.join(dir,"missing"), budgetPath: path.join(dir,"budget.json") };
    expect(() => createLocalOpenRouterProvider({ ...opts, model: "new/provider-model" })).toThrow(/new\/provider-model/);
    expect(() => createLocalOpenRouterProvider({ ...opts, model: "openrouter/free", baseURL: "https://example.org/v1" })).toThrow(/Preisdaten/);
    expect(create).not.toHaveBeenCalled();
    const provider = createLocalOpenRouterProvider({ ...opts, model: "new/provider-model", allowUnknownModelPrices: true });
    expect((await provider.complete([{ role: "user", content: "hello" }], [])).estimatedMonthlySpendUsd).toBeGreaterThan(0);
  });
  it("uses explicitly supplied model prices and rejects an incomplete pair", async () => {
    configureMockEnv(); const dir = makeScratch(); const create = vi.fn().mockResolvedValue(fakeCompletion());
    const opts = { client: { chat: { completions: { create } } } as unknown as OpenAI, envPath: path.join(dir,"missing"), budgetPath: path.join(dir,"budget.json"), model: "new/model" };
    expect(() => createLocalOpenRouterProvider({ ...opts, inputPriceUsdPerMillion: 2 })).toThrow(/beide/);
    const provider = createLocalOpenRouterProvider({ ...opts, inputPriceUsdPerMillion: 2, outputPriceUsdPerMillion: 4 });
    const result = await provider.complete([{ role: "user", content: "hello" }], []);
    expect(result.estimatedMonthlySpendUsd).toBeCloseTo((100*2+25*4)*2/1e6, 9);
  });
  it("uses the configured endpoint and model through the injected SDK mock", async () => {
    configureMockEnv();
    const dir = makeScratch();
    const create = vi.fn().mockResolvedValue(fakeCompletion());
    const client = { chat: { completions: { create } } } as unknown as OpenAI;
    const provider = createLocalOpenRouterProvider({
      envPath: path.join(dir, "no-project-env"),
      budgetPath: path.join(dir, "budget.json"),
      client,
    });
    const result = await provider.complete([{ role: "user", content: "hello" }], []);

    expect(provider.model).toBe("gpt-4o");
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]?.[0]).toMatchObject({ model: "gpt-4o", max_completion_tokens: 1024 });
    expect(result.tokensChargedToRun).toBe(125);
    expect(result.estimatedMonthlySpendUsd).toBeGreaterThan(0);
    expect(provider.getMonthlyEstimate()).toBe(result.estimatedMonthlySpendUsd);
  });

  it("rejects non-HTTPS remote endpoints before sending a request", () => {
    configureMockEnv();
    process.env.OPENAI_BASE_URL = "http://example.invalid/v1";
    const create = vi.fn();
    const client = { chat: { completions: { create } } } as unknown as OpenAI;
    const dir = makeScratch();
    expect(() => createLocalOpenRouterProvider({ client, envPath: path.join(dir, "no-project-env"), budgetPath: path.join(dir, "budget.json") }))
      .toThrow(/HTTPS/);
    expect(create).not.toHaveBeenCalled();
  });

  it("sets repeat_penalty for loopback llama-server requests only", async () => {
    configureMockEnv();
    const dir = makeScratch();
    const create = vi.fn().mockResolvedValue(fakeCompletion());
    const client = { chat: { completions: { create } } } as unknown as OpenAI;
    const local = createLocalOpenRouterProvider({
      client,
      model: "local-gguf",
      baseURL: "http://127.0.0.1:8080/v1",
      inputPriceUsdPerMillion: 0,
      outputPriceUsdPerMillion: 0,
      zeroCost: true,
      envPath: path.join(dir, "no-env"),
      budgetPath: path.join(dir, "budget-local.json"),
    });
    await local.complete([{ role: "user", content: "hi" }], []);
    expect(create.mock.calls[0]?.[0]).toMatchObject({ repeat_penalty: 1.15 });

    create.mockClear();
    const colibri = createLocalOpenRouterProvider({
      client,
      model: "colibri-local",
      baseURL: "http://127.0.0.1:8080/v1",
      inputPriceUsdPerMillion: 0,
      outputPriceUsdPerMillion: 0,
      zeroCost: true,
      localEngine: "colibri",
      envPath: path.join(dir, "no-env"),
      budgetPath: path.join(dir, "budget-colibri.json"),
    });
    await colibri.complete([{ role: "user", content: "hi" }], []);
    expect(create.mock.calls[0]?.[0].repeat_penalty).toBeUndefined();

    create.mockClear();
    const cloud = createLocalOpenRouterProvider({
      client,
      model: "gpt-4o",
      baseURL: "https://openrouter.ai/api/v1",
      envPath: path.join(dir, "no-env"),
      budgetPath: path.join(dir, "budget-cloud.json"),
    });
    await cloud.complete([{ role: "user", content: "hi" }], []);
    expect(create.mock.calls[0]?.[0].repeat_penalty).toBeUndefined();
  });

  it("fails closed when the local estimate reaches the $5 guard", async () => {
    configureMockEnv();
    const dir = makeScratch();
    const ledger = path.join(dir, "budget.json");
    const now = new Date();
    fs.writeFileSync(ledger, JSON.stringify({ month: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`, spentUsd: 5 }));
    const create = vi.fn();
    const client = { chat: { completions: { create } } } as unknown as OpenAI;
    const provider = createLocalOpenRouterProvider({ client, envPath: path.join(dir, "no-project-env"), budgetPath: ledger });
    await expect(provider.complete([{ role: "user", content: "hello" }], [])).rejects.toThrow(/no provider request was sent/i);
    expect(create).not.toHaveBeenCalled();
  });
});
