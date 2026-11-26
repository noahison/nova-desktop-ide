import os from "node:os";
import path from "node:path";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { createLocalOpenRouterProvider } from "./local-provider.js";
import type { LocalProvider } from "./local-provider.js";
import { executeLocalTool, LOCAL_SAFE_TOOLS } from "./local-mode.js";
import { executeLocalFilesystemTool, LOCAL_WORKSPACE_TOOLS } from "./local-filesystem.js";
import { executeLocalWebTool, LOCAL_WEB_TOOLS } from "./local-web.js";
import {
  ensureLocalEconomySchema,
  executeLocalEconomyTool,
  finalizeLocalGoalProject,
  getProjectForLocalGoal,
  LOCAL_ECONOMY_TOOLS,
  recordEstimatedLocalApiCostForGoal,
} from "./local-economy.js";
import { executeLocalReplicationTool, LOCAL_REPLICATION_TOOLS } from "./local-replication.js";
import { executeLocalSelfModTool, LOCAL_SELF_MOD_TOOLS } from "./local-self-mod.js";
import { createDatabase, getEventsByGoal, getGoalById, getTasksByGoal, insertEvent, updateGoalStatus, updateTaskStatus } from "./state/database.js";
import {
  completeTask,
  createGoal,
  decomposeGoal,
  failTask,
  getGoalProgress,
  getReadyTasks,
} from "./orchestration/task-graph.js";
import type { TaskNode, TaskResult } from "./orchestration/task-graph.js";

export const LOCAL_AUTONOMOUS_LIMITS = Object.freeze({
  maxTasksPerGoal: 8,
  maxProviderCalls: 24,
  maxRunTokens: 20_000,
  maxRunDurationMs: 15 * 60_000,
  maxOutputTokensPerCall: 1_024,
  maxToolRoundsPerTask: 3,
  maxToolCallsPerRound: 3,
  maxTaskRetries: 1,
  maxConcurrentTasks: 1,
});

const LOCAL_AGENT_ADDRESS = "local-openrouter";
const TASK_HISTORY_LIMIT = 500;
const MAX_STORED_MESSAGES = 60;
const MAX_GOAL_LENGTH = 4_000;
const MAX_TASK_OUTPUT_CHARS = 4_000;
export const LOCAL_AUTONOMOUS_TOOLS = [...LOCAL_SAFE_TOOLS, ...LOCAL_WORKSPACE_TOOLS, ...LOCAL_WEB_TOOLS, ...LOCAL_ECONOMY_TOOLS, ...LOCAL_REPLICATION_TOOLS, ...LOCAL_SELF_MOD_TOOLS];

const PLAN_SYSTEM_PROMPT = [
  "You are a task planner for a local-only AI agent that can research public information and create digital artifacts for human review.",
  "Return only a JSON object: {\"tasks\":[{\"title\":string,\"description\":string,\"dependsOn\":number[],\"priority\":number}]}.",
  `Create 1 to ${LOCAL_AUTONOMOUS_LIMITS.maxTasksPerGoal} small, sequentially executable tasks. Dependencies are zero-based indexes into the tasks array.`,
  "For a digital product goal, plan public read-only research when useful, create a project, build the requested artifact using workspace tools, link the artifact, and finish in ready_for_review. Do not mark work published.",
  "Never propose payments, wallet operations, remote execution, shell commands, or Conway calls. Publishing and revenue entry remain manual human actions. Child agents may be created only when the SQLite success gate passes; the code enforces a maximum of three active children, budget reservations, no recursion, and bounded text-only steps.",
  "Self-modification can only save and validate inert proposals under workspace/proposals; never apply or execute a proposal. Protected provider, economy, replication, workspace, web, and environment files are rejected by code.",
  "Available capabilities are local arithmetic/time, bounded workspace files, safe public HTTP/HTTPS GET research, project/ledger tools, gated child-agent lifecycle tools, and inert self-modification proposal tools.",
].join(" ");

