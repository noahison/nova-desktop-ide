import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatCompletion } from "openai/resources/chat/completions";
import { runLocalAutonomous, LOCAL_AUTONOMOUS_LIMITS } from "../local-autonomous.js";
import type { LocalProvider } from "../local-provider.js";
import { createDatabase, getEventsByGoal, getGoalById, getTasksByGoal } from "../state/database.js";
import { executeLocalTool } from "../local-mode.js";

const scratch: string[] = [];

afterEach(() => {
  for (const dir of scratch.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function makeDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "automaton-local-autonomous-test-"));
  scratch.push(dir);
  return path.join(dir, "state.db");
}

function completion(content: string): ChatCompletion {
  return {
    id: "local-mock",
    object: "chat.completion",
    created: 1,
    model: "mock",
    choices: [{
      index: 0,
      finish_reason: "stop",
      message: { role: "assistant", content, refusal: null, annotations: [] },
    }],
    usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
  } as unknown as ChatCompletion;
}

function calculationToolCompletion(): ChatCompletion {
  return {
    id: "local-mock-tool",
    object: "chat.completion",
    created: 1,
    model: "mock",
    choices: [{
      index: 0,
      finish_reason: "tool_calls",
      message: {
        role: "assistant",
        content: null,
        refusal: null,
        annotations: [],
        tool_calls: [{
          id: "calc-1",
          type: "function",
          function: { name: "calculate", arguments: '{"expression":"19 + 23"}' },
        }],
      },
    }],
    usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
  } as unknown as ChatCompletion;
}

const plan = JSON.stringify({ tasks: [
  { title: "Answer", description: "Produce a concise answer to the saved goal.", dependsOn: [], priority: 50 },
] });

function mockProvider(outputs: Array<string | Error>, afterCall?: (call: number) => void): LocalProvider {
  let call = 0;
  return {
    model: "mock/model",
    getMonthlyEstimate: () => call * 0.001,
    async complete() {
      const index = call++;
      afterCall?.(call);
      const output = outputs[index] ?? "mock result";
      if (output instanceof Error) throw output;
      return {
        completion: completion(output),
        promptTokenEstimate: 20,
        tokensChargedToRun: 30,
        estimatedMonthlySpendUsd: call * 0.001,
      };
    },
  };
}

