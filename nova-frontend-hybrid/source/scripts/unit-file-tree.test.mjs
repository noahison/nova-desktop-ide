import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  collapseAll,
  fileNodesToTree,
  filterTree,
  flattenTree,
  pathsToTree,
} from '../src/lib/file-tree.ts'

describe('path-to-tree builder', () => {
  it('nests folders and files from a flat path list', () => {
    const tree = pathsToTree(['src/app/main.ts', 'src/util.ts', 'README.md'])
    assert.deepEqual(tree.map((node) => node.name), ['src', 'README.md'])
    assert.equal(tree[0].type, 'folder')
    assert.deepEqual(tree[0].children.map((node) => node.name), ['app', 'util.ts'])
    assert.equal(tree[0].children[0].children[0].path, 'src/app/main.ts')
  })

  it('sorts folders before files, case-insensitive', () => {
    const tree = pathsToTree(['zeta.ts', 'Alpha.ts', 'beta/x.ts', 'Apps/readme.md'])
    assert.deepEqual(tree.map((node) => node.name), ['Apps', 'beta', 'Alpha.ts', 'zeta.ts'])
  })

  it('keeps special characters in names and paths', () => {
    const tree = pathsToTree(['foo bar/baz+qux.ts', 'ä/file name.md'])
    const names = flattenTree(tree).map((node) => node.name)
    assert.ok(names.includes('foo bar'))
    assert.ok(names.includes('baz+qux.ts'))
    assert.ok(names.includes('ä'))
    assert.ok(names.includes('file name.md'))
  })

  it('builds deep paths', () => {
    const tree = pathsToTree(['a/b/c/d/e/f.txt'])
    let node = tree[0]
    for (const name of ['a', 'b', 'c', 'd', 'e']) {
      assert.equal(node.name, name)
      assert.equal(node.type, 'folder')
      node = node.children[0]
    }
    assert.equal(node.name, 'f.txt')
    assert.equal(node.path, 'a/b/c/d/e/f.txt')
  })

  it('keeps empty folders', () => {
    const tree = pathsToTree(['empty/', 'src/keep.ts'])
    const empty = tree.find((node) => node.name === 'empty')
    assert.ok(empty)
    assert.equal(empty.type, 'folder')
    assert.deepEqual(empty.children, [])
  })

  it('filters matches and marks parent folders for expansion', () => {
    const tree = pathsToTree(['src/deep/blink_button.ino', 'src/deep/README.md', 'other.ts'])
    const { tree: filtered, expand } = filterTree(tree, 'blink')
    assert.equal(filtered.length, 1)
    assert.equal(filtered[0].name, 'src')
    assert.ok(expand.has('src'))
    assert.ok(expand.has('src/deep'))
    const names = flattenTree(filtered).map((node) => node.name)
    assert.ok(names.includes('blink_button.ino'))
    assert.equal(names.includes('other.ts'), false)
  })

  it('collapses every folder', () => {
    const tree = pathsToTree(['src/a.ts'])
    tree[0].expanded = true
    const collapsed = collapseAll(tree)
    assert.equal(collapsed[0].expanded, false)
  })

  it('accepts backend FileNode forests', () => {
    const tree = fileNodesToTree([
      {
        name: 'src',
        path: 'src',
        type: 'directory',
        children: [{ name: 'App.tsx', path: 'src/App.tsx', type: 'file' }],
      },
    ])
    assert.equal(tree[0].type, 'folder')
    assert.equal(tree[0].children[0].name, 'App.tsx')
    assert.equal(tree[0].expanded, false)
  })
})