const TASK_SYSTEM_PROMPT = [
  "You are a bounded local task worker. Execute only the saved task using local arithmetic/time, safe public read-only web research, project tools, and workspace tools.",
  "The workspace file tools are confined by code to the configured workspace directory. Never try path traversal or symlinks. Link only real files you have created inside workspace/.",
  "You have no shell, arbitrary network, wallet, payment, or Conway capability. web_get permits only bounded GET requests to public HTTP/HTTPS hosts; it blocks local/private addresses and unsafe redirects. Child-agent tools are available only behind the persisted success gate and have strict active-agent, budget, recursion, and step limits.",
  "Use the SQLite ledger as the sole source of economic claims. You cannot add revenue or ledger entries. Report net profit only from project_balance or economy_total_balance. Publishing remains a manual human action.",
  "Self-modification tools store inert proposal text only under workspace/proposals. They never apply patches or execute scripts; the protected file list is enforced in code.",
  "For a digital-product goal, create one project, set it in_progress, research only when useful, create and link the deliverable in workspace/, and finish with ready_for_review. Never mark a project published; that is a manual human action.",
  "A child-agent step is one bounded text artifact saved inside that child's workspace; generated code is never executed and children cannot create further agents. Do not claim actions outside the chat. If the task requires unavailable capabilities, explain the limitation and provide a safe next step.",
].join(" ");

export interface LocalAutonomousRunOptions {
  goal?: string;
  resumeGoalId?: string;
  dbPath?: string;
  /** Fixed local workspace root; defaults to <cwd>/workspace. */
  workspaceRoot?: string;
  provider?: LocalProvider;
  signal?: AbortSignal;
  onLog?: (message: string) => void;
}

export interface LocalAutonomousRunResult {
  goalId: string;
  status: string;
  completedTasks: number;
  totalTasks: number;
  providerCalls: number;
  tokensChargedOrEstimated: number;
  monthlyEstimatedSpendUsd: number;
  stoppedReason: string;
}

interface PlannedTask {
  title: string;
  description: string;
  dependsOn: number[];
  priority: number;
}

interface WorkResult {
  output: string;
  calls: number;
  tokens: number;
}

