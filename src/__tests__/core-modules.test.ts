import { describe, expect, it } from "vitest";
import {
  budgetState,
  LocalBudgetError,
  normalizeLedger,
  planReservation,
  settleReservation,
  type Ledger,
} from "../core/budget.js";
import { EventLog } from "../core/event-log.js";
import { asError, asTopupError, caught } from "../core/caught.js";
import { BusyError, SingleFlight } from "../core/single-flight.js";
import {
  checkProviderBaseUrl,
  hasOnlyKeys,
  hasSingleKey,
  isBoundedText,
  isFiniteInRange,
  isModelId,
  isPlainObject,
  isUuid,
  likePattern,
  resolveModel,
} from "../core/validation.js";
import { executionOrder, serializeStorableGraph } from "../core/workflow-graph.js";

const ledger = (spentUsd: number, daySpentUsd = spentUsd): Ledger => ({ month: "2026-11", spentUsd, day: "2026-11-28", daySpentUsd });
const rates = { input: 1, output: 1 };

describe("core validation", () => {
  it("guards identifiers, keys and bounded values", () => {
    expect(isUuid("123e4567-e89b-12d3-a456-426614174000")).toBe(true);
    expect(isUuid("../../etc")).toBe(false);
    expect(isModelId("openrouter/free")).toBe(true);
    expect(isModelId("bad model")).toBe(false);
    expect(isPlainObject({})).toBe(true);
    expect(isPlainObject([])).toBe(false);
    expect(isPlainObject(null)).toBe(false);
    expect(hasOnlyKeys({ a: 1 }, ["a", "b"])).toBe(true);
    expect(hasOnlyKeys({ a: 1, c: 2 }, ["a", "b"])).toBe(false);
    expect(hasSingleKey({ id: "x" }, "id")).toBe(true);
    expect(hasSingleKey({ id: "x", extra: 1 }, "id")).toBe(false);
    expect(isBoundedText("  ", 10)).toBe(false);
    expect(isBoundedText("", 10, { allowEmpty: true })).toBe(true);
    expect(isBoundedText("a\0b", 10)).toBe(false);
    expect(isFiniteInRange(Number.NaN, 0, 1)).toBe(false);
    expect(isFiniteInRange(0.5, 0, 1)).toBe(true);
  });

  it("escapes LIKE wildcards and truncates the query", () => {
    expect(likePattern("50%_off\\")).toBe("%50\\%\\_off\\\\%");
    expect(likePattern("x".repeat(500)).length).toBe(102);
  });

  it("resolves the effective model and validates provider endpoints", () => {
    expect(resolveModel("gpt-4.1", { OPENAI_MODEL: "env" })).toBe("gpt-4.1");
    expect(resolveModel(undefined, { OPENAI_MODEL: "env" })).toBe("env");
    expect(resolveModel(undefined, {})).toBe("gpt-4o");
    expect(checkProviderBaseUrl("https://api.openai.com/v1")).toBeNull();
    expect(checkProviderBaseUrl("http://LOCALHOST:11434/v1")).toBeNull();
    expect(checkProviderBaseUrl("http://example.com/v1")).toBe("insecure");
    expect(checkProviderBaseUrl("https://user:pw@example.com")).toBe("credentials");
    expect(checkProviderBaseUrl("https://example.com/?key=1")).toBe("credentials");
    expect(checkProviderBaseUrl("not a url")).toBe("invalid");
  });
});

