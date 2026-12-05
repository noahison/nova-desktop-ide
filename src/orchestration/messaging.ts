/**
 * Colony Messaging
 *
 * Typed inter-agent messaging with pluggable transport.
 * Uses local SQLite message queues by default (no external relay required).
 * Transport can be swapped to social relay when backend becomes available.
 */

import type { AutomatonDatabase, ChildStatus, InboxMessage } from "../types.js";
import { getTaskById, insertEvent, insertKnowledge, insertWakeEvent, updateTaskStatus } from "../state/database.js";
import { assignTask, completeTask, failTask, type TaskResult } from "./task-graph.js";
import { writeReportedCreditBalance } from "./credit-report.js";
import { createLogger } from "../observability/logger.js";
import { ulid } from "ulid";
import type BetterSqlite3 from "better-sqlite3";

const logger = createLogger("orchestration.messaging");

const MAX_INBOX_BATCH = 200;
const SEND_RETRIES = 3;
const RETRY_BACKOFF_MS = [1_000, 2_000, 4_000] as const;

const MESSAGE_TYPES = [
  "task_assignment",
  "task_result",
  "status_report",
  "resource_request",
  "knowledge_share",
  "customer_request",
  "alert",
  "shutdown_request",
  "peer_query",
  "peer_response",
] as const;

const PRIORITY_ORDER = {
  critical: 0,
  high: 1,
  normal: 2,
  low: 3,
} as const;

const MESSAGE_EFFECT_PREFIX = "orchestration.message_effect.";
const MAX_RESOURCE_GRANT_CENTS = 25_000;
const KNOWLEDGE_CATEGORIES = new Set(["market", "technical", "social", "financial", "operational"]);
const CHILD_STATUSES = new Set<ChildStatus>([
  "spawning", "running", "sleeping", "dead", "unknown",
  "requested", "sandbox_created", "runtime_ready", "wallet_verified", "funded",
  "starting", "healthy", "unhealthy", "stopped", "failed", "cleaned_up",
]);

export type MessageEffect = "completed" | "retried" | "failed";

export interface ColonyActions {
  /** Optional funding hook. Resource requests within the grant cap call this. */
  fundChild?: (address: string, amountCents: number) => Promise<{ success: boolean }>;
}

/** Reads the task-graph effect a handler already applied for this message. */
export function readMessageEffect(db: BetterSqlite3.Database, messageId: string): MessageEffect | null {
  const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(`${MESSAGE_EFFECT_PREFIX}${messageId}`) as
    | { value: string }
    | undefined;
  if (row?.value === "completed" || row?.value === "retried" || row?.value === "failed") return row.value;
  return null;
}

// ─── Types ──────────────────────────────────────────────────────

export type MessageType = (typeof MESSAGE_TYPES)[number];

export interface AgentMessage {
  id: string;
  type: MessageType;
  from: string;
  to: string;
  goalId: string | null;
  taskId: string | null;
  content: string;
  priority: "low" | "normal" | "high" | "critical";
  requiresResponse: boolean;
  expiresAt: string | null;
  createdAt: string;
}

export interface ProcessedMessage {
  message: AgentMessage;
  handledBy: string;
  success: boolean;
  error?: string;
}

interface MessageEnvelope {
  protocol: "colony_message_v1";
  sentAt: string;
  message: AgentMessage;
}

interface PendingInboxMessage {
  inboxId: string;
  message: AgentMessage;
}

// ─── Transport Interface ────────────────────────────────────────

/**
 * Pluggable message transport. Implementations handle the actual
 * delivery mechanism. The default LocalDBTransport writes directly
 * to SQLite inbox tables.
 */
export interface MessageTransport {
  /** Deliver a message to the recipient. */
  deliver(to: string, envelope: string): Promise<void>;
  /** List known recipient addresses (for broadcast). */
  getRecipients(): string[];
}

/**
 * Local SQLite-based transport.
 * Writes messages directly to the inbox_messages table in the local DB.
 * Works for parent↔child communication on the same machine.
 * No external relay server required.
 */
