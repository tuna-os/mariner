import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

/* FileOperations reaches the tag index only through the injected TagsMutator.
 * file-operations.ts imports gi: modules, so this suite reads the source: a
 * direct tagsService call cannot come back without a test failing in the job
 * that runs everywhere. */

const source = readFileSync(new URL('../src/services/file-operations.ts', import.meta.url), 'utf8')

describe('file operations tag mutation goes through TagsMutator', () => {
  test('tagsService is only the constructor default', () => {
    const uses = source.split('\n').filter((l) => /\btagsService\b/.test(l) && !l.startsWith('import') && !/^\s*(\/?\*|\/\/)/.test(l))
    assert.equal(uses.length, 1)
    assert.match(uses[0], /constructor\(tags: TagsMutator = tagsService\)/)
  })

  test('move, delete, trash and rename each call the mutator', () => {
    assert.equal((source.match(/tags\.rekeyFile\(/g) ?? []).length, 2)
    assert.equal((source.match(/tags\.deleteFile\(/g) ?? []).length, 2)
  })
})