describe("single flight", () => {
  it("rejects overlapping work and releases after failures", async () => {
    const lock = new SingleFlight();
    let release: () => void = () => undefined;
    const first = lock.run("busy", () => new Promise<void>((resolve) => { release = resolve; }));
    expect(lock.busy).toBe(true);
    await expect(lock.run("busy", () => 1)).rejects.toBeInstanceOf(BusyError);
    expect(() => lock.assertIdle("busy")).toThrow(BusyError);
    release();
    await first;
    await expect(lock.run("busy", () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(lock.busy).toBe(false);
    await expect(lock.run("busy", () => 2)).resolves.toBe(2);
  });
});

describe("event log", () => {
  it("keeps a bounded window", () => {
    const log = new EventLog(3, () => new Date("2026-01-01T00:00:00Z"));
    for (const message of ["a", "b", "c", "d"]) log.add(message);
    expect(log.recent().map((entry) => entry.message)).toEqual(["b", "c", "d"]);
    expect(log.recent(1)).toEqual([{ time: "2026-01-01T00:00:00.000Z", message: "d" }]);
  });
});

describe("price protection policy", () => {
  it("distinguishes the monthly and the daily limit", () => {
    expect(() => planReservation(ledger(5), { rates, promptTokens: 10, requestedOutput: 10 })).toThrow(expect.objectContaining({ reason: "monthly_limit" }));
    const daily = (() => { try { planReservation(ledger(1, 1), { rates, promptTokens: 10, requestedOutput: 10, dailyLimitUsd: 1 }); } catch (error) { return error; } })();
    expect(daily).toBeInstanceOf(LocalBudgetError);
    expect(daily).toMatchObject({ reason: "daily_limit" });
    expect((daily as Error).message).toMatch(/Local estimated usage limit reached \(\$1\.00 per day\); no provider request was sent/);
  });

  it("separates an insufficient budget from an exhausted run allowance", () => {
    expect(() => planReservation(ledger(4.999_999), { rates: { input: 100, output: 100 }, promptTokens: 1000, requestedOutput: 10 })).toThrow(expect.objectContaining({ reason: "insufficient" }));
    expect(() => planReservation(ledger(0), { rates, promptTokens: 100, requestedOutput: 10, remainingRunTokens: 50 })).toThrow(expect.objectContaining({ reason: "run_allowance" }));
  });

  it("lets a trusted free endpoint pass an exhausted budget", () => {
    const plan = planReservation(ledger(5), { rates: { input: 0, output: 0 }, promptTokens: 100, requestedOutput: 64, trustedFree: true });
    expect(plan.maxOutputTokens).toBe(64);
    expect(plan.ledger.spentUsd).toBe(5);
  });

  it("reserves conservatively and settles to the reported usage", () => {
    const plan = planReservation(ledger(1, 0.5), { rates, promptTokens: 1000, requestedOutput: 1000 });
    expect(plan.maxOutputTokens).toBe(1000);
    expect(plan.reservation.reservedUsd).toBeCloseTo(0.004);
    expect(plan.ledger.spentUsd).toBeCloseTo(1.004);
    const settled = settleReservation(plan.ledger, plan.reservation, rates, 500, 100);
    expect(settled?.spentUsd).toBeCloseTo(1.0012);
    expect(settled?.daySpentUsd).toBeCloseTo(0.5012);
    expect(settleReservation({ ...plan.ledger, day: "2026-11-29" }, plan.reservation, rates, 1, 1)).toBeNull();
  });

  it("validates and rolls over ledger files", () => {
    expect(normalizeLedger(null, "2026-11", "2026-11-28")).toEqual(ledger(0));
    expect(normalizeLedger({ month: "2026-10", spentUsd: 3, day: "2026-10-31", daySpentUsd: 1 }, "2026-11", "2026-11-28")).toEqual(ledger(0));
    expect(normalizeLedger({ month: "2026-11", spentUsd: 3 }, "2026-11", "2026-11-28")).toEqual(ledger(3, 3));
    expect(() => normalizeLedger({ month: "2026-11", spentUsd: -1 }, "2026-11", "2026-11-28")).toThrow(expect.objectContaining({ reason: "ledger_invalid" }));
    expect(() => normalizeLedger("garbage", "2026-11", "2026-11-28")).toThrow(/no provider request was sent/);
  });

  it("classifies budget usage for the UI", () => {
    expect(budgetState({ monthlyUsd: 1, dailyUsd: 0, monthlyLimitUsd: 5, dailyLimitUsd: null })).toBe("ok");
    expect(budgetState({ monthlyUsd: 4, dailyUsd: 0, monthlyLimitUsd: 5, dailyLimitUsd: null })).toBe("warning");
    expect(budgetState({ monthlyUsd: 1, dailyUsd: 0.5, monthlyLimitUsd: 5, dailyLimitUsd: 0.5 })).toBe("exhausted");
    expect(budgetState({ monthlyUsd: 0, dailyUsd: 0, monthlyLimitUsd: 0, dailyLimitUsd: null })).toBe("exhausted");
  });
});

describe("workflow graph", () => {
  const graph = { nodes: [{ id: "a", type: "trigger" }, { id: "b", type: "llm", x: 10 }, { id: "c", type: "output" }], edges: [{ source: "a", target: "b" }, { source: "b", target: "c" }] };

  it("serialises valid graphs and keeps layout fields", () => {
    const { json } = serializeStorableGraph(graph);
    expect(JSON.parse(json).nodes[1].x).toBe(10);
    expect(() => serializeStorableGraph({ nodes: [{ id: "a", type: "x" }, { id: "a", type: "x" }], edges: [] })).toThrow("Invalid node");
    expect(() => serializeStorableGraph({ nodes: [{ id: "a", type: "x" }], edges: [{ source: "a", target: "z" }] })).toThrow("Invalid edge");
    expect(() => serializeStorableGraph([])).toThrow("Invalid workflow");
    expect(() => serializeStorableGraph({ nodes: [{ id: "a", type: "x", blob: "y".repeat(13_000) }], edges: [] })).toThrow("Graph too large");
  });

  it("orders nodes topologically and rejects cycles and self loops", () => {
    expect(executionOrder(graph).order.map((node) => node.id)).toEqual(["a", "b", "c"]);
    expect(() => executionOrder({ ...graph, edges: [...graph.edges, { source: "c", target: "a" }] })).toThrow("Zyklische");
    expect(() => executionOrder({ ...graph, edges: [{ source: "a", target: "a" }] })).toThrow("Ungültiger Workflow-Graph.");
    expect(() => executionOrder({ nodes: [], edges: [] })).toThrow("keine gültigen Nodes");
    expect(() => executionOrder({ nodes: [null], edges: [] })).toThrow("Ungültiger Workflow-Graph.");
  });
});

describe("caught errors", () => {
  it("reads message, status and stdout from unknown throws", () => {
    const error = Object.assign(new Error("timed out"), { status: 402, stdout: "out" });
    expect(caught(error)).toMatchObject({ message: "timed out", name: "Error", status: 402, stdout: "out" });
    expect(caught("plain").message).toBe("plain");
    expect(asError("plain").message).toBe("plain");
    expect(asTopupError(error).status).toBe(402);
  });
});
