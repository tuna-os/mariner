import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { compressArgv, extractArgv } from '../src/core/archive-argv.ts'
import {
  contentSearchArgv,
  duArgv,
  hostTerminalProbeArgv,
  nameSearchArgv,
  terminalArgv,
  updateDesktopDatabaseArgv,
} from '../src/core/process-argv.ts'

/* Mariner starts other programs: archive tools, du, ripgrep, a terminal. A
 * file name, a folder name or a string from a D-Bus call can begin with `-`
 * (or `@`), and a program reads such an argument as an option. A file named
 * `-TTcmd` once ran a command through zip that way.
 *
 * So every place that starts a process is on the list below, next to the
 * function that builds its command line, and each of those functions has a
 * check further down that feeds it such values. A process started from a place
 * that is not on the list fails the first test. To add one: build its argv in
 * a function in src/core, add the place and the function to SITES, and add the
 * function's check to HOSTILE in the same change. */

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/* What a call that starts a process looks like in this code base. */
const STARTS = [
  /\bnew ProcessStream\(/g,
  /\bGio\.Subprocess\.new\w*\(/g,
  /\.spawnv\(/g,
  /\bGLib\.spawn\w*\(/g,
  /\bcreateFromCommandline\(/g,
  /(?<![.\w])(?:spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)\(/g,
]

interface Site {
  /* Each call in the file, as written, up to the end of its argv argument. */
  calls: string[]
  /* The functions that build the argv of those calls. The file calls each. */
  builders: (keyof typeof HOSTILE)[]
  /* For a call with no builder: why its argv holds no outside text. */
  why?: string
}

const SITES: Record<string, Site> = {
  'src/core/process-stream.ts': {
    calls: ['.spawnv(this.argv)', 'Gio.Subprocess.new(this.argv, flags)'],
    builders: [],
    why: 'ProcessStream starts the argv it was constructed with; each `new ProcessStream(` is listed here',
  },
  'src/services/archive-service.ts': {
    calls: ['new ProcessStream(argv, {', 'new ProcessStream(argv, {'],
    builders: ['compressArgv', 'extractArgv'],
  },
  'src/services/dir-size-service.ts': {
    calls: ['new ProcessStream(duArgv(root, MAX_DEPTH), {'],
    builders: ['duArgv'],
  },
  'src/services/search-service.ts': {
    calls: ['new ProcessStream(argv)'],
    builders: ['contentSearchArgv', 'nameSearchArgv'],
  },
  'src/services/terminal.ts': {
    calls: ['Gio.Subprocess.new(\n      hostTerminalProbeArgv(names),', '.spawnv(argv)'],
    builders: ['hostTerminalProbeArgv', 'terminalArgv'],
  },
  'src/cli/desktop-entry.ts': {
    calls: ['spawnSync(program, args, {'],
    builders: ['updateDesktopDatabaseArgv'],
  },
  'src/ui/command-bar.ts': {
    calls: ["new ProcessStream([shell, '-c', command], {"],
    builders: [],
    why: 'runs the line the user typed after `!` in their own shell, as one argument; no name from a file or a call is in it',
  },
  'data/filemanager1.js': {
    calls: ['GLib.spawn_async(null, argv, envp,'],
    builders: ['onlyUris'],
  },
}

/* Values a program would read as an option, a list file or a remote archive. */
const HOSTILE_VALUES = [
  '-x',
  '--help',
  '-TTsh x.sh #',
  '--checkpoint-action=exec=sh x.sh',
  '@list',
  'host:archive',
]

function afterEndOfOptions(argv: string[], value: string): boolean {
  const end = argv.indexOf('--')
  return end !== -1 && argv.indexOf(value) > end
}

/* The arguments of `argv` that differ from `plain`, position by position. */
function changed(plain: string[], argv: string[]): string[] {
  assert.equal(argv.length, plain.length, JSON.stringify(argv))
  return argv.filter((arg, i) => arg !== plain[i])
}

/* One check per builder. Each feeds the builder HOSTILE_VALUES in every
 * position that takes outside text, and asserts that the value lands after
 * `--`, is part of an absolute path, or is refused. */
const HOSTILE = {
  compressArgv(): void {
    for (const format of ['zip', 'tar.gz', 'tar.xz', '7z'] as const) {
      const argv = compressArgv(format, '/tmp/out', HOSTILE_VALUES)
      for (const value of HOSTILE_VALUES)
        assert.ok(afterEndOfOptions(argv, value), `${format}: ${JSON.stringify(argv)}`)
    }
  },

  extractArgv(): void {
    for (const ext of ['7z', 'zip', 'jar', 'tar', 'tar.gz', 'tgz', 'tar.zst', 'rar']) {
      for (const value of HOSTILE_VALUES) {
        /* A path that is not absolute is refused, as archive or as folder. */
        assert.equal(extractArgv(`${value}.${ext}`, '/tmp/dest'), null)
        assert.equal(extractArgv(`/tmp/a.${ext}`, value), null)
        /* As a name inside absolute paths, it only ever follows a `/`: the
         * arguments that differ from those for a plain name are paths. */
        const plain = extractArgv(`/tmp/a.${ext}`, '/tmp/dest')
        const commands = extractArgv(`/tmp/${value}.${ext}`, `/tmp/${value}`)
        assert.ok(plain && commands, `no command for .${ext}`)
        assert.deepEqual(
          changed(plain.list ?? [], commands.list ?? []),
          commands.list ? [`/tmp/${value}.${ext}`] : [],
        )
        assert.deepEqual(
          changed(plain.extract, commands.extract).sort(),
          [`/tmp/${value}.${ext}`, ext === '7z' ? `-o/tmp/${value}` : `/tmp/${value}`].sort(),
        )
      }
    }
    assert.equal(extractArgv('/tmp/a.txt', '/tmp/dest'), null)
  },

  duArgv(): void {
    for (const value of HOSTILE_VALUES) {
      const argv = duArgv(value, 3)
      assert.ok(afterEndOfOptions(argv, value), JSON.stringify(argv))
    }
  },

  contentSearchArgv(): void {
    for (const value of HOSTILE_VALUES)
      for (const showHidden of [false, true]) {
        const argv = contentSearchArgv('/usr/bin/rg', value, `/tmp/${value}`, showHidden)
        assert.ok(afterEndOfOptions(argv, value), JSON.stringify(argv))
        assert.ok(afterEndOfOptions(argv, `/tmp/${value}`), JSON.stringify(argv))
        assert.equal(
          afterEndOfOptions(contentSearchArgv('/usr/bin/rg', 'q', value, showHidden), value),
          true,
        )
      }
  },

  nameSearchArgv(): void {
    const worker = join(ROOT, 'src/workers/search-worker.ts')
    for (const value of HOSTILE_VALUES) {
      /* The root is a path the worker walks: only an absolute one. */
      assert.equal(nameSearchArgv(process.execPath, worker, value, 'q', false), null)
      assert.equal(nameSearchArgv(process.execPath, `./${value}`, '/tmp', 'q', false), null)
      /* The query comes after the script path, where node reads no option. */
      const argv = nameSearchArgv(process.execPath, worker, '/tmp', value, true)
      assert.deepEqual(argv, [process.execPath, worker, '/tmp', value, '1'])
    }
    /* The same with the real worker: `--version` as the query finds the file
     * of that name, and node does not print its version. */
    const dir = mkdtempSync(join(tmpdir(), 'mariner-process-start-'))
    try {
      writeFileSync(join(dir, '--version'), '')
      writeFileSync(join(dir, 'other'), '')
      const argv = nameSearchArgv(process.execPath, worker, dir, '--version', false)
      assert.ok(argv)
      const run = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8' })
      assert.equal(run.status, 0, run.stderr)
      assert.deepEqual(
        run.stdout
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line)),
        [join(dir, '--version')],
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },

  terminalArgv(): void {
    const templates = [
      ['ptyxis', '--working-directory', '%d', '--', 'sh', '-c', '%c'],
      ['gnome-terminal', '--working-directory=%d', '--', 'sh', '-c', '%c'],
      ['xterm', '-e', 'sh', '-c', '%c'],
    ]
    for (const template of templates)
      for (const value of HOSTILE_VALUES) {
        /* A folder that is not an absolute path is refused. */
        assert.equal(terminalArgv(template, value, 'ls', false), null)
        assert.equal(terminalArgv(template, value, 'ls', true), null)
        /* A folder name only ever follows a `/`, alone or as `--option=/…`:
         * the arguments that differ from those for a plain name are such. */
        for (const viaHost of [false, true]) {
          const plain = terminalArgv(template, '/tmp/d', 'ls', viaHost)
          const argv = terminalArgv(template, `/tmp/${value}`, 'ls', viaHost)
          assert.ok(plain && argv)
          for (const arg of changed(plain, argv))
            assert.match(arg, /^(--[a-z-]+=)?\/tmp\//, JSON.stringify(argv))
          assert.deepEqual(argv.slice(-3), ['sh', '-c', 'ls'])
        }
      }
    /* Inside a Flatpak the same command line goes to the host. */
    assert.deepEqual(terminalArgv(templates[2], '/tmp/d', 'ls', true), [
      'flatpak-spawn',
      '--host',
      '--directory=/tmp/d',
      'xterm',
      '-e',
      'sh',
      '-c',
      'ls',
    ])
    /* A folder named after a placeholder stays a folder name, and the command
     * stays one argument whatever it holds. */
    assert.deepEqual(terminalArgv(templates[0], '/tmp/%c', 'echo %d; ls -la', false), [
      'ptyxis',
      '--working-directory',
      '/tmp/%c',
      '--',
      'sh',
      '-c',
      'echo %d; ls -la',
    ])
    assert.equal(terminalArgv([], '/tmp', 'ls', false), null)
  },

  hostTerminalProbeArgv(): void {
    const argv = hostTerminalProbeArgv([
      'ptyxis',
      'gnome-terminal',
      ...HOSTILE_VALUES,
      'x; id',
      '$(id)',
    ])
    assert.deepEqual(argv, [
      'flatpak-spawn',
      '--host',
      'sh',
      '-c',
      'command -v ptyxis gnome-terminal',
    ])
  },

  updateDesktopDatabaseArgv(): void {
    for (const value of HOSTILE_VALUES) {
      const argv = updateDesktopDatabaseArgv(value)
      assert.equal(argv.length, 2)
      assert.equal(argv[0], 'update-desktop-database')
      assert.ok(argv[1].startsWith('/') && argv[1].endsWith(`/${value}`), JSON.stringify(argv))
    }
  },

  /* data/filemanager1.js is a gjs script, so its filter is read out of the
   * file. tests/filemanager1.test.ts runs the whole script. */
  onlyUris(): void {
    const source = readFileSync(join(ROOT, 'data/filemanager1.js'), 'utf8')
    const body = /\nfunction onlyUris\(values\) \{\n([\s\S]*?)\n\}\n/.exec(source)
    assert.ok(body, 'data/filemanager1.js has no onlyUris(values)')
    const onlyUris = new Function('values', body[1]) as (values: string[]) => string[]
    const uris = ['file:///tmp/a', 'trash:///']
    assert.deepEqual(onlyUris([...HOSTILE_VALUES.slice(0, 5), ...uris, '/tmp/a', '']), uris)
  },
}

/* ---- Finding the calls ---- */

/* The search reads the source as text. It does not skip comments: telling a
 * comment from a string such as a glob takes a parser, and a wrong guess would
 * hide code. A comment that spells out a call is therefore counted too. */

interface Found {
  file: string
  line: number
  text: string
}

function findStarts(file: string, code: string): Found[] {
  const found: Found[] = []
  for (const pattern of STARTS)
    for (const match of code.matchAll(pattern))
      found.push({
        file,
        line: code.slice(0, match.index).split('\n').length,
        text: code.slice(match.index),
      })
  return found.sort((a, b) => a.line - b.line)
}

function sourceFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) files.push(...sourceFiles(path))
    else if (/\.(ts|js|mjs|cjs)$/.test(entry.name)) files.push(path)
  }
  return files
}

const found = ['src', 'data', 'bin']
  .flatMap(sourceFiles)
  .flatMap((file) => findStarts(file, readFileSync(join(ROOT, file), 'utf8')))

describe('places that start a process', () => {
  test('the search finds each form of call, and not a method named exec', () => {
    const forms = [
      'new ProcessStream(argv)',
      'Gio.Subprocess.new(argv, flags)',
      'launcher.spawnv(argv)',
      'GLib.spawn_async(null, argv, null, 0, null)',
      'GLib.spawnCommandLineAsync(line)',
      'Gio.AppInfo.createFromCommandline(line, null, 0)',
      "spawnSync('tool', args)",
      'execFile(tool, args)',
    ]
    for (const form of forms)
      assert.equal(findStarts('x.ts', `const a = 1\n${form}\n`).length, 1, form)
    const quiet =
      'pattern.exec(line)\ndb.exec(sql)\nspawnTerminal(dir)\nimport { spawnSync } from "x"\n'
    assert.deepEqual(findStarts('x.ts', quiet), [])
  })

  test('every call that starts a process is on the list', () => {
    const unlisted = found.filter(
      (f) => !SITES[f.file]?.calls.some((call) => f.text.startsWith(call)),
    )
    assert.deepEqual(
      unlisted.map((f) => `${f.file}:${f.line}: ${f.text.split('\n')[0]}`),
      [],
      'a new place starts a process: build its argv in a function in src/core, then add the place to SITES and a check of that function to HOSTILE',
    )
  })

  test('the list holds no call that is gone', () => {
    for (const [file, site] of Object.entries(SITES)) {
      const texts = found.filter((f) => f.file === file).map((f) => f.text)
      assert.equal(texts.length, site.calls.length, `${file}: number of calls`)
      for (const call of site.calls)
        assert.equal(
          texts.filter((text) => text.startsWith(call)).length,
          site.calls.filter((other) => other === call).length,
          `${file}: ${call}`,
        )
    }
  })

  test('each listed place calls the functions named for it, or says why it needs none', () => {
    for (const [file, site] of Object.entries(SITES)) {
      const code = readFileSync(join(ROOT, file), 'utf8')
      for (const builder of site.builders)
        assert.ok(code.includes(`${builder}(`), `${file} does not call ${builder}`)
      assert.equal(site.builders.length === 0, site.why !== undefined, file)
    }
  })
})

describe('command lines hold outside text only where it cannot be an option', () => {
  for (const [builder, check] of Object.entries(HOSTILE)) test(builder, check)

  test('every function with a check is named by a place on the list', () => {
    const named = new Set(Object.values(SITES).flatMap((site) => site.builders))
    assert.deepEqual([...named].sort(), Object.keys(HOSTILE).sort())
  })
})