export async function runLocalAutonomous(options: LocalAutonomousRunOptions): Promise<LocalAutonomousRunResult> {
  if (Boolean(options.goal?.trim()) === Boolean(options.resumeGoalId?.trim())) {
    throw new Error("Provide exactly one of --goal or --resume.");
  }
  if (options.goal && options.goal.length > MAX_GOAL_LENGTH) {
    throw new Error(`Goal is too long; the maximum is ${MAX_GOAL_LENGTH} characters.`);
  }

  const provider = options.provider ?? createLocalOpenRouterProvider();
  const dataDir = process.env.AUTOMATON_USER_DATA_DIR || path.join(os.homedir(), ".automaton");
  const databasePath = options.dbPath ?? path.join(dataDir, "state.db");
  const workspaceRoot = path.resolve(options.workspaceRoot ?? path.join(process.env.AUTOMATON_USER_DATA_DIR || process.cwd(), "workspace"));
  const db = createDatabase(databasePath);
  ensureLocalEconomySchema(db.raw);
  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(new Error("Maximum local run duration reached.")), LOCAL_AUTONOMOUS_LIMITS.maxRunDurationMs);
  const forwardAbort = () => abortController.abort(options.signal?.reason);
  if (options.signal?.aborted) forwardAbort();
  else options.signal?.addEventListener("abort", forwardAbort, { once: true });

  let goalId = options.resumeGoalId?.trim() || "";
  let calls = 0;
  let tokens = 0;
  let apiCostCheckpoint = provider.getMonthlyEstimate();
  let stoppedReason = "No runnable tasks remain.";
  const log = options.onLog ?? ((message: string) => console.log(message));

  const audit = (type: string, content: string, taskId?: string | null, tokenCount = 0) => {
    insertEvent(db.raw, {
      type,
      agentAddress: LOCAL_AGENT_ADDRESS,
      goalId: goalId || null,
      taskId: taskId ?? null,
      content,
      tokenCount: Math.max(0, Math.trunc(tokenCount)),
    });
  };

  try {
    if (goalId) {
      const goal = getGoalById(db.raw, goalId);
      if (!goal) throw new Error(`No saved goal exists with id '${goalId}'.`);
      if (goal.status === "completed" || goal.status === "failed") {
        throw new Error(`Goal '${goalId}' is already ${goal.status}; it cannot be resumed.`);
      }
      updateGoalStatus(db.raw, goalId, "active");
      const stale = getTasksByGoal(db.raw, goalId).filter((task) => task.status === "running" || task.status === "assigned");
      for (const task of stale) {
        updateTaskStatus(db.raw, task.id, "pending");
        db.raw.prepare("UPDATE task_graph SET assigned_to = NULL WHERE id = ?").run(task.id);
      }
      audit("local_audit", JSON.stringify({ event: "resume", recoveredTasks: stale.length }));
      log(`Fortsetzung von Ziel ${goalId}; ${stale.length} unterbrochene Aufgabe(n) zur Wiederaufnahme markiert.`);
      if (getTasksByGoal(db.raw, goalId).length === 0) {
        const savedGoal = getGoalById(db.raw, goalId)!;
        const planMessages: ChatCompletionMessageParam[] = [
          { role: "system", content: PLAN_SYSTEM_PROMPT },
          { role: "user", content: savedGoal.description },
        ];
        assertCanCall(abortController.signal, calls, tokens);
        calls++;
        const planReply = await provider.complete(planMessages, [], {
          maxOutputTokens: LOCAL_AUTONOMOUS_LIMITS.maxOutputTokensPerCall,
          remainingRunTokens: LOCAL_AUTONOMOUS_LIMITS.maxRunTokens - tokens,
          signal: abortController.signal,
        });
        tokens += planReply.tokensChargedToRun;
        const planContent = planReply.completion.choices[0]?.message?.content;
        if (!planContent) throw new Error("Planner returned no plan text.");
        const plannedTasks = parseTaskPlan(planContent);
        const nodes: Omit<TaskNode, "id" | "metadata">[] = plannedTasks.map((task) => ({
          parentId: null,
          goalId,
          title: task.title,
          description: task.description,
          status: "pending",
          assignedTo: null,
          agentRole: "local",
          priority: task.priority,
          dependencies: task.dependsOn.map((index) => plannedTasks[index]!.title),
          result: null,
        }));
        decomposeGoal(db.raw, goalId, nodes);
        db.raw.prepare("UPDATE task_graph SET max_retries = ?, timeout_ms = ? WHERE goal_id = ?")
          .run(LOCAL_AUTONOMOUS_LIMITS.maxTaskRetries, 60_000, goalId);
        audit("local_audit", JSON.stringify({ event: "plan_created", taskCount: nodes.length, model: provider.model }), null, planReply.tokensChargedToRun);
        log(`Aufgabenplan gespeichert: ${nodes.length} Aufgabe(n).`);
      }
    } else {
      const goalText = options.goal!.trim();
      const goal = createGoal(db.raw, goalText.slice(0, 120), goalText, "local-openrouter");
      goalId = goal.id;
      audit("local_audit", JSON.stringify({ event: "goal_created", title: goal.title }));
      log(`Lokales Ziel gespeichert: ${goal.id}`);

      const planMessages: ChatCompletionMessageParam[] = [
        { role: "system", content: PLAN_SYSTEM_PROMPT },
        { role: "user", content: goalText },
      ];
      assertCanCall(abortController.signal, calls, tokens);
      calls++;
      const planReply = await provider.complete(planMessages, [], {
        maxOutputTokens: LOCAL_AUTONOMOUS_LIMITS.maxOutputTokensPerCall,
        remainingRunTokens: LOCAL_AUTONOMOUS_LIMITS.maxRunTokens - tokens,
        signal: abortController.signal,
      });
      tokens += planReply.tokensChargedToRun;
      const planContent = planReply.completion.choices[0]?.message?.content;
      if (!planContent) throw new Error("Planner returned no plan text.");
      const plannedTasks = parseTaskPlan(planContent);
      const nodes: Omit<TaskNode, "id" | "metadata">[] = plannedTasks.map((task) => ({
        parentId: null,
        goalId,
        title: task.title,
        description: task.description,
        status: "pending",
        assignedTo: null,
        agentRole: "local",
        priority: task.priority,
        dependencies: task.dependsOn.map((index) => plannedTasks[index]!.title),
        result: null,
      }));
      decomposeGoal(db.raw, goalId, nodes);
      db.raw.prepare("UPDATE task_graph SET max_retries = ?, timeout_ms = ? WHERE goal_id = ?")
        .run(LOCAL_AUTONOMOUS_LIMITS.maxTaskRetries, 60_000, goalId);
      audit("local_audit", JSON.stringify({ event: "plan_created", taskCount: nodes.length, model: provider.model }), null, planReply.tokensChargedToRun);
      log(`Aufgabenplan gespeichert: ${nodes.length} Aufgabe(n).`);
    }

    while (!abortController.signal.aborted) {
      const ready = getReadyTasks(db.raw).filter((task) => task.goalId === goalId);
      if (ready.length === 0) {
        const progress = getGoalProgress(db.raw, goalId);
        if (progress.total > 0 && progress.completed === progress.total) stoppedReason = "All tasks completed.";
        else if (progress.failed > 0) stoppedReason = "No runnable tasks remain; one or more tasks failed or depend on a failed task.";
        else if (progress.total === 0) stoppedReason = "Saved goal has no decomposed tasks.";
        else stoppedReason = "No runnable tasks remain; inspect the persisted task states before resuming.";
        break;
      }
      if (tokens >= LOCAL_AUTONOMOUS_LIMITS.maxRunTokens - 256) {
        stoppedReason = "Maximum local run token allowance reached; resume the saved goal to continue.";
        break;
      }
      if (calls >= LOCAL_AUTONOMOUS_LIMITS.maxProviderCalls) {
        stoppedReason = "Maximum provider-call count reached; resume the saved goal to continue.";
        break;
      }
      const task = ready[0]!; // maxConcurrentTasks=1; no parallel execution
      const spendBeforeTask = provider.getMonthlyEstimate();
      const taskStartedAt = Date.now();
      updateTaskStatus(db.raw, task.id, "running");
      audit("local_audit", JSON.stringify({ event: "task_started", taskId: task.id, title: task.title }), task.id);
      log(`Starte Aufgabe: ${task.title}`);

      try {
        const work = await executeTask(db.raw, goalId, task, provider, abortController, {
          calls,
          tokens,
          log,
          workspaceRoot,
        });
        calls += work.calls;
        tokens += work.tokens;
        const result: TaskResult = {
          success: true,
          output: work.output.slice(0, MAX_TASK_OUTPUT_CHARS),
          artifacts: [],
          costCents: Math.max(0, Math.ceil((provider.getMonthlyEstimate() - spendBeforeTask) * 100)),
          duration: Date.now() - taskStartedAt,
        };
        completeTask(db.raw, task.id, result);
        audit("local_audit", JSON.stringify({ event: "task_completed", taskId: task.id, output: result.output }), task.id, work.tokens);
        log(`Abgeschlossen: ${task.title}`);
      } catch (error) {
        calls += (error as { providerCalls?: number }).providerCalls ?? 0;
        tokens += (error as { tokensCharged?: number }).tokensCharged ?? 0;
        if (abortController.signal.aborted || isRunLimitError(error)) {
          updateTaskStatus(db.raw, task.id, "pending");
          stoppedReason = abortController.signal.aborted
            ? "Stopped by user or maximum run duration; current task is resumable."
            : safeErrorMessage(error);
          audit("local_audit", JSON.stringify({ event: "run_paused", taskId: task.id, reason: stoppedReason }), task.id);
          break;
        }
        const message = safeErrorMessage(error);
        failTask(db.raw, task.id, message, true);
        audit("local_audit", JSON.stringify({ event: "task_error", taskId: task.id, error: message }), task.id);
        log(`Aufgabe fehlgeschlagen; ein begrenzter Wiederholungsversuch ist möglich: ${message}`);
      }
    }

    const currentEstimatedSpend = provider.getMonthlyEstimate();
    if (currentEstimatedSpend >= apiCostCheckpoint && getProjectForLocalGoal(db.raw, goalId)) {
      recordEstimatedLocalApiCostForGoal(db.raw, goalId, currentEstimatedSpend - apiCostCheckpoint);
      apiCostCheckpoint = currentEstimatedSpend;
    }
    if (abortController.signal.aborted && stoppedReason === "No runnable tasks remain.") {
      stoppedReason = "Stopped by user or maximum local run duration; resume the saved goal to continue.";
    }
    const progress = getGoalProgress(db.raw, goalId);
    if (progress.total > 0 && progress.completed === progress.total) finalizeLocalGoalProject(db.raw, goalId);
    const goal = getGoalById(db.raw, goalId);
    if (goal?.status === "active" && !(progress.total > 0 && progress.completed === progress.total) && progress.failed === 0) {
      updateGoalStatus(db.raw, goalId, "paused");
    }
    const finalGoal = getGoalById(db.raw, goalId);
    audit("local_audit", JSON.stringify({
      event: "run_stopped",
      reason: stoppedReason,
      providerCalls: calls,
      tokensChargedOrEstimated: tokens,
      monthlyEstimatedSpendUsd: provider.getMonthlyEstimate(),
    }));
    log(`Lauf beendet: ${stoppedReason}`);
    return {
      goalId,
      status: finalGoal?.status ?? "unknown",
      completedTasks: progress.completed,
      totalTasks: progress.total,
      providerCalls: calls,
      tokensChargedOrEstimated: tokens,
      monthlyEstimatedSpendUsd: provider.getMonthlyEstimate(),
      stoppedReason,
    };
  } catch (error) {
    if (goalId) {
      const goal = getGoalById(db.raw, goalId);
      if (goal?.status === "active") updateGoalStatus(db.raw, goalId, "paused");
      audit("local_audit", JSON.stringify({ event: "run_paused", error: safeErrorMessage(error) }));
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", forwardAbort);
    db.close();
  }
}

