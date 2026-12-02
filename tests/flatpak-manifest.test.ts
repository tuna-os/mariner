import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

/* The Flatpak carries its own `7z`, and Mariner runs it on archives from
 * anywhere ("Extract Here", and the listing before it). The module used to
 * build p7zip 17.05, whose code base stops at 7-Zip 21: it creates symbolic
 * links that point outside the extraction folder. 7-Zip refuses those from
 * 25.01 on ("Dangerous link path was ignored"), so that release is the floor. */

interface Source {
  url?: string
  sha256?: string
  'only-arches'?: string[]
}
interface Module {
  name: string
  'build-commands'?: string[]
  sources?: Source[]
}

const MIN_VERSION = [25, 1]
const RELEASE_URL = /^https:\/\/github\.com\/ip7z\/7zip\/releases\/download\/(\d+)\.(\d+)\//

const manifest = JSON.parse(
  readFileSync(new URL('../org.tunaos.mariner.json', import.meta.url), 'utf8'),
)
const sevenZip: Module | undefined = manifest.modules.find(
  (m: Module | string) => typeof m !== 'string' && m.name === '7z',
)

describe('Flatpak 7z module', () => {
  test('every source is an upstream 7-Zip release at 25.01 or newer', () => {
    assert.ok(sevenZip, 'the manifest has no "7z" module')
    const sources = sevenZip.sources ?? []
    assert.ok(sources.length > 0, 'the "7z" module has no sources')
    for (const source of sources) {
      const m = RELEASE_URL.exec(source.url ?? '')
      assert.ok(m, `not an ip7z/7zip release: ${source.url}`)
      const [major, minor] = [Number(m[1]), Number(m[2])]
      const newEnough =
        major > MIN_VERSION[0] || (major === MIN_VERSION[0] && minor >= MIN_VERSION[1])
      assert.ok(newEnough, `7-Zip ${m[1]}.${m[2]} is older than 25.01`)
      assert.match(source.sha256 ?? '', /^[0-9a-f]{64}$/, `no sha256 for ${source.url}`)
    }
  })

  test('both published architectures have a source', () => {
    const arches = (sevenZip?.sources ?? []).flatMap((s) => s['only-arches'] ?? [])
    assert.deepEqual(arches.sort(), ['aarch64', 'x86_64'])
  })

  test('the binary is installed under the name the archive service runs', () => {
    const commands = sevenZip?.['build-commands'] ?? []
    assert.ok(
      commands.some((c) => /\/app\/bin\/7z$/.test(c) && c.startsWith('install ')),
      `nothing installs /app/bin/7z: ${JSON.stringify(commands)}`,
    )
  })
})

/* The Flatpak build has no network: `npm ci --offline` reads every tarball
 * from a cache that the `mariner` module's sources lay out. Those sources are
 * packaging/npm-sources.json, inlined. A package-lock.json change that does
 * not regenerate both leaves the build without a tarball the lock asks for. */

interface NpmSource {
  type: string
  url?: string
  sha512?: string
  contents?: string
}
interface LockPackage {
  resolved?: string
  integrity?: string
  link?: boolean
}

const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'))
const generated: NpmSource[] = JSON.parse(
  readFileSync(new URL('../packaging/npm-sources.json', import.meta.url), 'utf8'),
)
const mariner = manifest.modules.find(
  (m: Module | string) => typeof m !== 'string' && m.name === 'mariner',
)
const inlined: NpmSource[] = (mariner?.sources ?? []).filter(
  (s: { type?: string }) => s.type !== 'dir',
)

/* URL -> sha512 in hex, for every tarball the lock installs. */
const locked = new Map<string, string>()
for (const [path, entry] of Object.entries(lock.packages as Record<string, LockPackage>)) {
  if (path === '' || entry.link) continue
  const [algorithm, digest] = (entry.integrity ?? '').split('-')
  assert.equal(algorithm, 'sha512', `${path} has no sha512 integrity`)
  locked.set(entry.resolved ?? '', Buffer.from(digest, 'base64').toString('hex'))
}

function tarballs(sources: NpmSource[]): Map<string, string> {
  const found = new Map<string, string>()
  for (const s of sources) if (s.type === 'file') found.set(s.url ?? '', s.sha512 ?? '')
  return found
}

/* URL -> integrity, from the cache index entries that let npm find a tarball. */
function indexed(sources: NpmSource[]): Map<string, string> {
  const found = new Map<string, string>()
  for (const s of sources) {
    if (s.type !== 'inline') continue
    const record = JSON.parse((s.contents ?? '').split('\t')[1])
    found.set(record.metadata.url, record.integrity)
  }
  return found
}

describe('Flatpak npm sources', () => {
  test('packaging/npm-sources.json holds the tarballs of package-lock.json, and no other', () => {
    assert.ok(locked.size > 0, 'package-lock.json names no package')
    assert.deepEqual([...tarballs(generated)].sort(), [...locked].sort())
  })

  test('each tarball has a cache index entry with the integrity of the lock', () => {
    const index = indexed(generated)
    assert.equal(index.size, locked.size)
    for (const [url, hex] of locked) {
      const integrity = index.get(url) ?? ''
      assert.equal(Buffer.from(integrity.slice('sha512-'.length), 'base64').toString('hex'), hex)
    }
  })

  test('the manifest inlines packaging/npm-sources.json unchanged', () => {
    assert.ok(mariner, 'the manifest has no "mariner" module')
    assert.deepEqual(inlined, generated)
  })
})