describe("local autonomous path", () => {
  it("persists an intermediate tool result and resumes after a mid-task stop", async () => {
    const dbPath = makeDbPath();
    const planningController = new AbortController();
    const interruptedPlanner = mockProvider([plan], (call) => {
      if (call === 1) planningController.abort(new Error("test stop during planning"));
    });
    const pausedDuringPlanning = await runLocalAutonomous({
      goal: "Answer a simple question using only local tools.",
      dbPath,
      provider: interruptedPlanner,
      signal: planningController.signal,
      onLog: () => undefined,
    });

    expect(pausedDuringPlanning.status).toBe("paused");
    expect(pausedDuringPlanning.totalTasks).toBe(1);
    const planningDb = createDatabase(dbPath);
    const savedGoal = getGoalById(planningDb.raw, pausedDuringPlanning.goalId);
    expect(savedGoal?.status).toBe("paused");
    expect(getTasksByGoal(planningDb.raw, pausedDuringPlanning.goalId)[0]?.status).toBe("pending");
    planningDb.close();

    const midTaskController = new AbortController();
    let taskProviderCalls = 0;
    const interruptedTaskProvider: LocalProvider = {
      model: "mock/model",
      getMonthlyEstimate: () => 0,
      async complete() {
        taskProviderCalls++;
        if (taskProviderCalls === 1) {
          return {
            completion: calculationToolCompletion(),
            promptTokenEstimate: 20,
            tokensChargedToRun: 30,
            estimatedMonthlySpendUsd: 0,
          };
        }
        // The previous response's local tool result is already persisted before this next call.
        midTaskController.abort(new Error("test stop after intermediate result"));
        throw new Error("mock provider interrupted after tool result");
      },
    };
    const pausedDuringTask = await runLocalAutonomous({
      resumeGoalId: pausedDuringPlanning.goalId,
      dbPath,
      provider: interruptedTaskProvider,
      signal: midTaskController.signal,
      onLog: () => undefined,
    });
    expect(pausedDuringTask.status).toBe("paused");
    expect(pausedDuringTask.completedTasks).toBe(0);
    expect(taskProviderCalls).toBe(2);

    const interruptedDb = createDatabase(dbPath);
    const interruptedTask = getTasksByGoal(interruptedDb.raw, pausedDuringPlanning.goalId)[0];
    expect(interruptedTask?.status).toBe("pending");
    const interruptedMessages = getEventsByGoal(interruptedDb.raw, pausedDuringPlanning.goalId, 100)
      .filter((event) => event.type === "local_message" && event.taskId === interruptedTask?.id)
      .map((event) => JSON.parse(event.content) as { role?: string; content?: string });
    expect(interruptedMessages.some((message) => message.role === "tool" && message.content === "42")).toBe(true);
    interruptedDb.close();

    let resumedMessages: Array<{ role?: string; content?: unknown }> = [];
    const resumeProvider: LocalProvider = {
      model: "mock/model",
      getMonthlyEstimate: () => 0,
      async complete(messages) {
        resumedMessages = messages;
        return {
          completion: completion("The saved intermediate calculation is 42."),
          promptTokenEstimate: 20,
          tokensChargedToRun: 30,
          estimatedMonthlySpendUsd: 0,
        };
      },
    };
    const resumed = await runLocalAutonomous({
      resumeGoalId: pausedDuringPlanning.goalId,
      dbPath,
      provider: resumeProvider,
      onLog: () => undefined,
    });
    expect(resumed.status).toBe("completed");
    expect(resumed.completedTasks).toBe(1);
    expect(resumedMessages.some((message) => message.role === "tool" && message.content === "42")).toBe(true);

    const finalDb = createDatabase(dbPath);
    const finalTask = getTasksByGoal(finalDb.raw, pausedDuringPlanning.goalId)[0];
    expect(finalTask?.status).toBe("completed");
    expect((finalTask?.result as { output?: string } | null)?.output).toContain("saved intermediate calculation is 42");
    const events = getEventsByGoal(finalDb.raw, pausedDuringPlanning.goalId, 100);
    expect(events.some((event) => event.type === "local_audit")).toBe(true);
    finalDb.close();
  });

  it("retries a failed task once and stops after a bounded retry", async () => {
    const dbPath = makeDbPath();
    const provider = mockProvider([plan, new Error("mock provider failure"), "Recovered answer."]);
    const result = await runLocalAutonomous({
      goal: "Answer after a transient provider error.",
      dbPath,
      provider,
      onLog: () => undefined,
    });
    expect(result.status).toBe("completed");
    expect(result.providerCalls).toBe(3);
    expect(result.completedTasks).toBe(1);
  });

  it("enforces a strict allowlist of local tools and bounded runtime constants", () => {
    expect(executeLocalTool("calculate", '{"expression":"14 + 28"}')).toBe("42");
    expect(executeLocalTool("run_shell", '{"command":"whoami"}')).toMatch(/not available in local-only mode/);
    expect(LOCAL_AUTONOMOUS_LIMITS.maxTasksPerGoal).toBe(8);
    expect(LOCAL_AUTONOMOUS_LIMITS.maxConcurrentTasks).toBe(1);
    expect(LOCAL_AUTONOMOUS_LIMITS.maxTaskRetries).toBe(1);
    expect(LOCAL_AUTONOMOUS_LIMITS.maxRunTokens).toBe(20_000);
    expect(LOCAL_AUTONOMOUS_LIMITS.maxRunDurationMs).toBe(15 * 60_000);
  });

  it("does not contact the provider when argument choice is invalid", async () => {
    const complete = vi.fn();
    const provider = {
      model: "mock/model",
      getMonthlyEstimate: () => 0,
      complete,
    } as unknown as LocalProvider;
    await expect(runLocalAutonomous({ goal: "one", resumeGoalId: "two", dbPath: makeDbPath(), provider }))
      .rejects.toThrow(/exactly one/);
    expect(complete).not.toHaveBeenCalled();
  });
});
