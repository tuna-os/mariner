/* Selection operations for a FileView's list (select all / matching / invert,
 * the selected entries, keep-selection-across-splice, and the floating-bar
 * summary).
 *
 * Deliberately GTK-free: it works through the two methods-only interfaces
 * below, and FileView hands it the Gio.ListStore, the Gtk.MultiSelection over
 * it, and the gi:-backed formatting helpers. That keeps the widget class
 * owning widgets and scrolling, and lets tests drive this logic with plain
 * objects and no node-gtk. */

import { globMatcher } from '../core/glob.ts'
import type { Entry, GFileInfo } from '../core/types.ts'

/* The slice of Gio.ListStore this module reads. */
export interface ItemStore {
  getNItems(): number
  getItem(i: number): GFileInfo
}

/* The slice of Gtk.MultiSelection this module drives. getSize() is a guint64,
 * which node-gtk surfaces as a BigInt. */
export interface MultiSelection {
  isSelected(i: number): boolean
  selectItem(i: number, unselectRest: boolean): unknown
  unselectItem(i: number): unknown
  selectAll(): unknown
  unselectAll(): unknown
  getSelection(): { getSize(): number | bigint }
}

export interface ViewSelectionDeps {
  store: ItemStore
  selection: MultiSelection
  /* FileView's mirror of the store contents; FileView reassigns the array on
   * every whole-model splice, so this is read through a getter. */
  rows: () => GFileInfo[]
  /* Scroll row `pos` into view and focus it; `select` also selects it
   * (exclusively). */
  scrollIntoView: (pos: number, select: boolean) => void
  displayName: (info: GFileInfo) => string
  isDirectory: (info: GFileInfo) => boolean
  formatBytes: (bytes: number) => string
}

export class ViewSelection {
  readonly #d: ViewSelectionDeps

  constructor(deps: ViewSelectionDeps) {
    this.#d = deps
  }

  selectAll(): void {
    this.#d.selection.selectAll()
  }

  /* Replace the selection with every row whose name matches the shell glob
   * `pattern` (*, ? wildcards), like nautilus's "Select Items Matching" (Ctrl+S).
   * Returns the match count; scrolls the first match into view. (Per-row toggling
   * rather than SelectionModel.set_selection, which node-gtk mis-marshals for a
   * pair of Bitset args — it applied only the first bit.) */
  selectPattern(pattern: string): number {
    const { store, selection, displayName } = this.#d
    const match = globMatcher(pattern)
    const n = store.getNItems()
    selection.unselectAll()
    let first = -1
    let count = 0
    for (let i = 0; i < n; i++) {
      if (!match(displayName(store.getItem(i)))) continue
      selection.selectItem(i, false) // add to selection, keep earlier matches
      if (first < 0) first = i
      count++
    }
    /* Scroll the first match into view with FOCUS only — the SELECT flag would
     * re-select that row *exclusively*, collapsing the multi-selection we just
     * built back down to one item. */
    if (first >= 0) this.#d.scrollIntoView(first, false)
    return count
  }

  invertSelection(): void {
    const { store, selection } = this.#d
    const n = store.getNItems()
    for (let i = 0; i < n; i++) {
      if (selection.isSelected(i)) selection.unselectItem(i)
      else selection.selectItem(i, false)
    }
  }

  getSelected(): Entry[] {
    const { store, selection } = this.#d
    const out: Entry[] = []
    const n = store.getNItems()
    for (let i = 0; i < n; i++) {
      if (selection.isSelected(i)) {
        const info = store.getItem(i)
        out.push({ info, file: info._file })
      }
    }
    return out
  }

  selectedIndex(): number {
    const { store, selection } = this.#d
    const n = store.getNItems()
    for (let i = 0; i < n; i++) if (selection.isSelected(i)) return i
    return 0
  }

  /* Select + scroll to a row by index (used to keep the view in sync with the
   * preview as it pages through entries). */
  selectIndex(i: number): void {
    if (i < 0 || i >= this.#d.store.getNItems()) return
    this.#d.selection.selectItem(i, true)
    this.#d.scrollIntoView(i, true)
  }

  /* nautilus-style summary of the current selection, or null if nothing is
   * selected. Files contribute their size (getSize is a BigInt under node-gtk);
   * folders don't, since their inode size isn't the recursive total. */
  status(): string | null {
    const { store, selection, displayName, isDirectory, formatBytes } = this.#d
    const n = store.getNItems()
    let files = 0
    let folders = 0
    let bytes = 0
    let firstName = ''
    for (let i = 0; i < n; i++) {
      if (!selection.isSelected(i)) continue
      const info = store.getItem(i)
      if (!firstName) firstName = displayName(info)
      if (isDirectory(info)) folders++
      else {
        files++
        bytes += Number(info.getSize())
      }
    }
    if (files + folders === 0) return null
    const size = formatBytes(bytes)
    if (files + folders === 1)
      return folders === 1 ? `“${firstName}” selected` : `“${firstName}” selected (${size})`
    if (files === 0) return `${folders} folders selected`
    if (folders === 0) return `${files} items selected (${size})`
    return `${folders} ${folders === 1 ? 'folder' : 'folders'} selected, ${files} other ${files === 1 ? 'item' : 'items'} selected (${size})`
  }

  /* Keys of the currently-selected rows (null when the selection is empty, so
   * the common streaming case pays nothing). */
  selectedKeys(): Set<string> | null {
    const { selection } = this.#d
    if (Number(selection.getSelection().getSize()) === 0) return null
    const rows = this.#d.rows()
    const keys = new Set<string>()
    for (let i = 0; i < rows.length; i++) if (selection.isSelected(i)) keys.add(rows[i]._key)
    return keys
  }

  reselectKeys(keys: Set<string>): void {
    const rows = this.#d.rows()
    for (let i = 0; i < rows.length; i++)
      if (keys.has(rows[i]._key)) this.#d.selection.selectItem(i, false)
  }
}