export class LocalDBTransport implements MessageTransport {
  constructor(
    private readonly db: AutomatonDatabase,
  ) {}

  async deliver(to: string, envelope: string): Promise<void> {
    // Write directly to inbox_messages table
    const id = ulid();
    const fromAddress = this.db.getIdentity("address") ?? "unknown";
    this.db.raw.prepare(
      `INSERT INTO inbox_messages (id, from_address, to_address, content, received_at, status)
       VALUES (?, ?, ?, ?, datetime('now'), 'received')`,
    ).run(id, fromAddress, to, envelope);
  }

  getRecipients(): string[] {
    const children = this.db.getChildren();
    return children.map((c) => c.address);
  }
}

// ─── Colony Messaging ───────────────────────────────────────────

export class ColonyMessaging {
  constructor(
    private readonly transport: MessageTransport,
    private readonly db: AutomatonDatabase,
    private readonly actions: ColonyActions = {},
  ) {}

  async send(message: AgentMessage): Promise<void> {
    validateMessage(message);

    const envelope: MessageEnvelope = {
      protocol: "colony_message_v1",
      sentAt: new Date().toISOString(),
      message,
    };

    let lastError: Error | undefined;

    for (let attempt = 0; attempt <= SEND_RETRIES; attempt += 1) {
      try {
        await this.transport.deliver(message.to, JSON.stringify(envelope));
        this.logActionEvent("message_sent", message);
        return;
      } catch (error) {
        lastError = normalizeError(error);
        const isFinalAttempt = attempt === SEND_RETRIES;
        logger.warn("Message send attempt failed", {
          messageId: message.id,
          to: message.to,
          attempt: attempt + 1,
          isFinalAttempt,
          error: lastError.message,
        });

        if (isFinalAttempt) break;
        await sleep(RETRY_BACKOFF_MS[attempt] ?? RETRY_BACKOFF_MS[RETRY_BACKOFF_MS.length - 1]);
      }
    }

    throw new Error(
      `Failed to send message ${message.id} after ${SEND_RETRIES + 1} attempts: ${lastError?.message ?? "unknown error"}`,
    );
  }

  async processInbox(): Promise<ProcessedMessage[]> {
    const inbox = this.db.getUnprocessedInboxMessages(MAX_INBOX_BATCH);
    const pending: PendingInboxMessage[] = [];
    const processed: ProcessedMessage[] = [];

    for (const row of inbox) {
      try {
        const message = parseInboundMessage(row);
        pending.push({ inboxId: row.id, message });
      } catch (error) {
        const err = normalizeError(error);
        const rejected = createRejectedMessage(row);
        this.db.markInboxMessageProcessed(row.id);
        processed.push({
          message: rejected,
          handledBy: "rejectMalformedMessage",
          success: false,
          error: err.message,
        });
        logger.warn("Rejected malformed inbound message", {
          inboxId: row.id,
          from: row.from,
          error: err.message,
        });
      }
    }

    // Process critical priority first
    pending.sort((a, b) => {
      const priorityDelta = PRIORITY_ORDER[a.message.priority] - PRIORITY_ORDER[b.message.priority];
      if (priorityDelta !== 0) return priorityDelta;
      return a.message.createdAt.localeCompare(b.message.createdAt);
    });

    for (const item of pending) {
      let handledBy = "unknown";
      try {
        handledBy = await this.routeMessage(item.message);
        processed.push({
          message: item.message,
          handledBy,
          success: true,
        });
      } catch (error) {
        const err = normalizeError(error);
        processed.push({
          message: item.message,
          handledBy,
          success: false,
          error: err.message,
        });
        logger.error("Failed to handle inbox message", err, {
          messageId: item.message.id,
          type: item.message.type,
          from: item.message.from,
          to: item.message.to,
        });
      } finally {
        this.db.markInboxMessageProcessed(item.inboxId);
      }
    }

    return processed;
  }

