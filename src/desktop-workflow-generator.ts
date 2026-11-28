/** Turns a natural-language routine into a studio graph. It never starts a run or enables a schedule. */

export const INCOMPLETE_WORKFLOW_MESSAGE = "Die KI-Antwort enthielt keinen vollständigen Workflow. Bitte formuliere die Routine genauer.";

export class WorkflowPlanError extends Error {
  constructor(message = INCOMPLETE_WORKFLOW_MESSAGE) {
    super(message);
    this.name = "WorkflowPlanError";
  }
}

const KINDS = ["trigger", "llm", "filter", "store", "delay", "output"] as const;
export type WorkflowKind = (typeof KINDS)[number];
export type WorkflowSchedule = { interval: "hourly" | "daily"; dailyTime: string; input: string; enabled: false };
export type WorkflowStep = { taskType: WorkflowKind; title: string; instruction: string; inputFrom: number | null };
export type WorkflowPlan = { title: string; description: string; steps: WorkflowStep[]; schedule: WorkflowSchedule | null };
export type WorkflowNode = { id: string; kind: WorkflowKind; type: WorkflowKind; title: string; x: number; y: number; config: Record<string, string> };
export type WorkflowGraph = { description: string; nodes: WorkflowNode[]; edges: { source: string; target: string }[] };
export type BuiltWorkflow = { name: string; description: string; graph: WorkflowGraph; schedule: WorkflowSchedule | null };

const KIND_ALIASES: Record<string, WorkflowKind> = {
  trigger: "trigger", start: "trigger", manual: "trigger",
  llm: "llm", ki: "llm", prompt: "llm", summarize: "llm", summary: "llm",
  filter: "filter",
  store: "store", save: "store", document: "store",
  delay: "delay", wait: "delay",
  output: "output", result: "output",
};

export const WORKFLOW_PLAN_INSTRUCTIONS = [
  "Du übersetzt eine Routine in ein JSON-Objekt für ein lokales Automation Studio.",
  "Antworte nur mit JSON, ohne Markdown und ohne Erklärung.",
  "Erlaubte taskType-Werte: trigger, llm, filter, store, delay, output.",
  "Keine Shell-Befehle, keine Webhooks, keine Dateisystemaktionen und keine Selbstmodifikation.",
  "Schema: {\"title\":\"string\",\"description\":\"string\",\"steps\":[{\"taskType\":\"llm\",\"title\":\"string\",\"instruction\":\"string\",\"inputFrom\":0}],\"schedule\":null}",
  "steps ist eine geordnete Liste. inputFrom ist der Index eines früheren Schritts oder null.",
  "schedule ist null oder {\"interval\":\"hourly\"|\"daily\",\"dailyTime\":\"HH:MM\",\"input\":\"string\"}. Setze schedule.enabled niemals auf true.",
].join("\n");

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function textOf(record: Record<string, unknown>, keys: string[], max: number): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim().slice(0, max);
  }
  return "";
}

export function extractJsonObject(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = fenced?.[1] ?? text;
  const start = source.indexOf("{");
  if (start < 0) throw new WorkflowPlanError();
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < source.length; i++) {
    const char = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === "\"") inString = false;
      continue;
    }
    if (char === "\"") inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        try { return JSON.parse(source.slice(start, i + 1)) as unknown; }
        catch { throw new WorkflowPlanError(); }
      }
    }
  }
  throw new WorkflowPlanError();
}

function kindOf(value: unknown): WorkflowKind {
  const kind = KIND_ALIASES[String(value ?? "").trim().toLowerCase()];
  if (!kind || !KINDS.includes(kind)) throw new WorkflowPlanError();
  return kind;
}

function linkage(value: unknown, index: number): number | null {
  if (value === null) return null;
  if (value === undefined) return index > 0 ? index - 1 : null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value >= index) throw new WorkflowPlanError();
  return value;
}

