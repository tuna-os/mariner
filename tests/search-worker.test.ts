import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

/* The name-search worker runs as its own process and is pure node, so these
 * tests run the real script and read its stdout, the way search-service.ts
 * does. process-start.test.ts only checks that a query starting with `-` is
 * not read as a node option. */

const WORKER = fileURLToPath(new URL('../src/workers/search-worker.ts', import.meta.url))

let root = ''

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mariner-search-worker-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const touch = (...parts: string[]) => writeFileSync(join(root, ...parts), '')

/* Paths the worker printed, in order; each line is a JSON-encoded string. */
function search(query: string, showHidden = false, dir = root): string[] {
  const run = spawnSync(process.execPath, [WORKER, dir, query, showHidden ? '1' : '0'], {
    encoding: 'utf8',
  })
  assert.equal(run.status, 0, run.stderr)
  return run.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}

describe('search-worker name matching', () => {
  test('matches a substring of the name, ignoring case', () => {
    touch('Report.TXT')
    touch('notes.md')
    assert.deepEqual(search('port'), [join(root, 'Report.TXT')])
    assert.deepEqual(search('PORT'), [join(root, 'Report.TXT')])
    assert.deepEqual(search('txt'), [join(root, 'Report.TXT')])
  })

  test('matches the entry name only, not the directories above it', () => {
    mkdirSync(join(root, 'needle-dir'))
    touch('needle-dir', 'plain.txt')
    assert.deepEqual(search('needle'), [join(root, 'needle-dir')])
  })

  test('an empty query lists every entry', () => {
    mkdirSync(join(root, 'd'))
    touch('a')
    touch('d', 'b')
    assert.deepEqual(search('').sort(), [join(root, 'a'), join(root, 'd'), join(root, 'd', 'b')])
  })

  test('prints a name with a newline in it as one JSON line', () => {
    touch('two\nlines')
    assert.deepEqual(search('lines'), [join(root, 'two\nlines')])
  })

  test('a root with no match prints nothing and exits 0', () => {
    touch('a')
    assert.deepEqual(search('zzz'), [])
  })
})

describe('search-worker hidden entries', () => {
  test('skips hidden files, and does not descend into hidden directories', () => {
    touch('.secret-match')
    mkdirSync(join(root, '.cache'))
    touch('.cache', 'match-inside-hidden')
    touch('match')
    assert.deepEqual(search('match'), [join(root, 'match')])
  })

  test('lists them when hidden entries are shown', () => {
    touch('.secret-match')
    mkdirSync(join(root, '.cache'))
    touch('.cache', 'match-inside-hidden')
    touch('match')
    assert.deepEqual(search('match', true).sort(), [
      join(root, '.cache', 'match-inside-hidden'),
      join(root, '.secret-match'),
      join(root, 'match'),
    ])
  })
})

describe('search-worker walk order', () => {
  test('every match at one depth comes before any match one level deeper', () => {
    /* Both branches go deeper, so a depth-first walk misorders them whichever
     * one readdir lists first. */
    mkdirSync(join(root, 'a', 'deep'), { recursive: true })
    mkdirSync(join(root, 'b', 'deep'), { recursive: true })
    touch('a', 'deep', 'hit-3a')
    touch('b', 'deep', 'hit-3b')
    touch('a', 'hit-2a')
    touch('b', 'hit-2b')
    touch('hit-1')
    const found = search('hit')
    const depth = (p: string) => p.slice(root.length).split('/').length - 1
    assert.equal(found.length, 5)
    assert.deepEqual(
      found.map(depth),
      [...found.map(depth)].sort((x, y) => x - y),
      JSON.stringify(found),
    )
    assert.equal(found[0], join(root, 'hit-1'))
    assert.deepEqual(found.slice(3).sort(), [
      join(root, 'a', 'deep', 'hit-3a'),
      join(root, 'b', 'deep', 'hit-3b'),
    ])
  })
})

describe('search-worker symlinks and unreadable directories', () => {
  test('lists a symlinked directory by name but does not walk into it', () => {
    mkdirSync(join(root, 'real'))
    touch('real', 'inner-hit')
    symlinkSync(join(root, 'real'), join(root, 'link-hit'))
    assert.deepEqual(search('hit').sort(), [
      join(root, 'link-hit'),
      join(root, 'real', 'inner-hit'),
    ])
  })

  test('a symlink cycle ends instead of looping', () => {
    mkdirSync(join(root, 'loop'))
    symlinkSync(root, join(root, 'loop', 'back'))
    touch('loop', 'hit')
    assert.deepEqual(search('hit'), [join(root, 'loop', 'hit')])
  })

  test('skips a directory it cannot open and keeps going', (t) => {
    if (process.getuid?.() === 0) return t.skip('root opens any directory')
    mkdirSync(join(root, 'locked'))
    touch('locked', 'hit-hidden-from-us')
    touch('hit-visible')
    chmodSync(join(root, 'locked'), 0o000)
    try {
      assert.deepEqual(search('hit'), [join(root, 'hit-visible')])
    } finally {
      chmodSync(join(root, 'locked'), 0o700)
    }
  })

  test('a root that does not exist prints nothing and exits 0', () => {
    assert.deepEqual(search('x', false, join(root, 'missing')), [])
  })
})