async function executeTask(
  db: ReturnType<typeof createDatabase>["raw"],
  goalId: string,
  task: TaskNode,
  provider: LocalProvider,
  abortController: AbortController,
  runState: { calls: number; tokens: number; log: (message: string) => void; workspaceRoot?: string },
): Promise<WorkResult> {
  const stored = getEventsByGoal(db, goalId, TASK_HISTORY_LIMIT)
    .filter((event) => event.taskId === task.id && event.type === "local_message")
    .map((event) => parseStoredMessage(event.content))
    .filter((message): message is ChatCompletionMessageParam => message !== null)
    .slice(-MAX_STORED_MESSAGES);
  const userPrompt = buildTaskPrompt(db, goalId, task);
  const messages: ChatCompletionMessageParam[] = [
    { role: "system", content: TASK_SYSTEM_PROMPT },
    ...stored,
  ];
  if (stored.length === 0) {
    const initial: ChatCompletionMessageParam = { role: "user", content: userPrompt };
    messages.push(initial);
    persistMessage(db, goalId, task.id, initial);
  }

  let taskCalls = 0;
  let taskTokens = 0;
  let output = "";
  for (let round = 0; round < LOCAL_AUTONOMOUS_LIMITS.maxToolRoundsPerTask; round++) {
    assertCanCall(abortController.signal, runState.calls + taskCalls, runState.tokens + taskTokens);
    const requestTokensRemaining = LOCAL_AUTONOMOUS_LIMITS.maxRunTokens - runState.tokens - taskTokens;
    taskCalls++;
    try {
      const reply = await provider.complete(messages, LOCAL_AUTONOMOUS_TOOLS, {
        maxOutputTokens: LOCAL_AUTONOMOUS_LIMITS.maxOutputTokensPerCall,
        remainingRunTokens: requestTokensRemaining,
        signal: abortController.signal,
      });
      taskTokens += reply.tokensChargedToRun;
      const choice = reply.completion.choices[0];
      if (!choice) throw new Error("Provider returned no completion.");
      const assistantMessage: ChatCompletionMessageParam = {
        role: "assistant",
        content: choice.message.content,
        tool_calls: (choice.message.tool_calls ?? []).filter((call) => call.type === "function").map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.function.name, arguments: call.function.arguments },
        })),
      };
      messages.push(assistantMessage);
      persistMessage(db, goalId, task.id, assistantMessage, reply.tokensChargedToRun);
      const toolCalls = (choice.message.tool_calls ?? []).filter((call) => call.type === "function");
      if (toolCalls.length === 0) {
        output = typeof choice.message.content === "string" ? choice.message.content : "(no text response)";
        return { output, calls: taskCalls, tokens: taskTokens };
      }
      for (const [index, call] of toolCalls.entries()) {
        const result = index < LOCAL_AUTONOMOUS_LIMITS.maxToolCallsPerRound
          ? await executeAutonomousLocalTool(call.function.name, call.function.arguments, {
              db,
              goalId,
              workspaceRoot: runState.workspaceRoot ?? path.resolve(process.cwd(), "workspace"),
            })
          : "Per response, only three local tool calls are allowed.";
        const toolMessage: ChatCompletionMessageParam = { role: "tool", tool_call_id: call.id, content: result };
        messages.push(toolMessage);
        persistMessage(db, goalId, task.id, toolMessage);
      }
    } catch (error) {
      (error as { providerCalls?: number }).providerCalls = taskCalls;
      (error as { tokensCharged?: number }).tokensCharged = taskTokens;
      throw error;
    }
  }
  runState.log(`Aufgabe erreichte das lokale Werkzeugrundenlimit (${LOCAL_AUTONOMOUS_LIMITS.maxToolRoundsPerTask}).`);
  return { output: output || "Stopped at the configured local tool-round limit.", calls: taskCalls, tokens: taskTokens };
}

