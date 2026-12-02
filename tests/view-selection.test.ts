/* ViewSelection is FileView's selection logic, kept free of gi: imports so it
 * runs here with plain objects standing in for Gio.ListStore and
 * Gtk.MultiSelection — no node-gtk needed. */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { ViewSelection } from '../src/ui/view-selection.ts'

interface FakeInfo {
  name: string
  dir: boolean
  getSize: () => bigint
  _key: string
  _file: { uri: string }
}

function info(name: string, dir = false, size = 0): FakeInfo {
  // getSize is a gint64, a BigInt under node-gtk.
  return { name, dir, getSize: () => BigInt(size), _key: `file:///${name}`, _file: { uri: name } }
}

/* Store + MultiSelection over `rows`, recording every scroll request. */
function setup(rows: FakeInfo[]) {
  const selected = new Set<number>()
  const scrolls: [number, boolean][] = []
  const store = {
    getNItems: () => rows.length,
    getItem: (i: number) => rows[i],
  }
  const selection = {
    isSelected: (i: number) => selected.has(i),
    selectItem: (i: number, unselectRest: boolean) => {
      if (unselectRest) selected.clear()
      selected.add(i)
    },
    unselectItem: (i: number) => selected.delete(i),
    selectAll: () => rows.forEach((_, i) => selected.add(i)),
    unselectAll: () => selected.clear(),
    // guint64 arrives as a BigInt under node-gtk.
    getSelection: () => ({ getSize: () => BigInt(selected.size) }),
  }
  const sel = new ViewSelection({
    store,
    selection,
    rows: () => rows,
    scrollIntoView: (pos, select) => scrolls.push([pos, select]),
    displayName: (i: FakeInfo) => i.name,
    isDirectory: (i: FakeInfo) => i.dir,
    formatBytes: (b: number) => `${b} B`,
  })
  return { sel, selected, scrolls }
}

describe('ViewSelection.status', () => {
  test('nothing selected is null', () => {
    assert.equal(setup([info('a')]).sel.status(), null)
  })

  test('one file names it with its size; one folder names it without', () => {
    const { sel, selected } = setup([info('a.txt', false, 12), info('docs', true, 4096)])
    selected.add(0)
    assert.equal(sel.status(), '“a.txt” selected (12 B)')
    selected.clear()
    selected.add(1)
    assert.equal(sel.status(), '“docs” selected')
  })

  test('several files sum their sizes; folders contribute none', () => {
    const { sel } = setup([info('a', false, 10), info('b', false, 5), info('c', true, 4096)])
    sel.selectAll()
    assert.equal(sel.status(), '1 folder selected, 2 other items selected (15 B)')
  })

  test('pluralisation of each mix', () => {
    const { sel, selected } = setup([
      info('a', false, 1),
      info('b', false, 2),
      info('x', true),
      info('y', true),
    ])
    selected.add(0).add(1)
    assert.equal(sel.status(), '2 items selected (3 B)')
    selected.clear()
    selected.add(2).add(3)
    assert.equal(sel.status(), '2 folders selected')
    selected.add(0)
    assert.equal(sel.status(), '2 folders selected, 1 other item selected (1 B)')
  })
})

describe('ViewSelection.selectPattern', () => {
  test('replaces the selection with the glob matches and focuses the first', () => {
    const { sel, selected, scrolls } = setup([info('a.txt'), info('b.png'), info('C.PNG')])
    selected.add(0)
    assert.equal(sel.selectPattern('*.png'), 2)
    assert.deepEqual([...selected].sort(), [1, 2])
    // Focus only: selecting on scroll would collapse the multi-selection.
    assert.deepEqual(scrolls, [[1, false]])
  })

  test('no match clears the selection and does not scroll', () => {
    const { sel, selected, scrolls } = setup([info('a.txt')])
    selected.add(0)
    assert.equal(sel.selectPattern('*.png'), 0)
    assert.equal(selected.size, 0)
    assert.deepEqual(scrolls, [])
  })
})

describe('ViewSelection queries and edits', () => {
  test('invertSelection flips every row', () => {
    const { sel, selected } = setup([info('a'), info('b'), info('c')])
    selected.add(1)
    sel.invertSelection()
    assert.deepEqual([...selected].sort(), [0, 2])
  })

  test('getSelected returns info and file in view order', () => {
    const rows = [info('a'), info('b'), info('c')]
    const { sel, selected } = setup(rows)
    selected.add(2).add(0)
    assert.deepEqual(sel.getSelected(), [
      { info: rows[0], file: rows[0]._file },
      { info: rows[2], file: rows[2]._file },
    ])
  })

  test('selectedIndex is the first selected row, or 0 when none is', () => {
    const { sel, selected } = setup([info('a'), info('b'), info('c')])
    assert.equal(sel.selectedIndex(), 0)
    selected.add(2)
    assert.equal(sel.selectedIndex(), 2)
  })

  test('selectIndex selects exclusively and scrolls with select; out of range is a no-op', () => {
    const { sel, selected, scrolls } = setup([info('a'), info('b')])
    selected.add(0)
    sel.selectIndex(1)
    assert.deepEqual([...selected], [1])
    assert.deepEqual(scrolls, [[1, true]])
    sel.selectIndex(2)
    sel.selectIndex(-1)
    assert.deepEqual([...selected], [1])
    assert.equal(scrolls.length, 1)
  })
})

describe('ViewSelection keys across a whole-model splice', () => {
  test('selectedKeys is null for an empty selection', () => {
    assert.equal(setup([info('a')]).sel.selectedKeys(), null)
  })

  test('reselectKeys restores the same files at their new positions', () => {
    const rows = [info('b'), info('d')]
    const { sel, selected } = setup(rows)
    selected.add(1)
    const keys = sel.selectedKeys()
    assert.deepEqual(keys, new Set(['file:///d']))
    // FileView replaces the model and its rows mirror in one splice.
    rows.splice(0, rows.length, info('a'), info('b'), info('c'), info('d'))
    selected.clear()
    sel.reselectKeys(keys as Set<string>)
    assert.deepEqual([...selected], [3])
  })
})
