import type { FileNode } from '@/types/nova'

export interface TreeNode {
  type: 'folder' | 'file'
  name: string
  path: string
  children: TreeNode[]
  expanded: boolean
}

export interface PathEntry {
  path: string
  type?: 'file' | 'directory' | 'folder'
}

function compareNames(left: string, right: string): number {
  return left.localeCompare(right, undefined, { sensitivity: 'accent' })
}

function sortNodes(nodes: TreeNode[]): TreeNode[] {
  nodes.sort((left, right) => {
    if (left.type !== right.type) return left.type === 'folder' ? -1 : 1
    return compareNames(left.name, right.name)
  })
  for (const node of nodes) sortNodes(node.children)
  return nodes
}

function splitPath(value: string): string[] {
  return value.replace(/\\/g, '/').split('/').filter((part) => part && part !== '.')
}

/** Build a nested tree from a flat path list or an existing FileNode forest. */
export function pathsToTree(entries: readonly (string | PathEntry | FileNode)[], options?: { expandRoot?: boolean }): TreeNode[] {
  const root: TreeNode[] = []
  const folders = new Map<string, TreeNode>()

  const ensureFolder = (parts: string[]): TreeNode => {
    const pathValue = parts.join('/')
    const existing = folders.get(pathValue)
    if (existing) return existing
    const node: TreeNode = {
      type: 'folder',
      name: parts[parts.length - 1] ?? pathValue,
      path: pathValue,
      children: [],
      expanded: false,
    }
    folders.set(pathValue, node)
    if (parts.length === 1) root.push(node)
    else ensureFolder(parts.slice(0, -1)).children.push(node)
    return node
  }

  const addFile = (parts: string[]) => {
    if (!parts.length) return
    const pathValue = parts.join('/')
    const file: TreeNode = {
      type: 'file',
      name: parts[parts.length - 1] ?? pathValue,
      path: pathValue,
      children: [],
      expanded: false,
    }
    if (parts.length === 1) {
      if (!root.some((node) => node.path === pathValue)) root.push(file)
      return
    }
    const parent = ensureFolder(parts.slice(0, -1))
    if (!parent.children.some((node) => node.path === pathValue)) parent.children.push(file)
  }

  const walk = (items: readonly (string | PathEntry | FileNode)[]) => {
    for (const item of items) {
      if (typeof item === 'string') {
        const parts = splitPath(item)
        if (item.replace(/\\/g, '/').endsWith('/')) ensureFolder(parts)
        else addFile(parts)
        continue
      }
      const pathValue = 'path' in item ? item.path : ''
      const parts = splitPath(pathValue)
      const kind = 'type' in item ? item.type : undefined
      const children = 'children' in item && Array.isArray(item.children) ? item.children : []
      if (kind === 'directory' || kind === 'folder' || children.length > 0) {
        if (parts.length) ensureFolder(parts)
        if (children.length) walk(children)
      } else {
        addFile(parts)
      }
    }
  }

  walk(entries)
  const tree = sortNodes(root)
  if (options?.expandRoot !== false) {
    for (const node of tree) {
      if (node.type === 'folder') node.expanded = false
    }
  }
  return tree
}

export function fileNodesToTree(nodes: readonly FileNode[]): TreeNode[] {
  return pathsToTree(nodes)
}

export function flattenTree(nodes: readonly TreeNode[]): TreeNode[] {
  const out: TreeNode[] = []
  for (const node of nodes) {
    out.push(node)
    if (node.children.length) out.push(...flattenTree(node.children))
  }
  return out
}

export function collapseAll(nodes: readonly TreeNode[]): TreeNode[] {
  return nodes.map((node) => ({
    ...node,
    expanded: false,
    children: collapseAll(node.children),
  }))
}

export function setExpanded(nodes: readonly TreeNode[], pathValue: string, expanded: boolean): TreeNode[] {
  return nodes.map((node) => {
    if (node.path === pathValue) return { ...node, expanded, children: setExpanded(node.children, pathValue, expanded) }
    return { ...node, children: setExpanded(node.children, pathValue, expanded) }
  })
}

export function filterTree(nodes: readonly TreeNode[], query: string): { tree: TreeNode[]; expand: Set<string> } {
  const needle = query.trim().toLowerCase()
  if (!needle) return { tree: nodes.map((node) => ({ ...node, children: node.children })), expand: new Set() }
  const expand = new Set<string>()

  const visit = (node: TreeNode): TreeNode | null => {
    const selfMatch = node.name.toLowerCase().includes(needle) || node.path.toLowerCase().includes(needle)
    const children = node.children.map(visit).filter((child): child is TreeNode => Boolean(child))
    if (!selfMatch && children.length === 0) return null
    if (node.type === 'folder' && (children.length > 0 || selfMatch)) expand.add(node.path)
    return { ...node, expanded: node.type === 'folder', children: selfMatch && children.length === 0 ? node.children : children }
  }

  return { tree: nodes.map(visit).filter((node): node is TreeNode => Boolean(node)), expand }
}

export function applyExpanded(nodes: readonly TreeNode[], expanded: ReadonlySet<string>): TreeNode[] {
  return nodes.map((node) => ({
    ...node,
    expanded: node.type === 'folder' ? expanded.has(node.path) : false,
    children: applyExpanded(node.children, expanded),
  }))
}
