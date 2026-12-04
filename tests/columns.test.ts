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

/* Only called inside suites that skip when the import failed. */
const cols = (): typeof import('../src/core/columns.ts') => {
  if (!columns) throw new Error('columns.ts failed to load')
  return columns
}

type Info = Parameters<import('../src/core/columns.ts').ColumnDef['format']>[0]

const ids = (cs: { id: string }[]) => cs.map((c) => c.id)

describe('column registry', { skip: !columns }, () => {
  test('defaultColumnConfig lists every registered column, size/type/modified visible', () => {
    const cfg = cols().defaultColumnConfig()
    assert.deepEqual(ids(cfg), ids(cols().COLUMN_DEFS))
    assert.deepEqual(
      cfg.filter((c) => c.visible).map((c) => c.id),
      ['size', 'type', 'modified'],
    )
  })

  test('COLUMN_DEF indexes every definition by id', () => {
    for (const d of cols().COLUMN_DEFS) assert.equal(cols().COLUMN_DEF[d.id], d)
    assert.equal(Object.keys(cols().COLUMN_DEF).length, cols().COLUMN_DEFS.length)
  })

  test('the Trash column stays out of the chooser registry', () => {
    assert.equal(cols().COLUMN_DEF['orig-location'], undefined)
    assert.equal(cols().TRASH_COLUMN.id, 'orig-location')
  })

  test('tags column falls back to the xattr snapshot, trimmed and comma-joined', () => {
    const tags = cols().COLUMN_DEF.tags
    const info = {
      getAttributeString: (k: string) => (k === 'xattr::xdg.tags' ? ' red, ,blue ' : null),
    }
    assert.equal(tags.format(info as unknown as Info), 'red, blue')
    assert.equal(tags.format({} as unknown as Info), '')
  })

  test('installLookups swaps the lookup the tags column uses; resetLookups restores it', async () => {
    const { installLookups, resetLookups } = await import('../src/core/lookups.ts')
    const tags = cols().COLUMN_DEF.tags
    installLookups({ tagsText: () => 'live' })
    try {
      assert.equal(tags.format({} as unknown as Info), 'live')
    } finally {
      resetLookups()
    }
    assert.equal(tags.format({} as unknown as Info), '')
  })
})

describe('normalizeColumns', { skip: !columns }, () => {
  test('keeps saved order and visibility for known columns', () => {
    const out = cols().normalizeColumns([
      { id: 'modified', visible: true },
      { id: 'size', visible: false },
    ])
    assert.deepEqual(out.slice(0, 2), [
      { id: 'modified', visible: true },
      { id: 'size', visible: false },
    ])
  })

  test('appends columns the config lacks, hidden, in registry order', () => {
    const out = cols().normalizeColumns([{ id: 'owner', visible: true }])
    assert.deepEqual(ids(out), ['owner', ...ids(cols().COLUMN_DEFS).filter((i) => i !== 'owner')])
    assert.ok(out.slice(1).every((c) => c.visible === false))
  })

  test('drops unknown ids, including the trash column', () => {
    const out = cols().normalizeColumns([
      { id: 'bogus', visible: true },
      { id: 'orig-location', visible: true },
    ])
    assert.deepEqual(ids(out), ids(cols().COLUMN_DEFS))
  })

  test('keeps only the first of a duplicated id', () => {
    const out = cols().normalizeColumns([
      { id: 'size', visible: true },
      { id: 'size', visible: false },
    ])
    assert.equal(out.filter((c) => c.id === 'size').length, 1)
    assert.equal(out[0].visible, true)
  })

  test('coerces a truthy/falsy visible flag to a boolean', () => {
    const out = cols().normalizeColumns([
      { id: 'size', visible: 1 as unknown as boolean },
      { id: 'type', visible: undefined as unknown as boolean },
    ])
    assert.deepEqual(out.slice(0, 2), [
      { id: 'size', visible: true },
      { id: 'type', visible: false },
    ])
  })

  test('an empty config yields every column hidden', () => {
    const out = cols().normalizeColumns([])
    assert.deepEqual(ids(out), ids(cols().COLUMN_DEFS))
    assert.ok(out.every((c) => !c.visible))
  })
})