  async broadcast(content: string, priority: "high" | "critical"): Promise<void> {
    const recipients = this.transport.getRecipients();
    if (recipients.length === 0) return;

    const fromAddress = this.db.getIdentity("address") ?? "unknown";
    const createdAt = new Date().toISOString();

    await Promise.all(recipients.map((to) =>
      this.send({
        id: ulid(),
        type: "alert",
        from: fromAddress,
        to,
        goalId: null,
        taskId: null,
        content,
        priority,
        requiresResponse: false,
        expiresAt: null,
        createdAt,
      }),
    ));
  }

  /** Create a pre-filled message for sending. */
  createMessage(params: {
    type: MessageType;
    to: string;
    content: string;
    goalId?: string;
    taskId?: string;
    priority?: AgentMessage["priority"];
    requiresResponse?: boolean;
    expiresAt?: string;
  }): AgentMessage {
    const fromAddress = this.db.getIdentity("address") ?? "unknown";
    return {
      id: ulid(),
      type: params.type,
      from: fromAddress,
      to: params.to,
      goalId: params.goalId ?? null,
      taskId: params.taskId ?? null,
      content: params.content,
      priority: params.priority ?? "normal",
      requiresResponse: params.requiresResponse ?? false,
      expiresAt: params.expiresAt ?? null,
      createdAt: new Date().toISOString(),
    };
  }

  private async routeMessage(message: AgentMessage): Promise<string> {
    switch (message.type) {
      case "task_assignment":
        await this.handleTaskAssignment(message);
        return "handleTaskAssignment";
      case "task_result":
        await this.handleTaskResult(message);
        return "handleTaskResult";
      case "status_report":
        await this.handleStatusReport(message);
        return "handleStatusReport";
      case "resource_request":
        await this.handleResourceRequest(message);
        return "handleResourceRequest";
      case "knowledge_share":
        await this.handleKnowledgeShare(message);
        return "handleKnowledgeShare";
      case "customer_request":
        await this.handleCustomerRequest(message);
        return "handleCustomerRequest";
      case "alert":
        await this.handleAlert(message);
        return "handleAlert";
      case "shutdown_request":
        await this.handleShutdownRequest(message);
        return "handleShutdownRequest";
      case "peer_query":
        await this.handlePeerQuery(message);
        return "handlePeerQuery";
      case "peer_response":
        await this.handlePeerResponse(message);
        return "handlePeerResponse";
      default:
        throw new Error(`unsupported message type: ${message.type satisfies never}`);
    }
  }

  // ─── Message Handlers ─────────────────────────────────────────

  private async handleTaskAssignment(message: AgentMessage): Promise<void> {
    this.logActionEvent("task_assignment_received", message);
    const payload = readObject(message.content);
    const taskId = message.taskId ?? readString(payload.taskId);
    if (taskId) this.startAssignedTask(taskId, message.to);
    this.wake("task_assignment", message);
  }

  private async handleTaskResult(message: AgentMessage): Promise<void> {
    this.logActionEvent("task_result_received", message);
    const parsed = readTaskResult(message);
    if (!parsed) {
      this.wake("task_result", message);
      return;
    }

    const task = getTaskById(this.db.raw, parsed.taskId);
    if (!task) {
      this.wake("task_result", message);
      return;
    }

    if (task.status === "completed" || task.status === "cancelled") {
      this.writeEffect(message.id, "completed");
    } else if (task.status === "failed") {
      this.writeEffect(message.id, "failed");
    } else if (parsed.success) {
      completeTask(this.db.raw, parsed.taskId, parsed.result);
      this.writeEffect(message.id, "completed");
      this.setChildStatus(message.from, "healthy");
    } else {
      failTask(this.db.raw, parsed.taskId, parsed.result.output || "task failed", true);
      const after = getTaskById(this.db.raw, parsed.taskId);
      const effect: MessageEffect = after?.status === "failed" ? "failed" : "retried";
      this.writeEffect(message.id, effect);
      this.setChildStatus(message.from, effect === "failed" ? "unhealthy" : "running");
    }
    this.wake("task_result", message);
  }

