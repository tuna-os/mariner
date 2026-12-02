import { resolve } from 'node:path'

/* Command lines for the programs Mariner starts, apart from the archive tools
 * (archive-argv.ts). Pure (no GTK), so tests/ can import them, and
 * tests/process-start.test.ts lists every place that starts a process next to
 * the function here that builds its command line.
 *
 * A folder or file name comes from the filesystem, so it can begin with `-`
 * (or `@`), and a program reads such an argument as an option. Each function
 * therefore puts outside text after `--`, or takes it only as an absolute
 * path, or does not use it. */

function isAbsolutePath(path: string): boolean {
  return path.startsWith('/')
}

/* `du` over one folder, for the folder-size column. */
export function duArgv(root: string, maxDepth: number): string[] {
  return ['du', '-B1', '--apparent-size', `--max-depth=${maxDepth}`, '--', root]
}

/* ripgrep flags for content search: emit each matching file once, treat the
 * query as a literal case-insensitive substring (mirroring the name search),
 * search everything the user can see (--no-ignore), and keep stderr clean
 * (--no-messages) since ProcessStream treats any stderr as an error. */
const RG_FLAGS = [
  '--files-with-matches',
  '--fixed-strings',
  '--ignore-case',
  '--no-messages',
  '--no-ignore',
]

/* Content search: `rg` is the path of ripgrep, `query` what the user typed. */
export function contentSearchArgv(
  rg: string,
  query: string,
  root: string,
  showHidden: boolean,
): string[] {
  return [rg, ...RG_FLAGS, ...(showHidden ? ['--hidden'] : []), '--', query, root]
}

/* Name search: node runs the search worker. node reads no option after the
 * script path, and the worker takes its three arguments by position, so the
 * query cannot be an option to either. The root is a path the worker walks;
 * null when it is not absolute. */
export function nameSearchArgv(
  node: string,
  worker: string,
  root: string,
  query: string,
  showHidden: boolean,
): string[] | null {
  if (!isAbsolutePath(worker) || !isAbsolutePath(root)) return null
  return [node, worker, root, query, showHidden ? '1' : '0']
}

/* A terminal emulator, from a command template already split into arguments.
 * `%d` stands for the working directory and `%c` for the shell command line,
 * each inside one argument. The directory is taken only as an absolute path,
 * so `--working-directory %d` cannot be handed an option; null otherwise.
 *
 * Both placeholders are replaced in one pass. A folder whose name holds `%c`
 * then stays a folder name, and does not get the command written into it.
 *
 * Inside a Flatpak (`viaHost`) the emulators are on the host, so the command
 * line is handed to `flatpak-spawn --host`. */
export function terminalArgv(
  template: string[],
  dir: string,
  command: string,
  viaHost: boolean,
): string[] | null {
  if (!template.length || !isAbsolutePath(dir)) return null
  const argv = template.map((part) =>
    part.replace(/%[dc]/g, (placeholder) => (placeholder === '%d' ? dir : command)),
  )
  return viaHost ? ['flatpak-spawn', '--host', `--directory=${dir}`, ...argv] : argv
}

/* Asks the host which of the known terminal emulators exists. The names go
 * into a shell command line, so only plain program names are passed on. */
export function hostTerminalProbeArgv(names: string[]): string[] {
  const plain = names.filter((name) => /^[a-z][a-z0-9-]*$/.test(name))
  return ['flatpak-spawn', '--host', 'sh', '-c', `command -v ${plain.join(' ')}`]
}

/* Refreshes the desktop database after the launcher entry changed. The folder
 * derives from XDG_DATA_HOME; it is passed as an absolute path. */
export function updateDesktopDatabaseArgv(applicationsDir: string): string[] {
  return ['update-desktop-database', resolve(applicationsDir)]
}
