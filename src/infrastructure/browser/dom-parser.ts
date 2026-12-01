import { MAX_BROWSER_ELEMENTS } from "../../core/browser-policy.js";

export interface RawInteractiveNode {
  uid: string;
  role: string;
  name: string;
  tag: string;
  inputType: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface IndexedElement {
  index: number;
  uid: string;
  role: string;
  name: string;
  tag: string;
  inputType: string;
  x: number;
  y: number;
  width: number;
  height: number;
  password: boolean;
}

const UID = /^n[0-9]{1,4}$/;
const INTERACTIVE = new Set(["a", "button", "input", "textarea", "select", "link", "textbox", "searchbox", "checkbox", "radio", "combobox", "switch"]);

function text(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function oneNode(value: unknown): RawInteractiveNode | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const node = value as Record<string, unknown>;
  const uid = text(node.uid, 8);
  if (!UID.test(uid)) return null;
  const x = finite(node.x);
  const y = finite(node.y);
  const width = finite(node.width);
  const height = finite(node.height);
  if (x === null || y === null || width === null || height === null || width <= 0 || height <= 0) return null;
  const tag = text(node.tag, 32).toLowerCase();
  const role = text(node.role, 32).toLowerCase() || tag;
  if (!INTERACTIVE.has(tag) && !INTERACTIVE.has(role)) return null;
  return {
    uid,
    role,
    name: text(node.name, 160),
    tag,
    inputType: text(node.inputType, 32).toLowerCase(),
    x, y, width, height,
  };
}

/**
 * Turns a page snapshot into numbered interactive elements. Anything that is
 * not an interactive node — including cookies — is dropped.
 */
export function parseInteractiveNodes(input: unknown): IndexedElement[] {
  const elements = input && typeof input === "object" && !Array.isArray(input) && "elements" in input
    ? (input as { elements?: unknown }).elements
    : input;
  if (!Array.isArray(elements)) return [];
  const seen = new Set<string>();
  const parsed: IndexedElement[] = [];
  for (const candidate of elements) {
    if (parsed.length >= MAX_BROWSER_ELEMENTS) break;
    const node = oneNode(candidate);
    if (!node || seen.has(node.uid)) continue;
    seen.add(node.uid);
    const password = node.inputType === "password" || node.role === "password";
    parsed.push({ ...node, index: parsed.length + 1, password });
  }
  return parsed;
}

/** Compact observation for the model. Password values are never part of the node. */
export function describeElements(elements: readonly IndexedElement[], url: string): string {
  const lines = elements.map((element) => {
    const kind = element.password ? "password" : element.role || element.tag;
    const name = element.name ? ` "${element.name}"` : "";
    return `[${element.index}] ${kind}${name}`;
  });
  const header = url ? `Seite: ${url}` : "Keine Seite geöffnet.";
  return [header, lines.length ? lines.join("\n") : "Keine interaktiven Elemente sichtbar."].join("\n");
}