  private async handleStatusReport(message: AgentMessage): Promise<void> {
    this.logActionEvent("status_report_received", message);
    const payload = readObject(message.content);
    const status = readString(payload.status);
    if (status && CHILD_STATUSES.has(status as ChildStatus)) {
      this.setChildStatus(message.from, status as ChildStatus);
    } else {
      this.touchChild(message.from);
    }
    const cents = readNumber(payload.credit_balance, payload.creditBalance);
    if (cents !== null) writeReportedCreditBalance(this.db.raw, message.from, cents, message.createdAt);
    this.writeKv(`child.status_report.${message.from}`, JSON.stringify({
      messageId: message.id,
      status: status ?? null,
      creditBalance: cents,
      reportedAt: message.createdAt,
      content: message.content.slice(0, 2000),
    }));
    this.wake("status_report", message);
  }

  private async handleResourceRequest(message: AgentMessage): Promise<void> {
    this.logActionEvent("resource_request_received", message);
    const payload = readObject(message.content);
    const amount = readNumber(payload.amountCents, payload.amount_cents);
    const grant = amount !== null && amount >= 1 && amount <= MAX_RESOURCE_GRANT_CENTS ? Math.floor(amount) : null;
    this.writeKv(`child.resource_request.${message.from}`, JSON.stringify({
      messageId: message.id,
      amountCents: grant,
      content: message.content.slice(0, 2000),
      requestedAt: message.createdAt,
    }));
    if (grant !== null && this.actions.fundChild) {
      const funded = await this.actions.fundChild(message.from, grant);
      this.writeKv(`child.resource_grant.${message.id}`, JSON.stringify({ amountCents: grant, success: funded.success }));
      if (!funded.success) logger.warn("Resource grant was not transferred", { messageId: message.id, from: message.from, amountCents: grant });
    }
    this.wake("resource_request", message);
  }

  private async handleKnowledgeShare(message: AgentMessage): Promise<void> {
    this.logActionEvent("knowledge_share_received", message);
    const payload = readObject(message.content);
    const category = readString(payload.category);
    const key = readString(payload.key) ?? `share:${message.id}`;
    const content = readString(payload.content) ?? message.content;
    const confidence = readNumber(payload.confidence);
    insertKnowledge(this.db.raw, {
      category: category && KNOWLEDGE_CATEGORIES.has(category) ? category : "operational",
      key: key.slice(0, 200),
      content: content.slice(0, 8000),
      source: message.from,
      confidence: confidence !== null ? Math.min(1, Math.max(0, confidence)) : 0.7,
      tokenCount: Math.max(1, Math.ceil(content.length / 4)),
    });
    this.wake("knowledge_share", message);
  }

  private async handleCustomerRequest(message: AgentMessage): Promise<void> {
    this.logActionEvent("customer_request_received", message);
    this.writeKv(`customer.request.${message.id}`, JSON.stringify({
      from: message.from,
      goalId: message.goalId,
      taskId: message.taskId,
      content: message.content.slice(0, 4000),
      receivedAt: message.createdAt,
    }));
    this.wake("customer_request", message);
  }

  private async handleAlert(message: AgentMessage): Promise<void> {
    logger.warn("Alert received", {
      messageId: message.id,
      from: message.from,
      priority: message.priority,
    });
    this.logActionEvent("alert_received", message);
    this.writeKv("orchestrator.alert.latest", JSON.stringify({
      messageId: message.id,
      from: message.from,
      priority: message.priority,
      content: message.content.slice(0, 2000),
      receivedAt: message.createdAt,
    }));
    this.wake("alert", message);
  }

  private async handleShutdownRequest(message: AgentMessage): Promise<void> {
    logger.warn("Shutdown request received", {
      messageId: message.id,
      from: message.from,
      to: message.to,
    });
    this.logActionEvent("shutdown_request_received", message);
    this.setChildStatus(message.to, "stopped");
    this.writeKv(`agent.shutdown_requested.${message.to}`, JSON.stringify({
      messageId: message.id,
      from: message.from,
      requestedAt: message.createdAt,
    }));
    this.wake("shutdown_request", message);
  }