async function executeAutonomousLocalTool(
  name: string,
  rawArguments: string,
  context: { db: ReturnType<typeof createDatabase>["raw"]; goalId: string; workspaceRoot: string },
): Promise<string> {
  if (LOCAL_WORKSPACE_TOOLS.some((tool) => tool.type === "function" && tool.function.name === name)) {
    return executeLocalFilesystemTool(name, rawArguments, context.workspaceRoot);
  }
  if (LOCAL_WEB_TOOLS.some((tool) => tool.type === "function" && tool.function.name === name)) {
    return executeLocalWebTool(name, rawArguments);
  }
  if (LOCAL_ECONOMY_TOOLS.some((tool) => tool.type === "function" && tool.function.name === name)) {
    return executeLocalEconomyTool(name, rawArguments, context.db, context.workspaceRoot, context.goalId);
  }
  if (LOCAL_REPLICATION_TOOLS.some((tool) => tool.type === "function" && tool.function.name === name)) {
    return executeLocalReplicationTool(name, rawArguments, context.db, context.workspaceRoot);
  }
  if (LOCAL_SELF_MOD_TOOLS.some((tool) => tool.type === "function" && tool.function.name === name)) {
    return executeLocalSelfModTool(name, rawArguments, context.db, context.workspaceRoot);
  }
  return executeLocalTool(name, rawArguments);
}

