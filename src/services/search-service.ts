import { fileURLToPath } from 'node:url'
import GLib from 'gi:GLib-2.0'
import Gio from 'gi:Gio-2.0'
import { EventEmitter } from '../core/emitter.ts'
import { modifiedUnix } from '../core/format.ts'
import { ATTRS, fileForPath } from '../core/gio.ts'
import { contentSearchArgv, nameSearchArgv } from '../core/process-argv.ts'
import { ProcessStream } from '../core/process-stream.ts'
import { timeOperation } from '../core/telemetry.ts'
import type { Entry, GFile, GFileInfo, SearchFilter } from '../core/types.ts'
import { tagsService } from './tags-service.ts'

const DOCUMENT_RE = /officedocument|opendocument|msword|pdf|rtf|ebook|epub/

/* Whether a resolved entry passes the rich-search filter (category + date +
 * tag intersection). The caller heals the tag index from the entry's xattr
 * first, so tagsOf sees files tagged outside Mariner too. */
function matchesFilter(info: GFileInfo, file: GFile, filter: SearchFilter | null): boolean {
  if (!filter) return true
  if (filter.since && modifiedUnix(info) < filter.since) return false
  if (filter.tags?.length) {
    const have = tagsService.tagsOf(file.getUri())
    if (!filter.tags.every((t) => have.includes(t))) return false
  }
  const ct = info.getContentType() || ''
  switch (filter.category) {
    case 'folder':
      return info.getFileType() === Gio.FileType.DIRECTORY
    case 'image':
      return ct.startsWith('image/')
    case 'audio':
      return ct.startsWith('audio/')
    case 'video':
      return ct.startsWith('video/')
    case 'document':
      return ct.startsWith('text/') || DOCUMENT_RE.test(ct)
    default:
      return true
  }
}

const WORKER = fileURLToPath(new URL('../workers/search-worker.ts', import.meta.url))

/* Resolved matches are coalesced over this window and emitted as one batch, so
 * the view inserts them with a single splice instead of one items-changed per
 * result — thousands of matches arriving at once would otherwise freeze the UI
 * (each per-item change is processed by the selection model and both views). */
const FLUSH_MS = 50

/* Recursive search, run out-of-process and streamed back so results appear
 * incrementally and a long search never blocks the UI. Two modes:
 *  - name (default): the breadth-first worker, emitting JSON-encoded paths.
 *  - content (filter.contents + a query): ripgrep, emitting raw paths.
 * Either way each path is resolved to a GFileInfo (icon/metadata) asynchronously
 * and passed through the category/date filter.
 *
 * Events:
 *   'start'                      search began
 *   'result'  (Entry[])          a coalesced batch of resolved matches
 *   'end'     (ok)               finished (ok=false if it errored)
 *   'error'   (message)          worker/spawn error
 */
export class SearchService extends EventEmitter {
  stream: ProcessStream | null = null
  cancellable: any = null
  filter: SearchFilter | null = null
  _contentMode = false
  _pending: Entry[] = []
  _flushTimer = 0
  _resultCount = 0

  get active(): boolean {
    return this.stream !== null
  }

  search(
    rootDir: GFile,
    query: string,
    {
      showHidden = false,
      filter = null,
    }: { showHidden?: boolean; filter?: SearchFilter | null } = {},
  ): void {
    this.cancel()
    this.filter = filter
    const token = new Gio.Cancellable()
    this.cancellable = token
    this.emit('start')

    const path = rootDir.getPath()
    const wantContent = !!(filter?.contents && query && path)
    this._contentMode = wantContent

    let argv: string[] | null
    if (wantContent && path) {
      const rg = GLib.findProgramInPath('rg')
      if (!rg) {
        this.emit('error', 'Content search requires ripgrep (rg), which was not found on PATH.')
        return
      }
      argv = contentSearchArgv(rg, query, path, showHidden)
    } else {
      argv = nameSearchArgv(process.execPath, WORKER, path ?? '', query, showHidden)
    }
    if (!argv) {
      this.emit('error', 'Search needs a local folder.')
      return
    }

    this._resultCount = 0
    const finished = timeOperation({
      event: 'search_complete',
      operation: 'search',
      details: { mode: wantContent ? 'content' : 'name', query_length: query.length },
    })
    this.stream = new ProcessStream(argv)
    this.stream.on('line', (line: string) => this._resolve(line, token))
    this.stream.on('error', (msg: string) => this.emit('error', msg))
    this.stream.on('end', (ok: boolean) => {
      this.stream = null
      this._flush()
      finished({ ok, result_count: this._resultCount })
      this.emit('end', ok)
    })
    this.stream.start()
  }

  _resolve(line: string, token: any): void {
    let path: string
    if (this._contentMode) {
      if (!line) return
      path = line
    } else {
      try {
        path = JSON.parse(line)
      } catch {
        return
      }
    }
    const file = fileForPath(path)
    file.queryInfoAsync(
      ATTRS,
      Gio.FileQueryInfoFlags.NONE,
      GLib.PRIORITY_DEFAULT,
      token,
      (_src: any, res: any) => {
        if (token.isCancelled()) return
        let info: GFileInfo
        try {
          info = file.queryInfoFinish(res)
        } catch {
          return
        }
        tagsService.heal(info, file)
        if (matchesFilter(info, file, this.filter)) this._push({ info, file })
      },
    )
  }

  /* Buffer a resolved match and arm the coalescing flush (see FLUSH_MS). */
  _push(entry: Entry): void {
    this._pending.push(entry)
    if (!this._flushTimer) {
      this._flushTimer = GLib.timeoutAdd(GLib.PRIORITY_DEFAULT_IDLE, FLUSH_MS, () => {
        this._flushTimer = 0
        this._flush()
        return false
      })
    }
  }

  _flush(): void {
    if (this._flushTimer) {
      GLib.sourceRemove(this._flushTimer)
      this._flushTimer = 0
    }
    if (this._pending.length === 0) return
    const batch = this._pending
    this._pending = []
    this._resultCount += batch.length
    this.emit('result', batch)
  }

  cancel() {
    if (this._flushTimer) {
      GLib.sourceRemove(this._flushTimer)
      this._flushTimer = 0
    }
    this._pending = []
    if (this.stream) {
      this.stream.cancel()
      this.stream = null
    }
    if (this.cancellable) {
      try {
        this.cancellable.cancel()
      } catch {}
      this.cancellable = null
    }
  }
}