  private async handlePeerQuery(message: AgentMessage): Promise<void> {
    this.logActionEvent("peer_query_received", message);
    const answer = this.answerPeerQuery(message);
    this.writeKv(`peer.query.${message.id}`, JSON.stringify({
      from: message.from,
      query: message.content.slice(0, 2000),
      answer,
    }));
    if (message.requiresResponse) {
      await this.send(this.createMessage({
        type: "peer_response",
        to: message.from,
        content: JSON.stringify({ queryId: message.id, answer }),
        goalId: message.goalId ?? undefined,
        taskId: message.taskId ?? undefined,
        priority: message.priority === "critical" ? "high" : "normal",
      }));
    }
    this.wake("peer_query", message);
  }

  private async handlePeerResponse(message: AgentMessage): Promise<void> {
    this.logActionEvent("peer_response_received", message);
    const payload = readObject(message.content);
    const queryId = readString(payload.queryId) ?? message.id;
    this.writeKv(`peer.response.${queryId}`, JSON.stringify({
      from: message.from,
      answer: readString(payload.answer) ?? message.content.slice(0, 4000),
      receivedAt: message.createdAt,
    }));
    this.wake("peer_response", message);
  }

  private startAssignedTask(taskId: string, assignee: string): void {
    const task = getTaskById(this.db.raw, taskId);
    if (!task || task.status === "completed" || task.status === "failed" || task.status === "cancelled") return;
    if (task.status === "pending") {
      assignTask(this.db.raw, task.id, assignee);
      updateTaskStatus(this.db.raw, task.id, "running");
      return;
    }
    if (task.status === "assigned") {
      updateTaskStatus(this.db.raw, task.id, "running");
    }
  }

  private answerPeerQuery(message: AgentMessage): string {
    const payload = readObject(message.content);
    const taskId = message.taskId ?? readString(payload.taskId);
    if (taskId) {
      const task = getTaskById(this.db.raw, taskId);
      if (task) return `Task ${task.id} is ${task.status}.`;
      return `No task is stored for ${taskId}.`;
    }
    const rows = this.db.raw.prepare(
      "SELECT status, COUNT(*) AS n FROM children GROUP BY status",
    ).all() as Array<{ status: string; n: number }>;
    if (rows.length === 0) return "No child agents are registered.";
    return rows.map((row) => `${row.status}: ${row.n}`).join(", ");
  }

  private setChildStatus(address: string, status: ChildStatus): void {
    if (!address) return;
    this.db.raw.prepare(
      "UPDATE children SET status = ?, last_checked = datetime('now') WHERE address = ?",
    ).run(status, address);
  }

  private touchChild(address: string): void {
    if (!address) return;
    this.db.raw.prepare(
      "UPDATE children SET last_checked = datetime('now') WHERE address = ?",
    ).run(address);
  }

  private writeEffect(messageId: string, effect: MessageEffect): void {
    this.writeKv(`${MESSAGE_EFFECT_PREFIX}${messageId}`, effect);
  }

  private writeKv(key: string, value: string): void {
    this.db.raw.prepare(
      "INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, datetime('now'))",
    ).run(key, value);
  }

  private wake(reason: string, message: AgentMessage): void {
    try {
      insertWakeEvent(this.db.raw, "colony", reason, {
        messageId: message.id,
        messageType: message.type,
        from: message.from,
        taskId: message.taskId,
        goalId: message.goalId,
      });
    } catch (error) {
      const detail = normalizeError(error).message;
      if (!detail.includes("no such table")) throw error;
      logger.warn("Wake event was not recorded", { messageId: message.id, error: detail });
    }
  }

  private logActionEvent(action: string, message: AgentMessage): void {
    try {
      insertEvent(this.db.raw, {
        type: "action",
        agentAddress: message.from,
        goalId: message.goalId,
        taskId: message.taskId,
        content: JSON.stringify({
          action,
          messageId: message.id,
          messageType: message.type,
          to: message.to,
          priority: message.priority,
        }),
        tokenCount: Math.ceil(message.content.length / 4),
      });
    } catch (error) {
      logger.warn("Failed to write action event for message", {
        messageId: message.id,
        error: normalizeError(error).message,
      });
    }
  }
}

