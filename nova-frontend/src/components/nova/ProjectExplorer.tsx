import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

export interface TreeNode {
  name: string;
  path: string;
  kind: "file" | "dir";
  bytes: number;
  children: TreeNode[];
}

export function parseProjectTree(value: unknown): TreeNode[] {
  if (!value || typeof value !== "object" || !("nodes" in value)) return [];
  const nodes = (value as { nodes?: unknown }).nodes;
  return Array.isArray(nodes) ? nodes.flatMap(parseNode) : [];
}

function parseNode(value: unknown): TreeNode[] {
  if (!value || typeof value !== "object") return [];
  const item = value as Record<string, unknown>;
  if ((item.kind !== "file" && item.kind !== "dir") || typeof item.name !== "string" || typeof item.path !== "string") return [];
  const children = Array.isArray(item.children) ? item.children.flatMap(parseNode) : [];
  return [{ name: item.name, path: item.path, kind: item.kind, bytes: typeof item.bytes === "number" ? item.bytes : 0, children }];
}

function filterNodes(nodes: readonly TreeNode[], query: string): { nodes: TreeNode[]; expand: Set<string> } {
  const needle = query.trim().toLowerCase();
  if (!needle) return { nodes: [...nodes], expand: new Set() };
  const expand = new Set<string>();
  const visit = (node: TreeNode): TreeNode | null => {
    const selfMatch = node.name.toLowerCase().includes(needle) || node.path.toLowerCase().includes(needle);
    const children = node.children.map(visit).filter((child): child is TreeNode => Boolean(child));
    if (!selfMatch && children.length === 0) return null;
    if (node.kind === "dir") expand.add(node.path);
    return { ...node, children: selfMatch && children.length === 0 ? node.children : children };
  };
  return { nodes: nodes.map(visit).filter((node): node is TreeNode => Boolean(node)), expand };
}

export function ProjectExplorer({ nodes, activePath, context, changes = {}, query = "", onOpen, onToggle }: {
  nodes: TreeNode[];
  activePath: string;
  context: readonly string[];
  changes?: Readonly<Record<string, string>>;
  query?: string;
  onOpen: (path: string) => void;
  onToggle: (path: string, checked: boolean) => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const filtered = useMemo(() => filterNodes(nodes, query), [nodes, query]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex justify-end px-3 pb-1">
        <button type="button" className="font-mono text-[11px] text-ink-3 hover:text-ink" onClick={() => setExpanded({})}>
          {t("code.collapseAll")}
        </button>
      </div>
      <ul className="min-h-0 flex-1 overflow-auto pb-3" data-testid="code-tree">
        {filtered.nodes.map((node) => (
          <TreeRow
            key={node.path}
            node={node}
            depth={0}
            activePath={activePath}
            context={context}
            changes={changes}
            expanded={expanded}
            forceOpen={filtered.expand}
            onToggleExpand={(pathValue) => setExpanded((current) => ({ ...current, [pathValue]: !current[pathValue] }))}
            onOpen={onOpen}
            onToggle={onToggle}
          />
        ))}
      </ul>
    </div>
  );
}

function TreeRow({ node, depth, activePath, context, changes, expanded, forceOpen, onToggleExpand, onOpen, onToggle }: {
  node: TreeNode;
  depth: number;
  activePath: string;
  context: readonly string[];
  changes: Readonly<Record<string, string>>;
  expanded: Record<string, boolean>;
  forceOpen: ReadonlySet<string>;
  onToggleExpand: (path: string) => void;
  onOpen: (path: string) => void;
  onToggle: (path: string, checked: boolean) => void;
}) {
  const checked = context.includes(node.path);
  const open = node.kind === "dir" ? Boolean(expanded[node.path] || forceOpen.has(node.path)) : false;
  return (
    <li>
      <div className={`relative flex items-center gap-2 px-3 py-1 ${activePath === node.path ? "bg-raised" : "hover:bg-raised"}`} style={{ paddingLeft: 12 + depth * 14 }} title={node.path}>
        {Array.from({ length: depth }, (_, level) => (
          <span key={level} aria-hidden className="pointer-events-none absolute bottom-0 top-0 w-px bg-line" style={{ left: 12 + level * 14 + 6 }} />
        ))}
        <input
          type="checkbox"
          checked={checked}
          aria-label={node.path}
          data-testid={`code-context-${node.path}`}
          onChange={(event) => onToggle(node.path, event.target.checked)}
        />
        {node.kind === "file" ? (
          <button type="button" className="min-w-0 flex-1 truncate text-left font-mono text-[13px] text-ink" onClick={() => onOpen(node.path)}>📄 {node.name}</button>
        ) : (
          <button type="button" className="min-w-0 flex-1 truncate text-left font-mono text-[13px] text-ink" onClick={() => onToggleExpand(node.path)}>
            {open ? "▾" : "▸"} 📁 {node.name}
          </button>
        )}
        {changes[node.path] ? <span data-testid={`code-git-mark-${node.path}`} className="font-mono text-[11px] text-ink-3">{changes[node.path]}</span> : null}
      </div>
      {node.kind === "dir" && open && node.children.length > 0 ? (
        <ul>
          {node.children.map((child) => (
            <TreeRow
              key={child.path}
              node={child}
              depth={depth + 1}
              activePath={activePath}
              context={context}
              changes={changes}
              expanded={expanded}
              forceOpen={forceOpen}
              onToggleExpand={onToggleExpand}
              onOpen={onOpen}
              onToggle={onToggle}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