function buildTaskPrompt(db: ReturnType<typeof createDatabase>["raw"], goalId: string, task: TaskNode): string {
  const goal = getGoalById(db, goalId);
  const allTasks = getTasksByGoal(db, goalId);
  const dependencyIds = new Set(task.dependencies);
  const completedDependencies = allTasks
    .filter((item) => dependencyIds.has(item.id) && item.status === "completed")
    .map((item) => {
      const result = item.result as Partial<TaskResult> | null;
      return `${item.title}: ${(typeof result?.output === "string" ? result.output : "").slice(0, 1_500)}`;
    });
  return [
    `Overall goal: ${goal?.title ?? "(unknown)"}`,
    `Goal details: ${goal?.description ?? ""}`,
    `Current task: ${task.title}`,
    `Task instructions: ${task.description}`,
    completedDependencies.length ? `Completed prerequisite results:\n${completedDependencies.join("\n")}` : "",
    "Use web_get only for public read-only research. Use project tools to track digital-product work and the ledger tools for evidence-based balances. Create artifacts only under workspace/, link them to the project, and finish completed product work as ready_for_review. Revenue recording, publishing, payments, shell commands, and Conway are unavailable; child-agent creation is allowed only when the code-enforced SQLite success gate passes.",
    "Child agents have no recursive replication, a hard maximum of three active agents, reserved budgets, and at most five queued/finished text-only steps. A child step writes a new inert result file in that agent's isolated workspace and never executes content. Self-modification only records inert proposals under workspace/proposals; protected targets are rejected and proposals are never applied.",
    "Work only with local arithmetic/time, bounded workspace files, safe public GET research, and the listed project, ledger, child-agent, and proposal tools. Return a concise result or explain what cannot be completed with these tools.",
  ].filter(Boolean).join("\n\n");
}

function persistMessage(
  db: ReturnType<typeof createDatabase>["raw"],
  goalId: string,
  taskId: string,
  message: ChatCompletionMessageParam,
  tokens = 0,
): void {
  const content = JSON.stringify(message);
  insertEvent(db, {
    type: "local_message",
    agentAddress: LOCAL_AGENT_ADDRESS,
    goalId,
    taskId,
    content,
    tokenCount: tokens || Math.ceil(Buffer.byteLength(content, "utf8") / 4),
  });
}

