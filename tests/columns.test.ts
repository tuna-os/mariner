import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

/* columns.ts reaches the gi: modules through format.ts, so it only loads where
 * node-gtk does. Skips elsewhere (plain `npm test` without dependencies), the
 * same way comparator.test.ts does; the gtk-tests job in ci.yml runs it. */

let columns: typeof import('../src/core/columns.ts') | null = null
try {
  columns = await import('../src/core/columns.ts')
} catch {
  columns = null
}

const ids = (cs: { id: string }[]) => cs.map(c => c.id)

describe('column registry', { skip: !columns }, () => {
  test('defaultColumnConfig lists every registered column, size/type/modified visible', () => {
    const cfg = columns!.defaultColumnConfig()
    assert.deepEqual(ids(cfg), ids(columns!.COLUMN_DEFS))
    assert.deepEqual(cfg.filter(c => c.visible).map(c => c.id), ['size', 'type', 'modified'])
  })

  test('COLUMN_DEF indexes every definition by id', () => {
    for (const d of columns!.COLUMN_DEFS) assert.equal(columns!.COLUMN_DEF[d.id], d)
    assert.equal(Object.keys(columns!.COLUMN_DEF).length, columns!.COLUMN_DEFS.length)
  })

  test('the Trash column stays out of the chooser registry', () => {
    assert.equal(columns!.COLUMN_DEF['orig-location'], undefined)
    assert.equal(columns!.TRASH_COLUMN.id, 'orig-location')
  })

  test('tags column falls back to the xattr snapshot, trimmed and comma-joined', () => {
    const tags = columns!.COLUMN_DEF.tags
    const info = { getAttributeString: (k: string) => (k === 'xattr::xdg.tags' ? ' red, ,blue ' : null) }
    assert.equal(tags.format(info as any), 'red, blue')
    assert.equal(tags.format({} as any), '')
  })

  test('setTagsColumnFormatter swaps the lookup the tags column uses', () => {
    const tags = columns!.COLUMN_DEF.tags
    columns!.setTagsColumnFormatter(() => 'live')
    assert.equal(tags.format({} as any), 'live')
  })
})

describe('normalizeColumns', { skip: !columns }, () => {
  test('keeps saved order and visibility for known columns', () => {
    const out = columns!.normalizeColumns([
      { id: 'modified', visible: true },
      { id: 'size', visible: false },
    ])
    assert.deepEqual(out.slice(0, 2), [
      { id: 'modified', visible: true },
      { id: 'size', visible: false },
    ])
  })

  test('appends columns the config lacks, hidden, in registry order', () => {
    const out = columns!.normalizeColumns([{ id: 'owner', visible: true }])
    assert.deepEqual(ids(out), ['owner', ...ids(columns!.COLUMN_DEFS).filter(i => i !== 'owner')])
    assert.ok(out.slice(1).every(c => c.visible === false))
  })

  test('drops unknown ids, including the trash column', () => {
    const out = columns!.normalizeColumns([
      { id: 'bogus', visible: true },
      { id: 'orig-location', visible: true },
    ])
    assert.deepEqual(ids(out), ids(columns!.COLUMN_DEFS))
  })

  test('keeps only the first of a duplicated id', () => {
    const out = columns!.normalizeColumns([
      { id: 'size', visible: true },
      { id: 'size', visible: false },
    ])
    assert.equal(out.filter(c => c.id === 'size').length, 1)
    assert.equal(out[0].visible, true)
  })

  test('coerces a truthy/falsy visible flag to a boolean', () => {
    const out = columns!.normalizeColumns([
      { id: 'size', visible: 1 as any },
      { id: 'type', visible: undefined as any },
    ])
    assert.deepEqual(out.slice(0, 2), [
      { id: 'size', visible: true },
      { id: 'type', visible: false },
    ])
  })

  test('an empty config yields every column hidden', () => {
    const out = columns!.normalizeColumns([])
    assert.deepEqual(ids(out), ids(columns!.COLUMN_DEFS))
    assert.ok(out.every(c => !c.visible))
  })
})
