import { MAX_BROWSER_STEPS, isBrowserScrollDirection } from "../../core/browser-policy.js";
import { BrowserActionError, type BrowserController } from "./browser-controller.js";

export interface BrowserToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export type BrowserMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: BrowserToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface BrowserToolSpec {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: {
      type: "object";
      properties: Record<string, { type: string; description?: string; enum?: string[] }>;
      required?: string[];
      additionalProperties: false;
    };
  };
}

export interface BrowserStep {
  tool: string;
  index?: number;
}

export interface BrowserTurn {
  content: string;
  toolCalls: BrowserToolCall[];
}

const SYSTEM = [
  "Du steuerst einen lokalen Browser auf diesem Gerät.",
  "Nutze nur die Werkzeuge browser_navigate, browser_click, browser_type, browser_scroll und browser_extract_text.",
  "Elementnummern stammen aus der letzten Beobachtung und beginnen bei 1.",
  "Klicke oder tippe nie auf eine Nummer, die nicht in der letzten Liste steht.",
  "Wenn die Aufgabe erledigt ist, antworte ohne Werkzeugaufruf.",
].join(" ");

export const BROWSER_TOOLS: readonly BrowserToolSpec[] = [
  { type: "function", function: { name: "browser_navigate", description: "Öffnet eine http- oder https-Adresse.", parameters: { type: "object", properties: { url: { type: "string", description: "Absolute http(s)-Adresse ohne Zugangsdaten." } }, required: ["url"], additionalProperties: false } } },
  { type: "function", function: { name: "browser_click", description: "Klickt das nummerierte Element.", parameters: { type: "object", properties: { element_index: { type: "integer", description: "Nummer aus der letzten Beobachtung." } }, required: ["element_index"], additionalProperties: false } } },
  { type: "function", function: { name: "browser_type", description: "Schreibt Text in das nummerierte Feld.", parameters: { type: "object", properties: { element_index: { type: "integer" }, text: { type: "string" } }, required: ["element_index", "text"], additionalProperties: false } } },
  { type: "function", function: { name: "browser_scroll", description: "Scrollt die Seite.", parameters: { type: "object", properties: { direction: { type: "string", enum: ["up", "down"] } }, required: ["direction"], additionalProperties: false } } },
  { type: "function", function: { name: "browser_extract_text", description: "Liest den sichtbaren Seitentext.", parameters: { type: "object", properties: {}, additionalProperties: false } } },
];

function argsOf(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function indexOf(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

async function perform(controller: BrowserController, call: BrowserToolCall): Promise<{ content: string; step: BrowserStep }> {
  const args = argsOf(call.function.arguments);
  try {
    switch (call.function.name) {
      case "browser_navigate": {
        if (typeof args.url !== "string") return { content: "Die Adresse fehlt.", step: { tool: call.function.name } };
        return { content: await controller.navigate(args.url), step: { tool: call.function.name } };
      }
      case "browser_click": {
        const index = indexOf(args.element_index);
        if (index === null) return { content: "Die Elementnummer fehlt.", step: { tool: call.function.name } };
        return { content: await controller.click(index), step: { tool: call.function.name, index } };
      }
      case "browser_type": {
        const index = indexOf(args.element_index);
        if (index === null || typeof args.text !== "string") return { content: "Elementnummer oder Text fehlt.", step: { tool: call.function.name, ...(index === null ? {} : { index }) } };
        return { content: await controller.type(index, args.text), step: { tool: call.function.name, index } };
      }
      case "browser_scroll": {
        if (!isBrowserScrollDirection(args.direction)) return { content: "Die Scrollrichtung fehlt.", step: { tool: call.function.name } };
        return { content: await controller.scroll(args.direction), step: { tool: call.function.name } };
      }
      case "browser_extract_text":
        return { content: await controller.extract(), step: { tool: call.function.name } };
      default:
        return { content: "Dieses Werkzeug gibt es nicht.", step: { tool: "unknown" } };
    }
  } catch (error) {
    const message = error instanceof BrowserActionError ? error.message : "Die Browser-Aktion ist fehlgeschlagen.";
    return { content: message, step: { tool: call.function.name } };
  }
}

/**
 * Observe, let the model choose one tool call, act, repeat.
 * The same controller — and therefore the same provider mode — is used for every step.
 */
export async function runBrowserAgent(options: {
  task: string;
  controller: BrowserController;
  complete(messages: BrowserMessage[], tools: readonly BrowserToolSpec[]): Promise<BrowserTurn>;
  maxSteps?: number;
}): Promise<{ answer: string; steps: BrowserStep[] }> {
  const messages: BrowserMessage[] = [
    { role: "system", content: SYSTEM },
    { role: "user", content: options.task },
  ];
  const steps: BrowserStep[] = [];
  const limit = options.maxSteps ?? MAX_BROWSER_STEPS;
  for (let step = 0; step < limit; step += 1) {
    const turn = await options.complete(messages, BROWSER_TOOLS);
    if (!turn.toolCalls.length) return { answer: turn.content.trim() || "Die Browser-Aufgabe ist abgeschlossen.", steps };
    messages.push({ role: "assistant", content: turn.content, toolCalls: turn.toolCalls });
    for (const call of turn.toolCalls) {
      const outcome = await perform(options.controller, call);
      steps.push(outcome.step);
      messages.push({ role: "tool", tool_call_id: call.id, content: outcome.content });
    }
  }
  return { answer: "Die Browser-Aufgabe hat das Schrittlimit erreicht.", steps };
}
