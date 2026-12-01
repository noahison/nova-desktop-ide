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

export function ProjectExplorer({ nodes, activePath, context, changes = {}, onOpen, onToggle }: {
  nodes: TreeNode[];
  activePath: string;
  context: readonly string[];
  changes?: Readonly<Record<string, string>>;
  onOpen: (path: string) => void;
  onToggle: (path: string, checked: boolean) => void;
}) {
  return (
    <ul className="min-h-0 flex-1 overflow-auto pb-3" data-testid="code-tree">
      {nodes.map((node) => <TreeRow key={node.path} node={node} depth={0} activePath={activePath} context={context} changes={changes} onOpen={onOpen} onToggle={onToggle} />)}
    </ul>
  );
}

function TreeRow({ node, depth, activePath, context, changes, onOpen, onToggle }: {
  node: TreeNode;
  depth: number;
  activePath: string;
  context: readonly string[];
  changes: Readonly<Record<string, string>>;
  onOpen: (path: string) => void;
  onToggle: (path: string, checked: boolean) => void;
}) {
  const checked = context.includes(node.path);
  return (
    <li>
      <div className={`flex items-center gap-2 px-3 py-1 ${activePath === node.path ? "bg-raised" : "hover:bg-raised"}`} style={{ paddingLeft: 12 + depth * 14 }}>
        <input
          type="checkbox"
          checked={checked}
          aria-label={node.path}
          data-testid={`code-context-${node.path}`}
          onChange={(event) => onToggle(node.path, event.target.checked)}
        />
        {node.kind === "file" ? (
          <button type="button" className="min-w-0 flex-1 truncate text-left font-mono text-[13px] text-ink" onClick={() => onOpen(node.path)}>{node.name}</button>
        ) : <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-ink">{node.name}</span>}
        {changes[node.path] ? <span data-testid={`code-git-mark-${node.path}`} className="font-mono text-[11px] text-ink-3">{changes[node.path]}</span> : null}
      </div>
      {node.children.length > 0 ? (
        <ul>
          {node.children.map((child) => <TreeRow key={child.path} node={child} depth={depth + 1} activePath={activePath} context={context} changes={changes} onOpen={onOpen} onToggle={onToggle} />)}
        </ul>
      ) : null}
    </li>
  );
}
