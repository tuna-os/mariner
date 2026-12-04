import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import { installLookups, lookups, resetLookups } from '../src/core/lookups.ts'

/* lookups.ts has no gi: imports, so this suite runs without node-gtk. */
const info = {} as never

describe('core lookups', () => {
  afterEach(resetLookups)

  test('defaults are inert without any service imported', () => {
    assert.equal(lookups.dirSizeBytes(info), null)
    assert.equal(lookups.dirSizePending(info), false)
    assert.equal(lookups.tagsText(info), '')
  })

  test('default tags text reads the xattr snapshot', () => {
    const i = { getAttributeString: () => ' a, ,b ' } as never
    assert.equal(lookups.tagsText(i), 'a, b')
  })

  test('installLookups overrides only the given entries; resetLookups restores', () => {
    installLookups({ dirSizeBytes: () => 42 })
    assert.equal(lookups.dirSizeBytes(info), 42)
    assert.equal(lookups.dirSizePending(info), false)
    resetLookups()
    assert.equal(lookups.dirSizeBytes(info), null)
  })
})