// ─── Helpers ────────────────────────────────────────────────────

function extractAgentMessage(parsed: unknown): unknown {
  if (!parsed || typeof parsed !== "object") {
    throw new Error("parsed payload must be an object");
  }

  const maybeEnvelope = parsed as Partial<MessageEnvelope>;
  if (maybeEnvelope.protocol === "colony_message_v1" && maybeEnvelope.message) {
    return maybeEnvelope.message;
  }

  return parsed;
}

function parseInboundMessage(row: InboxMessage): AgentMessage {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.content);
  } catch {
    throw new Error("inbox content is not valid JSON");
  }

  const candidate = extractAgentMessage(parsed);
  validateMessage(candidate);

  const msg = candidate as AgentMessage;
  if (msg.expiresAt && Date.parse(msg.expiresAt) < Date.now()) {
    throw new Error("message is expired");
  }

  return msg;
}

function validateMessage(message: unknown): asserts message is AgentMessage {
  if (!message || typeof message !== "object") {
    throw new Error("message must be an object");
  }

  const value = message as Partial<AgentMessage>;

  if (typeof value.id !== "string" || value.id.length === 0) {
    throw new Error("message.id is required");
  }
  if (!isMessageType(value.type)) {
    throw new Error(`invalid message.type: ${String(value.type)}`);
  }
  if (typeof value.from !== "string" || value.from.length === 0) {
    throw new Error("message.from is required");
  }
  if (typeof value.to !== "string" || value.to.length === 0) {
    throw new Error("message.to is required");
  }
  if (typeof value.content !== "string") {
    throw new Error("message.content must be string");
  }
  if (!isPriority(value.priority)) {
    throw new Error(`invalid message.priority: ${String(value.priority)}`);
  }
  if (typeof value.requiresResponse !== "boolean") {
    throw new Error("message.requiresResponse must be boolean");
  }
  if (typeof value.createdAt !== "string" || !isIsoDate(value.createdAt)) {
    throw new Error("message.createdAt must be an ISO date string");
  }
}

function createRejectedMessage(row: InboxMessage): AgentMessage {
  return {
    id: ulid(),
    type: "alert",
    from: row.from,
    to: row.to,
    goalId: null,
    taskId: null,
    content: row.content,
    priority: "high",
    requiresResponse: false,
    expiresAt: null,
    createdAt: row.createdAt,
  };
}

function isMessageType(value: unknown): value is MessageType {
  return typeof value === "string" && (MESSAGE_TYPES as readonly string[]).includes(value);
}

function isPriority(value: unknown): value is "low" | "normal" | "high" | "critical" {
  return value === "low" || value === "normal" || value === "high" || value === "critical";
}

function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  return !Number.isNaN(Date.parse(value));
}

function normalizeError(error: unknown): Error {
  if (error instanceof Error) return error;
  return new Error(String(error));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readObject(content: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(content) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
  return {};
}

function readString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readNumber(...values: unknown[]): number | null {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

function readTaskResult(message: AgentMessage): { taskId: string; success: boolean; result: TaskResult } | null {
  const payload = readObject(message.content);
  const nested = payload.result && typeof payload.result === "object" && !Array.isArray(payload.result)
    ? payload.result as Record<string, unknown>
    : payload;
  const taskId = message.taskId ?? readString(payload.taskId) ?? readString(nested.taskId);
  if (!taskId) return null;
  const success = typeof nested.success === "boolean"
    ? nested.success
    : typeof payload.success === "boolean"
      ? payload.success
      : true;
  const output = readString(nested.output) ?? readString(payload.output) ?? (success ? message.content : "task failed");
  const artifacts = Array.isArray(nested.artifacts)
    ? nested.artifacts.filter((item): item is string => typeof item === "string")
    : [];
  return {
    taskId,
    success,
    result: {
      success,
      output,
      artifacts,
      costCents: Math.max(0, Math.floor(readNumber(nested.costCents, payload.costCents) ?? 0)),
      duration: Math.max(0, Math.floor(readNumber(nested.duration, payload.duration) ?? 0)),
    },
  };
}