function scheduleOf(value: unknown): WorkflowSchedule | null {
  if (value == null) return null;
  const record = asRecord(value);
  if (!record) return null;
  const raw = String(record.interval ?? record.rhythmus ?? "").toLowerCase();
  const interval = raw === "daily" || raw === "täglich" || raw === "taeglich" ? "daily" : raw === "hourly" || raw === "stündlich" || raw === "stuendlich" ? "hourly" : null;
  if (!interval) return null;
  const time = String(record.dailyTime ?? record.uhrzeit ?? "09:00");
  const match = time.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return { interval, dailyTime: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`, input: textOf(record, ["input", "starttext"], 4000), enabled: false };
}

export function parseWorkflowPlan(text: string): WorkflowPlan {
  const raw = asRecord(extractJsonObject(text));
  if (!raw) throw new WorkflowPlanError();
  const title = textOf(raw, ["title", "titel"], 100);
  const description = textOf(raw, ["description", "beschreibung"], 500);
  const listed = raw.steps ?? raw.schritte;
  if (!title || !description || !Array.isArray(listed) || listed.length < 1 || listed.length > 8) throw new WorkflowPlanError();
  const steps = listed.map((entry, index) => {
    const step = asRecord(entry);
    if (!step) throw new WorkflowPlanError();
    const taskType = kindOf(step.taskType ?? step.aufgabentyp ?? step.type);
    const instruction = textOf(step, ["instruction", "prompt", "anweisung"], 500);
    if ((taskType === "llm" || taskType === "filter") && !instruction) throw new WorkflowPlanError();
    return { taskType, title: textOf(step, ["title", "titel"], 80) || instruction.slice(0, 80) || "Schritt", instruction, inputFrom: linkage(step.inputFrom ?? step.eingabeVon, index) };
  });
  return { title, description, steps, schedule: scheduleOf(raw.schedule ?? raw.zeitplan) };
}

function configFor(step: WorkflowStep, model: string): Record<string, string> {
  if (step.taskType === "llm") return { model, prompt: step.instruction, temperature: "0.2" };
  if (step.taskType === "filter") {
    const term = (step.instruction.startsWith("contains:") ? step.instruction.slice(9) : step.instruction).replace(/\s+/g, " ").trim().slice(0, 80);
    if (!term) throw new WorkflowPlanError();
    return { expression: `contains:${term}` };
  }
  if (step.taskType === "store") return { title: (step.instruction || step.title).slice(0, 200) };
  if (step.taskType === "delay") {
    const match = step.instruction.match(/^(\d{1,4})(ms|s)$/);
    const milliseconds = match ? Number(match[1]) * (match[2] === "s" ? 1000 : 1) : 1001;
    return { duration: match && milliseconds <= 5000 ? step.instruction : "1s" };
  }
  if (step.taskType === "output") return { channel: "local" };
  return {};
}

export function graphFromPlan(plan: WorkflowPlan, model: string): WorkflowGraph {
  if (!/^[A-Za-z0-9._:/-]{1,120}$/.test(model)) throw new WorkflowPlanError();
  const nodes = plan.steps.map((step, index) => ({
    id: `s${index}`, kind: step.taskType, type: step.taskType, title: step.title, x: 48 + index * 220, y: 72, config: configFor(step, model),
  }));
  const edges = plan.steps.flatMap((step, index) => step.inputFrom === null ? [] : [{ source: `s${step.inputFrom}`, target: `s${index}` }]);
  const graph = { description: plan.description, nodes, edges };
  if (Buffer.byteLength(JSON.stringify(graph)) > 12000) throw new WorkflowPlanError();
  return graph;
}

export async function generateWorkflowFromPrompt(prompt: string, model: string, complete: (system: string, user: string) => Promise<string>): Promise<BuiltWorkflow> {
  const text = prompt.trim();
  if (text.length < 8 || text.length > 2000) throw new WorkflowPlanError("Bitte beschreibe die Routine in einem kurzen Text.");
  const answer = await complete(WORKFLOW_PLAN_INSTRUCTIONS, text);
  if (typeof answer !== "string" || !answer.trim()) throw new WorkflowPlanError();
  const plan = parseWorkflowPlan(answer);
  return { name: plan.title, description: plan.description, graph: graphFromPlan(plan, model), schedule: plan.schedule };
}
