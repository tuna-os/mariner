/* Reference-counted sharing of one watch per key (a directory path).
 *
 * Two panes — or two tabs — showing the same folder each used to attach their
 * own Gio.FileMonitor. This registry attaches the underlying watch once per
 * key and fans its change notifications out to every subscriber; the watch is
 * released when the last subscriber leaves. GTK-free, so it is unit-testable.
 */

export interface Watch { cancel(): void }

interface Entry {
  watch: Watch | null
  listeners: Set<() => void>
}

export class SharedWatchRegistry {
  private entries = new Map<string, Entry>()

  /* `attach` creates the underlying watch and must call `notify` on every
   * change; it may throw or return null when the backend has no monitor.
   * Returns an unsubscribe function (idempotent). */
  subscribe(key: string, listener: () => void, attach: (notify: () => void) => Watch | null): () => void {
    let entry = this.entries.get(key)
    if (!entry) {
      const created: Entry = { watch: null, listeners: new Set() }
      this.entries.set(key, created)
      entry = created
      try { created.watch = attach(() => { for (const l of [...created.listeners]) l() }) }
      catch { created.watch = null }
    }
    const current = entry
    current.listeners.add(listener)
    let active = true
    return () => {
      if (!active) return
      active = false
      current.listeners.delete(listener)
      if (current.listeners.size === 0) {
        if (this.entries.get(key) === current) this.entries.delete(key)
        try { current.watch?.cancel() } catch {}
      }
    }
  }

  /* Number of live shared watches (for tests and diagnostics). */
  get size(): number { return this.entries.size }
}
