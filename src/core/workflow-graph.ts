import { isPlainObject } from "./validation.js";

export type WorkflowNode = { id: string; type: string; kind?: string; config?: Record<string, unknown> };
export type WorkflowEdge = { source: string; target: string };
export type WorkflowGraph = { nodes: WorkflowNode[]; edges: WorkflowEdge[] };

const NODE_KEY = /^[A-Za-z0-9_-]{1,100}$/;
export const MAX_WORKFLOW_NODES = 100;
export const MAX_WORKFLOW_EDGES = 200;
export const MAX_WORKFLOW_GRAPH_BYTES = 12_000;

/**
 * Structural validation before a graph is persisted. Unknown node fields are
 * preserved so the Automation Studio can store layout data.
 * Returns the serialised graph so callers persist exactly what was validated.
 */
export function serializeStorableGraph(value: unknown): { graph: Record<string, unknown>; json: string } {
  if (!isPlainObject(value)) throw new Error("Invalid workflow");
  const { nodes, edges } = value;
  if (!Array.isArray(nodes) || !Array.isArray(edges) || nodes.length > MAX_WORKFLOW_NODES || edges.length > MAX_WORKFLOW_EDGES) throw new Error("Invalid workflow graph");
  const ids = new Set<string>();
  for (const node of nodes) {
    if (!isPlainObject(node) || typeof node.id !== "string" || !NODE_KEY.test(node.id) || ids.has(node.id) || typeof node.type !== "string" || !NODE_KEY.test(node.type)) throw new Error("Invalid node");
    ids.add(node.id);
  }
  for (const edge of edges) {
    if (!isPlainObject(edge) || typeof edge.source !== "string" || typeof edge.target !== "string" || !ids.has(edge.source) || !ids.has(edge.target)) throw new Error("Invalid edge");
  }
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) > MAX_WORKFLOW_GRAPH_BYTES) throw new Error("Graph too large");
  return { graph: value, json };
}

/**
 * Execution order for a stored graph (Kahn's algorithm, stable in node order).
 * Rejects empty, duplicated, self-referencing and cyclic graphs.
 */
export function executionOrder(value: unknown): { order: WorkflowNode[]; edges: WorkflowEdge[] } {
  const graph = isPlainObject(value) ? value : {};
  const nodes = graph.nodes, edges = graph.edges;
  if (!Array.isArray(nodes) || !Array.isArray(edges) || !nodes.length || nodes.length > MAX_WORKFLOW_NODES) throw new Error("Der Workflow enthält keine gültigen Nodes.");
  if (!nodes.every(isPlainObject) || !edges.every(isPlainObject)) throw new Error("Ungültiger Workflow-Graph.");
  const typedNodes = nodes as WorkflowNode[];
  const typedEdges = edges as WorkflowEdge[];
  const byId = new Map(typedNodes.map((node) => [node.id, node]));
  if (byId.size !== typedNodes.length || typedEdges.some((edge) => !byId.has(edge.source) || !byId.has(edge.target) || edge.source === edge.target)) throw new Error("Ungültiger Workflow-Graph.");

  const indegree = new Map(typedNodes.map((node) => [node.id, 0]));
  const outgoing = new Map<string, string[]>();
  for (const edge of typedEdges) {
    indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge.target]);
  }
  const order: WorkflowNode[] = [];
  const queue = typedNodes.filter((node) => indegree.get(node.id) === 0);
  for (let next = queue.shift(); next; next = queue.shift()) {
    order.push(next);
    for (const target of outgoing.get(next.id) ?? []) {
      const remaining = (indegree.get(target) ?? 0) - 1;
      indegree.set(target, remaining);
      if (remaining === 0) queue.push(byId.get(target)!);
    }
  }
  if (order.length !== typedNodes.length) throw new Error("Zyklische Workflows können nicht ausgeführt werden.");
  if (order.some((node) => typeof node.id !== "string" || typeof node.type !== "string" || (node.kind && node.kind !== node.type))) throw new Error("Ungültiger Node.");
  return { order, edges: typedEdges };
}