function parseStoredMessage(content: string): ChatCompletionMessageParam | null {
  try {
    const value = JSON.parse(content) as Record<string, unknown>;
    if (value.role === "user" && typeof value.content === "string") return value as unknown as ChatCompletionMessageParam;
    if (value.role === "assistant" && (typeof value.content === "string" || value.content === null)) return value as unknown as ChatCompletionMessageParam;
    if (value.role === "tool" && typeof value.tool_call_id === "string" && typeof value.content === "string") return value as unknown as ChatCompletionMessageParam;
  } catch { /* malformed audit entries are skipped, never executed */ }
  return null;
}

function parseTaskPlan(raw: string): PlannedTask[] {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let parsed: unknown;
  try { parsed = JSON.parse(text); }
  catch { throw new Error("Planner response was not valid JSON; no task execution started."); }
  const items = parsed && typeof parsed === "object" ? (parsed as { tasks?: unknown }).tasks : undefined;
  if (!Array.isArray(items) || items.length < 1 || items.length > LOCAL_AUTONOMOUS_LIMITS.maxTasksPerGoal) {
    throw new Error(`Planner must return between 1 and ${LOCAL_AUTONOMOUS_LIMITS.maxTasksPerGoal} tasks.`);
  }
  const tasks = items.map((item, index): PlannedTask => {
    if (!item || typeof item !== "object") throw new Error(`Plan task ${index + 1} is invalid.`);
    const candidate = item as Record<string, unknown>;
    if (typeof candidate.title !== "string" || typeof candidate.description !== "string") {
      throw new Error(`Plan task ${index + 1} must have a title and description.`);
    }
    const title = candidate.title.trim().slice(0, 120);
    const description = candidate.description.trim().slice(0, 1_000);
    if (!title || !description) throw new Error(`Plan task ${index + 1} is empty.`);
    const rawDeps = candidate.dependsOn ?? [];
    if (!Array.isArray(rawDeps) || rawDeps.some((entry) => !Number.isInteger(entry))) {
      throw new Error(`Plan task ${index + 1} has invalid dependencies.`);
    }
    const dependsOn = [...new Set(rawDeps as number[])];
    if (dependsOn.some((dep) => dep < 0 || dep >= items.length || dep === index)) {
      throw new Error(`Plan task ${index + 1} references an invalid dependency.`);
    }
    const priority = candidate.priority === undefined ? 50 : candidate.priority;
    if (typeof priority !== "number" || !Number.isInteger(priority) || priority < 0 || priority > 100) {
      throw new Error(`Plan task ${index + 1} priority must be an integer in [0,100].`);
    }
    return { title, description, dependsOn, priority };
  });
  if (new Set(tasks.map((task) => task.title.toLocaleLowerCase())).size !== tasks.length) {
    throw new Error("Plan task titles must be unique.");
  }
  // Existing task graph validation performs cycle detection and verifies resolved dependencies.
  return tasks;
}

function assertCanCall(signal: AbortSignal, calls: number, tokens: number): void {
  if (signal.aborted) throw new Error("Run was stopped.");
  if (calls >= LOCAL_AUTONOMOUS_LIMITS.maxProviderCalls) {
    throw new Error("Maximum local provider-call count reached; resume the saved goal to continue.");
  }
  if (tokens >= LOCAL_AUTONOMOUS_LIMITS.maxRunTokens - 256) {
    throw new Error("Maximum local run token allowance reached; resume the saved goal to continue.");
  }
}

function isRunLimitError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : "";
  return message.includes("Maximum local") || message.includes("per-run token allowance") ||
    message.includes("Local estimated usage limit reached") || message.includes("Local budget or per-run");
}

function safeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  const status = (error as { status?: unknown })?.status;
  if (typeof status === "number") return `Provider request failed (HTTP ${status}).`;
  if (/Maximum local|per-run token allowance|Local estimated usage limit|Local budget or per-run/i.test(message)) {
    return message.slice(0, 300);
  }
  return "Provider or local task failed; sensitive error details were omitted.";
}
