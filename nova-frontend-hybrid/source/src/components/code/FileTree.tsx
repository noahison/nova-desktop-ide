import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import {
  applyExpanded,
  fileNodesToTree,
  filterTree,
  type TreeNode,
} from '@/lib/file-tree'
import type { FileNode } from '@/types/nova'

export function FileTree({
  nodes,
  query,
  selectedPath,
  onOpen,
}: {
  nodes: FileNode[]
  query: string
  selectedPath: string | null
  onOpen: (path: string) => void
}) {
  const { t } = useTranslation()
  const base = useMemo(() => fileNodesToTree(nodes), [nodes])
  const [expanded, setExpandedPaths] = useState<Set<string>>(new Set())
  const filtered = useMemo(() => filterTree(base, query), [base, query])
  const visible = useMemo(() => {
    const open = query.trim() ? new Set([...expanded, ...filtered.expand]) : expanded
    return applyExpanded(filtered.tree, open)
  }, [expanded, filtered, query])

  function toggle(pathValue: string) {
    setExpandedPaths((current) => {
      const next = new Set(current)
      if (next.has(pathValue)) next.delete(pathValue)
      else next.add(pathValue)
      return next
    })
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-end border-b border-[var(--border)] px-2 py-1">
        <Button
          variant="ghost"
          className="text-xs"
          onClick={() => setExpandedPaths(new Set())}
        >
          {t('code.collapseAll')}
        </Button>
      </div>
      <div className="flex-1 overflow-auto p-2 font-mono text-xs" data-testid="code-file-tree">
        {visible.map((node) => (
          <TreeRow
            key={node.path}
            node={node}
            depth={0}
            selectedPath={selectedPath}
            onOpen={onOpen}
            onToggle={toggle}
          />
        ))}
      </div>
    </div>
  )
}

function TreeRow({
  node,
  depth,
  selectedPath,
  onOpen,
  onToggle,
}: {
  node: TreeNode
  depth: number
  selectedPath: string | null
  onOpen: (path: string) => void
  onToggle: (path: string) => void
}) {
  const folder = node.type === 'folder'
  return (
    <div>
      <button
        type="button"
        title={node.path}
        data-testid={`tree-node-${node.path}`}
        onClick={() => (folder ? onToggle(node.path) : onOpen(node.path))}
        className={`relative flex w-full items-center gap-1 rounded px-1 py-1 text-left transition duration-150 ${
          selectedPath === node.path ? 'bg-[var(--elevated)] text-[var(--fg)]' : 'text-[var(--muted)] hover:bg-[var(--elevated)]/50'
        }`}
        style={{ paddingLeft: 8 + depth * 14 }}
      >
        {Array.from({ length: depth }, (_, level) => (
          <span
            key={level}
            aria-hidden
            className="pointer-events-none absolute bottom-0 top-0 w-px bg-[var(--border)]"
            style={{ left: 8 + level * 14 + 6 }}
          />
        ))}
        <span className="w-3 shrink-0 text-[10px] text-[var(--muted)]">{folder ? (node.expanded ? '▾' : '▸') : ''}</span>
        <span className="shrink-0" aria-hidden>
          {folder ? '📁' : '📄'}
        </span>
        <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{node.name}</span>
      </button>
      {folder && node.expanded
        ? node.children.map((child) => (
            <TreeRow
              key={child.path}
              node={child}
              depth={depth + 1}
              selectedPath={selectedPath}
              onOpen={onOpen}
              onToggle={onToggle}
            />
          ))
        : null}
    </div>
  )
}
