export type ArchiveFormat = 'zip' | 'tar.xz' | 'tar.gz' | '7z'

/* argv for the Compress action. Pure (no GTK), so tests/ can import it.
 *
 * `names` are basenames read from the filesystem, so they are untrusted: a file
 * can be called `-m`, `-TTcmd` or `@list`. Every tool therefore gets `--` before
 * the names, which ends option parsing (and, for 7z, @listfile parsing).
 * Without it, zip runs the command carried by a `-T` + `-TTcmd` pair of names,
 * zip `-m` and 7z `-sdel` delete the files being archived, and 7z `@list` adds
 * whatever paths the file `list` names.
 *
 * A symbolic link is stored as a link. tar does that by default; zip needs `-y`
 * and 7z needs `-snl`. Without them both store what the link points to, and for
 * a link to a directory the whole directory, so a folder from someone else
 * could pull the user's own files into the archive. */
export function compressArgv(format: ArchiveFormat, out: string, names: string[]): string[] {
  switch (format) {
    case 'zip':
      return ['zip', '-r', '-y', out, '--', ...names]
    case 'tar.gz':
      return ['tar', '-czf', out, '--', ...names]
    case 'tar.xz':
      return ['tar', '-cJf', out, '--', ...names]
    case '7z':
      return ['7z', 'a', '-snl', out, '--', ...names]
  }
}

/* The command lines that unpack one archive into `dest`. `list` prints one
 * line per entry and gives the total for the progress bar; it is null for the
 * formats where counting would cost a full decompression. `lines` names the
 * output format of `extract` that reports one unpacked entry per line. */
export interface ExtractCommands {
  list: string[] | null
  extract: string[]
  lines: '7z' | 'unzip' | 'tar' | null
}

/* argv for Extract. Pure (no GTK), so tests/ can import it. null when the
 * format is not supported, or when a path is not absolute.
 *
 * The archive's name comes from the filesystem. As an absolute path it begins
 * with `/`, so no tool reads it as an option or as a 7z list file, and tar
 * does not read `host:name` as an archive on another machine (it does that
 * for a name with a colon and no slash before it). */
export function extractArgv(path: string, dest: string): ExtractCommands | null {
  if (!path.startsWith('/') || !dest.startsWith('/')) return null
  const p = path.toLowerCase()
  if (p.endsWith('.7z'))
    return {
      list: ['7z', 'l', '-ba', path],
      extract: ['7z', 'x', '-y', '-bd', '-bb1', `-o${dest}`, path],
      lines: '7z',
    }
  if (p.endsWith('.zip') || p.endsWith('.jar'))
    return {
      list: ['unzip', '-Z1', path],
      extract: ['unzip', '-o', path, '-d', dest],
      lines: 'unzip',
    }
  if (p.endsWith('.tar'))
    return {
      list: ['tar', '-tf', path],
      extract: ['tar', '-xvf', path, '-C', dest],
      lines: 'tar',
    }
  if (/\.(tar\.(gz|bz2|xz|zst)|tgz|tbz2?|txz)$/.test(p))
    return { list: null, extract: ['tar', '-xf', path, '-C', dest], lines: null }
  if (p.endsWith('.rar'))
    return { list: null, extract: ['unar', '-f', '-o', dest, path], lines: null }
  return null
}

/* File names "Extract Here" treats as archives. */
export const ARCHIVE_RE = /\.(zip|tar|tar\.gz|tgz|tar\.bz2|tbz2?|tar\.xz|txz|tar\.zst|7z|rar|jar)$/i

/* Name of the folder an archive is extracted into: the archive's name without
 * its extension, with a counter from the second attempt on (the caller asks
 * again while the name is taken). Pure, so tests/ can import it.
 *
 * The name comes from the filesystem. `.zip`, `..zip` and `...zip` leave a stem
 * that is empty, `.` or `..`, which would name the folder being viewed or its
 * parent instead of a new folder, so those fall back to a fixed name. */
export function extractFolderName(archiveName: string, attempt = 1): string {
  const stem = archiveName.replace(ARCHIVE_RE, '')
  const base = stem === '' || stem === '.' || stem === '..' ? 'Archive' : stem
  return attempt > 1 ? `${base} (${attempt})` : base
}
