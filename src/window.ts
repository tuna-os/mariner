import Adw from 'gi:Adw-1'
import GLib from 'gi:GLib-2.0'
import GObject from 'gi:GObject-2.0'
import Gdk from 'gi:Gdk-4.0'
import Gio from 'gi:Gio-2.0'
import Gtk from 'gi:Gtk-4.0'

import { ACCELS, accelHint } from './accels.ts'
import { buildActions } from './action-registry.ts'
import { archiveRootFile } from './core/archive-uri.ts'
import { debugLog } from './core/debug-log.ts'
import { HOME, displayName, isDirectory, locationName, tildePath } from './core/format.ts'
import { ATTRS, fileForPath, fileForUri } from './core/gio.ts'
import type { CopyItem, Entry, GFile, GFileInfo, OpError, Prefs } from './core/types.ts'
import { MAX_ZOOM, MIN_ZOOM } from './core/view-constants.ts'
import { isArchive } from './services/archive-service.ts'
import { dirSizes } from './services/dir-size-service.ts'
import { addBookmark, isBookmarked, removeBookmark } from './services/places-service.ts'
import { recentFolders } from './services/recent-folders.ts'
import type { ServiceRegistry } from './services/service-registry.ts'
import { isTagUri, tagUri, tagsService } from './services/tags-service.ts'
import { spawnTerminal } from './services/terminal.ts'
import { loadViewPrefs, saveViewPrefs } from './services/view-prefs.ts'
import { loadWindowState, saveWindowState } from './services/window-state.ts'
import { Tab } from './tab.ts'
import { appMenu } from './ui/app-menu.ts'
import { batchRenameDialog } from './ui/batch-rename.ts'
import { columnChooserDialog } from './ui/column-chooser.ts'
import { createCommandPanel } from './ui/command-bar.ts'
import type { CommandPanel } from './ui/command-bar.ts'
import { CommandPalette } from './ui/command-palette.ts'
import type { PaletteItem } from './ui/command-palette.ts'
import { compressDialog } from './ui/compress.ts'
import { planTransfer } from './ui/conflict-dialog.ts'
import type { TagMenuContext, TagMenuItem } from './ui/context-menu.ts'
import { buildContextMenu } from './ui/context-menu.ts'
import { aboutDialog, chooseFolder, confirm, promptText, showProperties } from './ui/dialogs.ts'
import { fileClipboardProvider } from './ui/dnd.ts'
import { deleteTagDialog, editTagDialog, newTagDialog } from './ui/new-tag-dialog.ts'
import { OperationsQueue } from './ui/operations-queue.ts'
import { QuickLook } from './ui/preview.ts'
import { createSidebar } from './ui/sidebar.ts'
import { tagIconName } from './ui/tag-icons.ts'
import {
  TAG_DOTS_FIT,
  buildTagDotsRow,
  buildTagListRows,
  customMenuSupported,
} from './ui/tag-menu.ts'
import { createToolbar } from './ui/toolbar.ts'

function boolValue(b: boolean): any {
  const v = new GObject.Value()
  v.init(GObject.typeFromName('gboolean'))
  v.setBoolean(b)
  return v
}

export class AppWindow {
  app: any
  services: ServiceRegistry
  prefs: Prefs = {
    showHidden: false,
    sortKey: 'name',
    sortDesc: false,
    iconSize: 64,
    ...loadViewPrefs(),
  }
  tabs: Tab[] = []
  /* Unsubscribers for listeners on services shared across windows; run on close. */
  private _disposers: Array<() => void> = []
  private _activeTab: Tab | null = null
  searching = false
  opsQueue = new OperationsQueue()

  /* Service accessors for backward compatibility during migration */
  get clipboard() {
    return this.services.clipboard
  }
  get fileOps() {
    return this.services.fileOps
  }
  get undo() {
    return this.services.undo
  }
  get archive() {
    return this.services.archive
  }
  private _pasteTarget: GFile | null = null
  _ctxFile: GFile | null = null
  _cutUris = new Set<string>()
  private _tagActionCount = 0
  private _ctxPopover: any = null
  private _pendingTagsChanged = false
  _ctxTag: string | null = null
  private _quicklook: QuickLook | null = null
  private _palette: CommandPalette | null = null
  _actions: Record<string, any> = {}

  window!: any
  toastOverlay!: any
  split!: any
  sidebar!: any
  toolbar!: any
  tabView!: any
  commandPanel!: CommandPanel
  private _trashBanner!: any
  backAction!: any
  forwardAction!: any
  upAction!: any
  undoAction!: any
  redoAction!: any
  sortActions: Record<string, any> = {}
  sortDescAction!: any
  hiddenAction!: any
  searchAction!: any

  /* `services` is required so every window, including those opened from an
   * existing one, shares the app's clipboard, undo history, file operations and
   * archive service. A window with its own copies loses a copy made in another
   * window, and its undo stack misses operations started there (#102). */
  constructor(app: any, startFile: GFile, services: ServiceRegistry) {
    this.app = app
    this.services = services
    dirSizes.enabled = this.prefs.dirSizes
    dirSizes.ttlMs = this.prefs.dirSizesTtl * 60_000
    this._buildUI()
    buildActions(this)
    this._installShortcuts()
    this._wireFileOps()
    this.openTab(startFile)
    this.window.present()
  }

  get activeTab(): Tab | null {
    return this._activeTab
  }

  /* Open a second window at the same location (the win.new-window action). */
  _newWindow(): AppWindow {
    return new AppWindow(this.app, this.activeTab?.location ?? fileForPath(HOME), this.services)
  }

  private _saveState(): void {
    const maximized = this.window.isMaximized()
    const [width, height] = this.window.getDefaultSize()
    saveWindowState({ width, height, maximized })
  }

  /* Explicit shortcut controller for the win.* actions. App-level accelerators
   * (main.ts) weren't firing under node-gtk; this bubble-phase controller does,
   * while still letting a focused text entry consume Ctrl+C/V/A for its text. */
  private _installShortcuts(): void {
    const controller = new Gtk.ShortcutController()
    controller.setPropagationPhase(Gtk.PropagationPhase.BUBBLE)
    for (const [action, accels] of Object.entries(ACCELS))
      for (const accel of accels) {
        const trigger = Gtk.ShortcutTrigger.parseString(accel)
        if (trigger)
          controller.addShortcut(new Gtk.Shortcut({ trigger, action: Gtk.NamedAction.new(action) }))
      }
    this.window.addController(controller)

    /* Escape fallback: dismiss the `!command` output panel. Deliberately an
     * EventControllerKey, NOT an ACCELS entry — accels are also registered
     * app-level and their activation steals Escape from a focused location/
     * search entry before the entry's own controller sees it. A bubble-phase
     * key controller only fires once the focused widget chain declined the
     * event, so entries keep their Escape and this catches it from the view. */
    const esc = new Gtk.EventControllerKey()
    esc.setPropagationPhase(Gtk.PropagationPhase.BUBBLE)
    esc.on('key-pressed', (...a: any[]) => {
      if (a[0] === Gdk.KEY_Escape && this.commandPanel.widget.getRevealChild()) {
        this.commandPanel.close()
        return true
      }
      return false
    })
    this.window.addController(esc)
  }

  /* ---- UI ---- */
  private _buildUI(): void {
    this.window = new Adw.ApplicationWindow({ application: this.app })
    this.window.setTitle('Mariner')
    const st = loadWindowState()
    this.window.setDefaultSize(st.width, st.height)
    if (st.maximized) this.window.maximize()
    this.window.on('close-request', () => {
      debugLog('close-request', `windows=${this.app.getWindows().length}`)
      /* A throw here must not skip the exit below, or the window closes but the
       * process lingers with no logged reason. */
      try {
        this._saveState()
      } catch (e: any) {
        debugLog('save-state-failed', e?.stack ?? String(e))
      }
      /* Release listeners on app-wide services and the tabs' file monitors, or a
       * closed window stays reachable and keeps reacting to events. */
      this._releaseResources()
      /* When the last window closes, exit the process: node-gtk keeps it alive
       * even after the GTK loop winds down, so an explicit exit is needed. */
      if (this.app.getWindows().length <= 1) process.exit(0)
      return false
    })
    /* A destroy with no close-request line right before it means something
     * destroyed the window programmatically — that's the smoking gun for the
     * window vanishing on its own. */
    this.window.on('destroy', () => debugLog('window-destroy'))
    this.window.addCssClass('view')

    this.toastOverlay = new Adw.ToastOverlay()
    this.split = new Adw.OverlaySplitView({
      maxSidebarWidth: 240,
      sidebarWidthFraction: 0.2,
      showSidebar: true,
    })

    /* Sidebar */
    this.sidebar = createSidebar(
      (file: GFile) => this.navigate(file),
      (file: GFile, widget: any, x: number, y: number) => this.showBookmarkMenu(file, widget, x, y),
      (id: string) => this.prefs.sidebarHidden.includes(id),
      (name: string, widget: any, x: number, y: number) => this.showTagMenu(name, widget, x, y),
    )
    const sidebarView = new Adw.ToolbarView()
    const sidebarHeader = new Adw.HeaderBar()
    sidebarHeader.setTitleWidget(new Adw.WindowTitle({ title: 'Mariner' }))
    sidebarHeader.packEnd(
      new Gtk.MenuButton({
        iconName: 'open-menu-symbolic',
        tooltipText: 'Main Menu',
        menuModel: appMenu(),
      }),
    )
    sidebarView.addTopBar(sidebarHeader)
    sidebarView.setContent(this.sidebar.widget)
    this.split.setSidebar(sidebarView)

    /* Content */
    this.toolbar = createToolbar({
      onNavigate: (file: GFile) => this.navigate(file),
      onOpenTab: (file: GFile) => this.openTab(file),
      onOpenWindow: (file: GFile) => new AppWindow(this.app, file, this.services),
      onProperties: (file: GFile) => this._propertiesFor(file),
      onLocationEntry: (text: string) => this.openPath(text),
      onLocationExit: () => {
        this.toolbar.showStack('pathbar')
        this.activeTab?.view.focusView()
      },
      onSearchChanged: (text: string) => this.activeTab?.setSearchQuery(text),
      onSearchFilter: (f) => this.activeTab?.setSearchFilter(f),
      onSearchExit: () => {
        if (this.searching) this._setSearch(false)
      },
      onSearchActivate: () => this.activeTab?.view.widget.grabFocus(),
    })
    this.toolbar.packTrailing(this.opsQueue.button)
    this.tabView = new Adw.TabView()
    this.tabView.on('notify::selected-page', () => this._onTabSwitched())
    this.tabView.on('close-page', (...a: any[]) => this._onClosePage(a[a.length - 1]))
    const tabBar = new Adw.TabBar({ view: this.tabView, autohide: true })

    this._trashBanner = new Adw.Banner({
      title: 'Items in the Trash will be permanently deleted after 30 days',
      buttonLabel: 'Empty Trash',
      revealed: false,
    })
    this._trashBanner.on('button-clicked', () => this._emptyTrash())

    this.commandPanel = createCommandPanel((msg) => this.toast(msg))

    const contentView = new Adw.ToolbarView()
    contentView.addTopBar(this.toolbar.header)
    contentView.addTopBar(tabBar)
    contentView.addTopBar(this._trashBanner)
    contentView.addBottomBar(this.commandPanel.widget)
    contentView.setContent(this.tabView)
    this.split.setContent(contentView)

    this.toastOverlay.setChild(this.split)
    this.window.setContent(this.toastOverlay)

    try {
      const bp = new Adw.Breakpoint({
        condition: Adw.BreakpointCondition.parse('max-width: 682sp'),
      })
      bp.addSetter(this.split, 'collapsed', boolValue(true))
      this.window.addBreakpoint(bp)
    } catch {
      /* responsive collapse is optional */
    }
  }

  /* ---- File-operation feedback ---- */
  /* Subscribe to a service emitter shared beyond this window, remembering how to
   * unsubscribe so close-request can release it. */
  private _listen(emitter: any, event: string, fn: (...args: any[]) => void): void {
    emitter.on(event, fn)
    this._disposers.push(() => emitter.off(event, fn))
  }

  private _wireFileOps(): void {
    /* Long ops show per-op progress + pause/resume + cancel in the operations queue. */
    this._disposers.push(
      this.opsQueue.bind(this.fileOps, 'f', {
        cancel: (id: number) => this.fileOps.cancel(id),
        pause: (id: number) => this.fileOps.pause(id),
        resume: (id: number) => this.fileOps.resume(id),
      }),
    )
    this._disposers.push(
      this.opsQueue.bind(this.archive, 'a', {
        pause: (id: number) => this.archive.pause(id),
        resume: (id: number) => this.archive.resume(id),
      }),
    )

    /* Quick-op success toasts are shown by the window methods that record undo,
     * so they can attach an "Undo" button; the service's 'notify' is unused. */
    this._listen(this.fileOps, 'error', ({ title, message }: OpError) =>
      this.toast(`${title} failed: ${message}`),
    )
    this._listen(this.undo, 'changed', () => {
      this.undoAction.setEnabled(this.undo.canUndo)
      this.redoAction.setEnabled(this.undo.canRedo)
    })

    /* Track cut files so the view can dim them until pasted. */
    this._listen(this.clipboard, 'changed', () => {
      this._cutUris = new Set(this.clipboard.cut ? this.clipboard.files.map((f) => f.getUri()) : [])
      for (const p of this.activeTab?.panes ?? []) p.view.refreshCells()
    })

    /* Archive ops also flow through the queue (indeterminate); toast on finish. */
    this._listen(this.archive, 'done', ({ title }: { title: string }) =>
      this.toast(`${title} — done`),
    )
    this._listen(this.archive, 'error', ({ title, message }: OpError) =>
      this.toast(`${title} failed: ${message}`),
    )

    /* Tag changes repaint every pane's cell dots and refresh any open tag://
     * listing (the sidebar rebuilds itself — it subscribes in createSidebar).
     * Deferred while a context popover is open: refreshCells re-creates the
     * cell widgets, and the popover is parented to one of them — rebuilding
     * under it would tear the menu down mid-use (the inline tag dots toggle
     * without closing it). Flushed when the popover closes. */
    this._listen(tagsService, 'changed', () => {
      if (this._ctxPopover) {
        this._pendingTagsChanged = true
        return
      }
      this._applyTagsChanged()
    })
    /* Folder-size results repaint their cells in place (see cells.ts) — no
     * refreshCells here: rebuilding every row widget per wave janks the UI. */
  }

  private _applyTagsChanged(): void {
    for (const tab of this.tabs) {
      for (const p of tab.panes) {
        p.view.refreshCells()
        if (p.location && isTagUri(p.location.getUri())) p.reload()
      }
    }
  }

  /* Folder-sizes preference (see dir-size-service.ts). Toggling on queues the
   * visible listings; toggling off drops the queue. Either way every pane
   * repaints so Size cells gain/lose their folder values immediately. */
  _setDirSizesEnabled(v: boolean): void {
    this.prefs.dirSizes = v
    dirSizes.enabled = v
    saveViewPrefs(this.prefs)
    if (v) {
      for (const p of this.activeTab?.panes ?? []) p.queueDirSizes()
    } else dirSizes.clear()
    for (const tab of this.tabs) for (const p of tab.panes) p.view.refreshCells()
  }

  _setDirSizesTtl(minutes: number): void {
    this.prefs.dirSizesTtl = minutes
    dirSizes.ttlMs = minutes * 60_000
    saveViewPrefs(this.prefs)
  }

  /* ---- Actions (registry lives in action-registry.ts) ---- */
  /* Context menu for a tag row in the sidebar (mirrors the Tags page's ⋮). */
  showTagMenu(name: string, widget: any, x: number, y: number): void {
    this._ctxTag = name
    const menu = Gio.Menu.new()
    const edit = Gio.Menu.new()
    edit.append('Edit…', 'win.tag-edit')
    edit.append('Hide', 'win.tag-hide')
    menu.appendSection(null, edit)
    const del = Gio.Menu.new()
    del.append('Delete', 'win.tag-delete')
    menu.appendSection(null, del)
    this._popupMenu(menu, widget, x, y)
  }

  /* ---- Tags ---- */
  /* The Tags overview is a location (tag:///), not a dialog. */
  _manageTags(): void {
    this.navigate(fileForUri('tag:///'))
  }

  /* New Tag dialog; when invoked with a selection (the context menu's
   * "New Tag…"), the created tag is applied to it right away. */
  async _newTag(): Promise<void> {
    const files = this._selectedFiles().filter((f) => f.getUri().startsWith('file://'))
    const tag = await newTagDialog(this.window)
    if (!tag) return
    if (files.length) {
      const before = files.map((f) => [f, tagsService.tagsOf(f.getUri())] as const)
      tagsService.addTag(files, tag.name)
      this.undo.push({
        undo: () => before.forEach(([f, tags]) => tagsService.setTags(f, [...tags])),
        redo: () => tagsService.addTag(files, tag.name),
        undoLabel: 'Undo Tag Change',
        redoLabel: 'Redo Tag Change',
      })
      this.toast(
        `Created “${tag.name}” and tagged ${files.length} item${files.length > 1 ? 's' : ''}`,
        { label: 'Undo', name: 'win.undo' },
      )
    } else {
      this.toast(`Created tag “${tag.name}”`)
    }
  }

  /* Fallback (no custom menu widgets): stateful boolean actions backing plain
   * toggle items — checked when EVERY selected file carries the tag (so a
   * mixed selection toggles ON first). Rebuilt per popup; stale actions from
   * the previous popup removed. */
  private _buildTagActions(files: GFile[]): TagMenuItem[] {
    const tags = tagsService.visibleTags()
    for (let i = 0; i < this._tagActionCount; i++) {
      try {
        this.window.removeAction('tag-toggle-' + i)
      } catch {}
      delete this._actions['tag-toggle-' + i]
    }
    this._tagActionCount = tags.length
    return tags.map((t, i) => {
      const name = 'tag-toggle-' + i
      const state =
        files.length > 0 && files.every((f) => tagsService.tagsOf(f.getUri()).includes(t.name))
      const a = Gio.SimpleAction.newStateful(name, null, GLib.Variant.newBoolean(state))
      a.on('change-state', () => this._toggleTag(files, t.name))
      this.window.addAction(a)
      this._actions[name] = a
      return { label: t.name, action: 'win.' + name }
    })
  }

  private _toggleTag(files: GFile[], tag: string): void {
    if (!files.length) return
    const before = files.map((f) => [f, tagsService.tagsOf(f.getUri())] as const)
    tagsService.toggleTag(files, tag)
    this.undo.push({
      undo: () => before.forEach(([f, tags]) => tagsService.setTags(f, [...tags])),
      redo: () => tagsService.toggleTag(files, tag),
      undoLabel: 'Undo Tag Change',
      redoLabel: 'Redo Tag Change',
    })
  }

  _removeAllTags(): void {
    const files = this._selectedFiles().filter((f) => tagsService.tagsOf(f.getUri()).length)
    if (!files.length) return
    const before = files.map((f) => [f, tagsService.tagsOf(f.getUri())] as const)
    tagsService.removeAllTags(files)
    this.undo.push({
      undo: () => before.forEach(([f, tags]) => tagsService.setTags(f, [...tags])),
      redo: () => tagsService.removeAllTags(files),
      undoLabel: 'Undo Remove Tags',
      redoLabel: 'Redo Remove Tags',
    })
    this.toast(`Removed tags from ${files.length} item${files.length > 1 ? 's' : ''}`, {
      label: 'Undo',
      name: 'win.undo',
    })
  }

  /* Analyze disk usage of the selected folder (or the current location): opens
   * Properties with the "Disk Usage" chart pre-expanded. Local paths only. */
  _diskUsage(): void {
    const sel = this._selected()[0]
    if (sel && isDirectory(sel.info)) {
      showProperties(this.window, sel.info, sel.file, { expandUsage: true })
      return
    }
    const loc = this.activeTab?.location
    if (loc && loc.getPath()) {
      this._propertiesFor(loc, { expandUsage: true })
      return
    }
    this.toast('Disk usage is only available for local folders')
  }

  /* ---- Command palette ---- */
  private _activate(name: string): void {
    this._actions[name]?.activate(null)
  }

  _openPalette(): void {
    if (!this._palette) this._palette = new CommandPalette(this.window)
    this._palette.open(this._paletteItems())
  }

  /* The inactive pane when split (destination for the dual-pane copy/move). */
  private _otherPane(): any {
    const tab = this.activeTab
    if (!tab || !tab.isSplit) return null
    return tab.panes.find((p: any) => p !== tab.activePane) ?? null
  }

  /* Copy/move the selection into the other pane's folder (mirrors _paste). */
  async _copyToOtherPane(move: boolean): Promise<void> {
    const other = this._otherPane()
    const files = this._selectedFiles()
    if (!other?.location || !files.length) return
    const dest = other.location
    const plan = await this._resolvePlan(files, dest, move)
    if (!plan || !plan.items.length) return
    if (move) {
      const origParent = files[0].getParent()
      let dests = this.fileOps.moveItems(plan.items, plan.prune)
      if (plan.merged) this.toast('Merged folders can’t be undone')
      else if (origParent)
        this.undo.push({
          undo: () => {
            dests = this.fileOps.move(dests, origParent)
          },
          redo: () => {
            dests = this.fileOps.moveItems(plan.items, plan.prune)
          },
          undoLabel: 'Undo Move',
          redoLabel: 'Redo Move',
        })
    } else {
      let dests = this.fileOps.copyItems(plan.items)
      if (plan.merged) this.toast('Merged folders can’t be undone')
      else
        this.undo.push({
          undo: () => this.fileOps.trash(dests),
          redo: () => {
            dests = this.fileOps.copyItems(plan.items)
          },
          undoLabel: 'Undo Copy',
          redoLabel: 'Redo Copy',
        })
    }
  }

  /* Build the palette's item list for the current context. `primary` items show
   * on an empty query — the selection's context actions (mirroring the context
   * menu) + dual-pane targets + recent folders (frecency-ranked). A broader
   * catalog of global commands is appended for typed queries. Every action runs
   * through its existing win.* GAction; folders navigate the active pane. */
  private _paletteItems(): PaletteItem[] {
    const items: PaletteItem[] = []
    const added = new Set<string>()
    const act = (
      label: string,
      name: string,
      opts: { icon?: string; primary?: boolean } = {},
    ): void => {
      if (added.has(name)) return
      added.add(name)
      items.push({
        label,
        group: 'action',
        search: label,
        icon: opts.icon,
        primary: !!opts.primary,
        detail: accelHint('win.' + name),
        run: () => this._activate(name),
      })
    }

    const sel = this._selected()
    const target = sel[0] ?? null
    const inTrash = this._inTrash()
    const clipEmpty = this.clipboard.isEmpty
    const tab = this.activeTab

    /* Context actions (primary) — same branching as buildContextMenu. */
    if (target && inTrash) {
      act('Restore From Trash', 'restore', { icon: 'edit-undo-symbolic', primary: true })
      act('Restore to…', 'restore-to', { icon: 'folder-symbolic', primary: true })
      act('Delete Permanently', 'delete', { icon: 'edit-delete-symbolic', primary: true })
      act('Properties', 'properties', { icon: 'document-properties-symbolic', primary: true })
    } else if (target) {
      const isDir = isDirectory(target.info)
      const isImage = (target.info.getContentType() || '').startsWith('image/')
      act('Open', 'open', { icon: 'document-open-symbolic', primary: true })
      if (isDir) act('Open in New Tab', 'open-new-tab', { icon: 'tab-new-symbolic', primary: true })
      else act('Open With…', 'open-with', { icon: 'emblem-system-symbolic', primary: true })
      if (this._canShowInFolder(tab, sel))
        act('Show in Folder', 'show-in-folder', { icon: 'folder-symbolic', primary: true })
      act('Preview', 'preview', { icon: 'view-reveal-symbolic', primary: true })
      act('Cut', 'cut', { icon: 'edit-cut-symbolic', primary: true })
      act('Copy', 'copy', { icon: 'edit-copy-symbolic', primary: true })
      if (isDir && !clipEmpty)
        act('Paste Into Folder', 'paste', { icon: 'edit-paste-symbolic', primary: true })
      act('Rename…', 'rename', { icon: 'document-edit-symbolic', primary: true })
      act('Create Link', 'create-link', { icon: 'insert-link-symbolic', primary: true })
      act('Move to Trash', 'trash', { icon: 'user-trash-symbolic', primary: true })
      act('Delete Permanently', 'delete', { icon: 'edit-delete-symbolic', primary: true })
      if (isArchive(displayName(target.info)))
        act('Extract Here', 'extract-here', { icon: 'archive-extract-symbolic', primary: true })
      act('Compress…', 'compress', { icon: 'package-x-generic-symbolic', primary: true })
      if (isImage)
        act('Set as Wallpaper', 'set-wallpaper', {
          icon: 'preferences-desktop-wallpaper-symbolic',
          primary: true,
        })
      if (isDir)
        act('Analyze Disk Usage', 'disk-usage', { icon: 'drive-harddisk-symbolic', primary: true })
      act('Properties', 'properties', { icon: 'document-properties-symbolic', primary: true })
    } else if (inTrash) {
      act('Empty Trash', 'empty-trash', { icon: 'user-trash-full-symbolic', primary: true })
      act('Select All', 'select-all', { icon: 'edit-select-all-symbolic', primary: true })
    } else {
      act('New Folder…', 'new-folder', { icon: 'folder-new-symbolic', primary: true })
      if (!clipEmpty) act('Paste', 'paste', { icon: 'edit-paste-symbolic', primary: true })
      act('Select All', 'select-all', { icon: 'edit-select-all-symbolic', primary: true })
      act('Open in Terminal', 'open-terminal', {
        icon: 'utilities-terminal-symbolic',
        primary: true,
      })
      act('Analyze Disk Usage', 'disk-usage', { icon: 'drive-harddisk-symbolic', primary: true })
    }

    /* Bookmark the selected folder — or the current folder if none is selected —
     * toggling to "Remove Bookmark" when it's already bookmarked. */
    const bmFile = target && isDirectory(target.info) ? target.file : (tab?.location ?? null)
    if (bmFile && !inTrash && bmFile.getUri().startsWith('file://')) {
      if (isBookmarked(bmFile))
        items.push({
          label: 'Remove Bookmark',
          group: 'action',
          search: 'Remove Bookmark',
          icon: 'user-bookmarks-symbolic',
          primary: true,
          run: () => this._removeBookmark(bmFile),
        })
      else
        items.push({
          label: 'Add Bookmark',
          group: 'action',
          search: 'Add Bookmark',
          icon: 'bookmark-new-symbolic',
          primary: true,
          detail: accelHint('win.add-bookmark'),
          run: () => this._addBookmark(bmFile),
        })
    }

    /* Tag toggles for the selection (query-only, so the empty-query list stays
     * lean), plus remove-all when anything selected is tagged. */
    if (target && !inTrash && tagsService.enabled) {
      const files = sel.map((s) => s.file).filter((f) => f.getUri().startsWith('file://'))
      if (files.length === sel.length && files.length > 0) {
        for (const t of tagsService.visibleTags()) {
          const has = files.every((f) => tagsService.tagsOf(f.getUri()).includes(t.name))
          items.push({
            label: has ? `Remove tag ${t.name}` : `Add tag ${t.name}`,
            group: 'action',
            search: `add remove tag ${t.name}`,
            icon: tagIconName(),
            run: () => this._toggleTag(files, t.name),
          })
        }
        if (files.some((f) => tagsService.tagsOf(f.getUri()).length))
          act('Remove All Tags', 'tag-clear', { icon: tagIconName() })
      }
    }

    /* Jump to a tag's virtual location (query-only; hidden tags stay out). */
    const tagCounts = tagsService.counts()
    for (const t of tagsService.visibleTags()) {
      const count = tagCounts.get(t.name) ?? 0
      items.push({
        label: `Show tag ${t.name}`,
        detail: `${count} file${count === 1 ? '' : 's'}`,
        group: 'folder',
        icon: tagIconName(),
        search: `show tag ${t.name}`,
        run: () => this.navigate(fileForUri(tagUri(t.name))),
      })
    }

    /* Dual-pane targets (primary when split + selection). The search text carries
     * a "split pane" alias so a query for "split" surfaces them too. */
    if (tab?.isSplit && sel.length) {
      items.push({
        label: 'Copy to Other Pane',
        group: 'action',
        search: 'Copy to Other Pane split',
        icon: 'edit-copy-symbolic',
        primary: true,
        detail: accelHint('win.copy-to-other-pane'),
        run: () => this._activate('copy-to-other-pane'),
      })
      items.push({
        label: 'Move to Other Pane',
        group: 'action',
        search: 'Move to Other Pane split',
        icon: 'go-next-symbolic',
        primary: true,
        detail: accelHint('win.move-to-other-pane'),
        run: () => this._activate('move-to-other-pane'),
      })
    }

    /* Recent folders (primary), most-frecent first, excluding the current one. */
    const curUri = tab?.location ? tab.location.getUri() : undefined
    const recents = recentFolders(curUri)
    const maxScore = recents[0]?.score || 1
    for (const r of recents) {
      const file = fileForUri(r.uri)
      const label = locationName(file)
      const detail = tildePath(file)
      items.push({
        label,
        detail,
        group: 'folder',
        icon: 'folder-symbolic',
        primary: true,
        search: `${label} ${detail}`,
        frecencyBonus: (r.score / maxScore) * 0.25,
        run: () => this.navigate(file),
      })
    }

    /* Global commands (query-only) — the buried actions a palette surfaces. */
    act('New Tab', 'new-tab', { icon: 'tab-new-symbolic' })
    act('New Window', 'new-window', { icon: 'window-new-symbolic' })
    act('Reload', 'reload', { icon: 'view-refresh-symbolic' })
    act('Toggle Split View', 'toggle-split', { icon: 'view-dual-symbolic' })
    if (tab?.isSplit) act('Focus Other Pane', 'focus-other-pane', { icon: 'go-next-symbolic' })
    act('Search', 'search', { icon: 'system-search-symbolic' })
    act('Enter Location', 'location', { icon: 'go-jump-symbolic' })
    act('Go Home', 'go-home', { icon: 'go-home-symbolic' })
    act('Go Up', 'up', { icon: 'go-up-symbolic' })
    act('Back', 'back', { icon: 'go-previous-symbolic' })
    act('Forward', 'forward', { icon: 'go-next-symbolic' })
    act('Select All', 'select-all', { icon: 'edit-select-all-symbolic' })
    act('Select Items Matching…', 'select-pattern', { icon: 'edit-find-symbolic' })
    act('Invert Selection', 'invert-selection', { icon: 'edit-select-all-symbolic' })
    act('Show Hidden Files', 'show-hidden', { icon: 'view-reveal-symbolic' })
    act('Sort by Name', 'sort-name', { icon: 'view-sort-ascending-symbolic' })
    act('Sort by Size', 'sort-size', { icon: 'view-sort-ascending-symbolic' })
    act('Sort by Type', 'sort-type', { icon: 'view-sort-ascending-symbolic' })
    act('Sort by Modified', 'sort-modified', { icon: 'view-sort-ascending-symbolic' })
    act('Reverse Sort Order', 'sort-desc', { icon: 'view-sort-descending-symbolic' })
    act('List View', 'view-list', { icon: 'view-list-symbolic' })
    act('Grid View', 'view-grid', { icon: 'view-grid-symbolic' })
    act('Zoom In', 'zoom-in', { icon: 'zoom-in-symbolic' })
    act('Zoom Out', 'zoom-out', { icon: 'zoom-out-symbolic' })
    act('Reset Zoom', 'zoom-reset', { icon: 'zoom-original-symbolic' })
    act('New Folder…', 'new-folder', { icon: 'folder-new-symbolic' })
    act('Create Link', 'create-link', { icon: 'insert-link-symbolic' })
    if (tagsService.enabled) {
      act('All Tags', 'manage-tags', { icon: tagIconName() })
      act('New Tag…', 'tag-new', { icon: tagIconName() })
    }
    act('Open in Terminal', 'open-terminal', { icon: 'utilities-terminal-symbolic' })
    act('Analyze Disk Usage', 'disk-usage', { icon: 'drive-harddisk-symbolic' })
    if (inTrash) act('Empty Trash', 'empty-trash', { icon: 'user-trash-full-symbolic' })
    act('Preferences', 'preferences', { icon: 'preferences-system-symbolic' })
    act('Keyboard Shortcuts', 'shortcuts', { icon: 'preferences-desktop-keyboard-symbolic' })
    act('About Files', 'about', { icon: 'help-about-symbolic' })

    return items
  }

  private _inTrash(file: GFile | null = this.activeTab?.location ?? null): boolean {
    return !!file && file.getUri().startsWith('trash:')
  }

  _syncSort(): void {
    for (const [key, a] of Object.entries(this.sortActions))
      a.setState(GLib.Variant.newBoolean(key === this.prefs.sortKey))
  }

  _zoom(delta: number): void {
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.prefs.iconSize + delta))
    if (next === this.prefs.iconSize) return
    this.prefs.iconSize = next
    this.activeTab?.applyPrefs()
  }

  _setViewMode(mode: 'grid' | 'list'): void {
    this.prefs.viewMode = mode
    this.toolbar.setViewIcon(mode)
    this.activeTab?.applyPrefs()
    saveViewPrefs(this.prefs)
  }

  /* Show/hide one sidebar item/section (Preferences → Sidebar). */
  _setSidebarItemVisible(id: string, visible: boolean): void {
    const hidden = this.prefs.sidebarHidden.filter((h) => h !== id)
    if (!visible) hidden.push(id)
    this.prefs.sidebarHidden = hidden
    saveViewPrefs(this.prefs)
    this.sidebar.refresh()
  }

  /* Open the "Visible Columns" chooser. Switches to the list view first so the
   * edits are visible as they apply (columns only affect the list). */
  _chooseColumns(): void {
    if (this.prefs.viewMode !== 'list') this._setViewMode('list')
    columnChooserDialog(this.window, this.prefs.columns, (columns) => {
      this.prefs.columns = columns
      this.activeTab?.applyColumns()
      saveViewPrefs(this.prefs)
    })
  }

  /* ---- Tabs / navigation ---- */
  openTab(file: GFile): Tab {
    const tab = new Tab(this, file)
    this.tabs.push(tab)
    this._activeTab = tab
    this.tabView.setSelectedPage(tab.page)
    this.refreshChrome(tab)
    return tab
  }

  navigate(file: GFile): void {
    this.activeTab?.navigate(file)
  }

  /* Open each item's parent folder and select the item within it — the window
   * side of org.freedesktop.FileManager1.ShowItems ("Show in folder"). Items are
   * grouped by parent so a set spanning several folders opens one tab each; the
   * first group reuses the active tab (which main.ts already pointed at it). A
   * URI with no parent (a filesystem root) is opened directly. */
  revealItems(uris: string[]): void {
    const groups = new Map<string, { parent: GFile; children: string[] }>()
    for (const uri of uris) {
      const parent = fileForUri(uri).getParent()
      if (!parent) {
        this.navigate(fileForUri(uri))
        continue
      }
      const key = parent.getUri()
      const g = groups.get(key) ?? { parent, children: [] }
      g.children.push(uri)
      groups.set(key, g)
    }
    let first = true
    for (const { parent, children } of groups.values()) {
      const tab = first ? this.activeTab! : this.openTab(parent)
      if (first && tab.location?.getUri() !== parent.getUri()) tab.navigate(parent)
      tab.revealAfterLoad(children)
      first = false
    }
    this.window.present()
  }

  /* org.freedesktop.FileManager1.ShowItemProperties: reveal the items, then open
   * the Properties dialog for each (matching Nautilus, which shows one window
   * per item). */
  showItemProperties(uris: string[]): void {
    this.revealItems(uris)
    for (const uri of uris) this._propertiesFor(fileForUri(uri))
  }

  openPath(text: string): void {
    text = text.trim()
    if (!text) return
    if (text.startsWith('!')) {
      this._runCommand(text)
      return
    }
    let file: GFile
    if (text.startsWith('~')) file = fileForPath(HOME + text.slice(1))
    else if (/^[a-z]+:\/\//i.test(text)) file = fileForUri(text)
    else if (text.startsWith('/')) file = fileForPath(text)
    else file = this.activeTab!.location.getChild(text)

    if (file.queryExists(null)) {
      this.toolbar.showStack('pathbar')
      this.navigate(file)
    } else this.toast('Location not found')
  }

  /* `!command` in the location entry runs it in the current directory with
   * output streamed to the command panel; `!!command` opens it in an external
   * terminal instead (interactive escape hatch), and a bare `!!` just opens a
   * terminal. The completion reload targets the tab that launched the command,
   * not whichever tab is active when it exits. */
  private _runCommand(text: string): void {
    const terminal = text.startsWith('!!')
    const command = text.slice(terminal ? 2 : 1).trim()
    const tab = this.activeTab
    const cwd = tab && tab.location.getPath()
    if (!cwd) {
      this.toast('Not a local folder')
      return
    }
    this.toolbar.showStack('pathbar')
    tab.view.focusView()
    if (terminal) {
      if (!spawnTerminal(cwd, command || null, this.prefs.terminal))
        this.toast('No terminal application found')
    } else if (command) {
      this.commandPanel.run(command, cwd, () => tab.reload())
    }
  }

  private _onTabSwitched(): void {
    const page = this.tabView.getSelectedPage()
    if (!page) return
    const tab = this.tabs.find((t) => t.page === page)
    if (!tab) return
    this._activeTab = tab
    if (this.searching) this._setSearch(false)
    this.refreshChrome(tab)
    /* Point the folder-size queue at what's now on screen. */
    for (const p of tab.panes) p.queueDirSizes()
  }

  private _releaseResources(): void {
    for (const dispose of this._disposers.splice(0)) {
      try {
        dispose()
      } catch (e: any) {
        debugLog('dispose-failed', e?.stack ?? String(e))
      }
    }
    for (const tab of this.tabs) {
      try {
        tab.destroy()
      } catch (e: any) {
        debugLog('tab-destroy-failed', e?.stack ?? String(e))
      }
    }
  }

  private _onClosePage(page: any): boolean {
    const tab = this.tabs.find((t) => t.page === page)
    if (tab) {
      tab.destroy()
      this.tabs = this.tabs.filter((t) => t !== tab)
    }
    this.tabView.closePageFinish(page, true)
    /* close-page can also fire from AdwTabView itself (e.g. a tab drag gone
     * wrong), not just Ctrl+W — log who's left so an unexpected close of the
     * last page is traceable. */
    debugLog('close-page', `pages=${this.tabView.getNPages()}`)
    if (this.tabView.getNPages() === 0) {
      debugLog('last-tab-closed', 'closing window')
      this.window.close()
    }
    return true
  }

  onTabChanged(tab: Tab): void {
    if (tab === this._activeTab) this.refreshChrome(tab)
  }

  /* Toggle Quick Look for the active pane: page through the entries the view is
   * showing, starting at the selection; keep the view's selection in sync. */
  togglePreview(tab: Tab): void {
    const view = tab.view
    const entries = view.entries()
    if (!entries.length) return
    if (!this._quicklook) this._quicklook = new QuickLook(this.window)
    this._quicklook.toggle(entries, view.selectedIndex(), (i) => view.selectIndex(i))
  }

  refreshChrome(tab: Tab): void {
    /* Navigating away (breadcrumb, sidebar, back/forward, opening a folder, …)
     * exits search: the pane already dropped its search on navigate, so here we
     * just tear down the search chrome. endSearch() is then a no-op, so the new
     * location that navigation just loaded is left intact. */
    if (this.searching && !tab.searching) this._setSearch(false)
    this.toolbar.pathbar.setLocation(tab.location)
    this.toolbar.locationEntry.setText(tab.location.getPath() || tab.location.getUri())
    this.toolbar.setViewIcon(this.prefs.viewMode)
    this.window.setTitle(locationName(tab.location))
    this.backAction.setEnabled(tab.canGoBack)
    this.forwardAction.setEnabled(tab.canGoForward)
    this.upAction.setEnabled(!!tab.parent)
    this.sidebar.setActive(tab.location)
    this._trashBanner.setRevealed(this._inTrash(tab.location))
  }

  /* ---- Activation + context menu ---- */
  onItemActivated(tab: Tab, info: GFileInfo, file: GFile): void {
    if (isDirectory(info)) {
      tab.navigate(file)
      return
    }
    /* Browse archives in place as a virtual folder (gvfs archive://), reusing
     * the normal view — no extraction. "Open With…" still launches a manager. */
    if (isArchive(displayName(info))) {
      tab.navigate(archiveRootFile(file))
      return
    }
    try {
      Gio.AppInfo.launchDefaultForUri(file.getUri(), null)
    } catch {
      this.toast(`Could not open “${displayName(info)}”`)
    }
  }

  showContextMenu(tab: Tab, widget: any, x: number, y: number, target: Entry | null): void {
    const inTrash = this._inTrash(tab.location)
    this._pasteTarget = target && isDirectory(target.info) && !inTrash ? target.file : tab.location
    /* The bookmark entry acts on the folder under the cursor (`_ctxFile`); only
     * real folders outside the Trash can be bookmarked. */
    const bmFile = target && isDirectory(target.info) && !inTrash ? target.file : null
    this._ctxFile = bmFile
    const bookmark: 'add' | 'remove' | null =
      bmFile && bmFile.getUri().startsWith('file://')
        ? isBookmarked(bmFile)
          ? 'remove'
          : 'add'
        : null
    /* Tags apply to the selection; only real (file://) items can carry them. */
    const sel = this._selected()
    const taggable =
      tagsService.enabled &&
      !!target &&
      !inTrash &&
      sel.length > 0 &&
      sel.every((s) => s.file.getUri().startsWith('file://'))
    let tags: TagMenuContext | null = null
    let customs: Array<{ id: string; build: (pop: any) => any }> | null = null
    if (taggable) {
      const files = sel.map((s) => s.file)
      const assigned = sel.some((s) => tagsService.tagsOf(s.file.getUri()).length > 0)
      if (customMenuSupported()) {
        tags = {
          custom: true,
          overflow: tagsService.visibleTags().length > TAG_DOTS_FIT,
          assigned,
          items: [],
        }
        const onToggle = (name: string): void => this._toggleTag(files, name)
        customs = [
          {
            id: 'tag-dots',
            build: (pop: any) =>
              buildTagDotsRow(files, onToggle, () => {
                pop.popdown()
                this._activate('tag-new')
              }),
          },
        ]
        if (tags.overflow)
          customs.push({ id: 'tag-list', build: () => buildTagListRows(files, onToggle) })
      } else {
        tags = { custom: false, overflow: false, assigned, items: this._buildTagActions(files) }
      }
    }
    this._popupMenu(
      buildContextMenu({
        target,
        inTrash,
        clipboardEmpty: this.clipboard.isEmpty,
        isSplit: tab.isSplit,
        bookmark,
        tags,
        canShowInFolder: this._canShowInFolder(tab, sel),
      }),
      widget,
      x,
      y,
      customs,
    )
  }

  /* Context menu for a drive/partition row in the Computer view. Its actions
   * target `_ctxFile` (the drive's mount point), not a file-view selection. */
  showDriveMenu(file: GFile, widget: any, x: number, y: number): void {
    this._ctxFile = file
    const menu = Gio.Menu.new()
    const open = Gio.Menu.new()
    open.append('Open', 'win.drive-open')
    open.append('Open in New Tab', 'win.drive-open-tab')
    menu.appendSection(null, open)
    const info = Gio.Menu.new()
    info.append('Analyze Disk Usage', 'win.drive-usage')
    info.append('Properties', 'win.drive-properties')
    menu.appendSection(null, info)
    this._popupMenu(menu, widget, x, y)
  }

  /* Context menu for a bookmark row in the sidebar. Its actions target
   * `_ctxFile` (the bookmarked folder), set when the menu is opened. */
  showBookmarkMenu(file: GFile, widget: any, x: number, y: number): void {
    this._ctxFile = file
    const menu = Gio.Menu.new()
    const open = Gio.Menu.new()
    open.append('Open', 'win.bookmark-open')
    open.append('Open in New Tab', 'win.bookmark-open-tab')
    menu.appendSection(null, open)
    const edit = Gio.Menu.new()
    edit.append('Remove From Sidebar', 'win.remove-bookmark')
    menu.appendSection(null, edit)
    this._popupMenu(menu, widget, x, y)
  }

  private _popupMenu(
    menu: any,
    widget: any,
    x: number,
    y: number,
    customs: Array<{ id: string; build: (pop: any) => any }> | null = null,
  ): void {
    const pop = Gtk.PopoverMenu.newFromModel(menu)
    pop.setParent(widget)
    pop.setHasArrow(false)
    /* Fill the model's custom-widget placeholders (the tags dot row / list).
     * Ids without a matching placeholder are simply skipped by addChild. */
    for (const c of customs ?? []) {
      try {
        pop.addChild(c.build(pop), c.id)
      } catch {
        /* menu still usable without the widget */
      }
    }
    try {
      const r = new Gdk.Rectangle()
      r.x = Math.round(x)
      r.y = Math.round(y)
      r.width = 1
      r.height = 1
      pop.setPointingTo(r)
    } catch {}
    this._ctxPopover = pop
    /* Defer unparent: GtkPopoverMenu activates the chosen item's action *after*
     * it closes, so detaching synchronously here would strand the action group
     * and the action would never fire. */
    pop.on('closed', () => {
      this._ctxPopover = null
      if (this._pendingTagsChanged) {
        this._pendingTagsChanged = false
        this._applyTagsChanged()
      }
      GLib.timeoutAdd(GLib.PRIORITY_DEFAULT_IDLE, 100, () => {
        try {
          pop.unparent()
        } catch {}
        return false
      })
    })
    pop.popup()
  }

  /* ---- Operations ---- */
  _selected(): Entry[] {
    return this.activeTab ? this.activeTab.view.getSelected() : []
  }
  private _selectedFiles(): GFile[] {
    return this._selected().map((s) => s.file)
  }

  /* The file an entry really points at: Recent (and similar backends) list
   * proxy URIs carrying the real location in standard::target-uri. */
  private _realFile(entry: Entry): GFile {
    const target = entry.info.getAttributeString?.('standard::target-uri')
    return target ? fileForUri(target) : entry.file
  }

  /* Whether the selection is displayed outside its parent folder — a tag
   * listing, search results (even direct children: revealing exits the
   * search), Recent — so "Show in Folder" makes sense. */
  private _canShowInFolder(tab: Tab | null, sel: Entry[]): boolean {
    const loc = tab?.location
    if (!loc || !sel.length || this._inTrash(loc)) return false
    if (tab.isShowingSearch) return true
    const locUri = loc.getUri()
    return sel.some((s) => {
      const p = this._realFile(s).getParent()
      return !!p && p.getUri() !== locUri
    })
  }

  /* Reveal the selection in its parent folder(s), selecting the items — the
   * same path org.freedesktop.FileManager1 "Show in folder" uses. */
  private _showInFolder(): void {
    const uris = this._selected()
      .map((s) => this._realFile(s))
      .filter((f) => !!f.getParent())
      .map((f) => f.getUri())
    if (uris.length) this.revealItems(uris)
  }

  async _newFolder(): Promise<void> {
    if (!this.activeTab) return
    const name = await promptText(this.window, {
      heading: 'New Folder',
      value: 'New Folder',
      okLabel: 'Create',
      selectBasename: true,
    })
    if (!name) return
    const dir = this.activeTab.location
    const folder = this.fileOps.newFolder(dir, name)
    this.undo.push({
      undo: () => this.fileOps.trash([folder]),
      redo: () => this.fileOps.newFolder(dir, name),
      undoLabel: 'Undo Create Folder',
      redoLabel: 'Redo Create Folder',
    })
    this.toast(`Created “${name}”`)
  }

  _link(): void {
    const files = this._selectedFiles()
    if (!files.length || !this.activeTab) return
    const dest = this.activeTab.location
    if (!this.fileOps.link(files, dest)) return
    const links = files.map((f) => dest.getChild(f.getBasename()))
    this.undo.push({
      undo: () => this.fileOps.trash(links),
      redo: () => this.fileOps.link(files, dest),
      undoLabel: 'Undo Create Link',
      redoLabel: 'Redo Create Link',
    })
    this.toast(files.length > 1 ? 'Links created' : 'Link created')
  }

  /* ---- Bookmarks ---- */
  /* Bookmark `file`. Only real folders are bookmarkable — the virtual places
   * (Recent, Trash, Computer) already have their own permanent sidebar entries. */
  _addBookmark(file: GFile | null): void {
    if (!file) return
    if (!file.getUri().startsWith('file://')) {
      this.toast('Only folders can be bookmarked')
      return
    }
    if (isBookmarked(file)) {
      this.toast(`“${locationName(file)}” is already bookmarked`)
      return
    }
    if (!addBookmark(file)) {
      this.toast('Could not save bookmark')
      return
    }
    this.sidebar.refresh()
    this.sidebar.setActive(this.activeTab?.location ?? file)
    this.toast(`Bookmarked “${locationName(file)}”`)
  }

  _removeBookmark(file: GFile | null): void {
    if (!file || !removeBookmark(file)) return
    this.sidebar.refresh()
    this.sidebar.setActive(this.activeTab?.location ?? file)
    this.toast(`Removed “${locationName(file)}” from the sidebar`)
  }

  /* Select every item in the current folder whose name matches a shell glob
   * (nautilus's "Select Items Matching", Ctrl+S). */
  private async _selectPattern(): Promise<void> {
    const view = this.activeTab?.view
    if (!view) return
    const pattern = await promptText(this.window, {
      heading: 'Select Items Matching',
      body: 'Use * and ? as wildcards (e.g. “*.png”).',
      placeholder: 'Pattern',
      okLabel: 'Select',
    })
    if (!pattern) return
    const count = view.selectPattern(pattern)
    view.focusView()
    this.toast(
      count > 0 ? `Selected ${count} item${count === 1 ? '' : 's'}` : 'No items match the pattern',
    )
  }

  _openSelection(): void {
    const sel = this._selected()
    if (sel[0]) this.onItemActivated(this.activeTab!, sel[0].info, sel[0].file)
  }

  _openNewTab(): void {
    for (const s of this._selected()) if (isDirectory(s.info)) this.openTab(s.file)
  }

  _openTerminal(): void {
    const path = this.activeTab && this.activeTab.location.getPath()
    if (!path) return
    if (!spawnTerminal(path, null, this.prefs.terminal)) this.toast('No terminal application found')
  }

  _setWallpaper(): void {
    const sel = this._selected()[0]
    if (!sel) return
    try {
      const settings = new Gio.Settings({ schemaId: 'org.gnome.desktop.background' })
      const uri = sel.file.getUri()
      settings.setString('picture-uri', uri)
      settings.setString('picture-uri-dark', uri)
      this.toast('Wallpaper set')
    } catch {
      this.toast('Could not set wallpaper')
    }
  }

  _clip(cut: boolean): void {
    const files = this._selectedFiles()
    if (!files.length) return
    this.clipboard.set(files, cut)
    try {
      this.window.getClipboard().setContent(fileClipboardProvider(files, cut))
    } catch {
      /* system clipboard best-effort */
    }
    this.toast(`${files.length} item${files.length > 1 ? 's' : ''} ${cut ? 'cut' : 'copied'}`)
  }

  /* Paste files copied in another app: read the system clipboard's uri-list and
   * copy them into dest (best-effort; used when the in-app clipboard is empty). */
  private _pasteFromSystem(dest: GFile): void {
    try {
      const cb = this.window.getClipboard()
      cb.readTextAsync(null, (...a: any[]) => {
        let text
        try {
          text = cb.readTextFinish(a[1])
        } catch {
          return
        }
        if (Array.isArray(text)) text = text[0]
        const files = String(text || '')
          .split(/\r?\n/)
          .filter((u) => u.startsWith('file://'))
          .map((u) => fileForUri(u))
        if (files.length) this.fileOps.copy(files, dest)
      })
    } catch {
      /* no system clipboard */
    }
  }

  /* Files dropped into a view. Dropping onto a folder cell (targetDir) moves
   * them into it; dropping onto the background copies them into the current
   * folder (the cross-app case). Files already in the destination are skipped. */
  async onDropFiles(tab: Tab, files: GFile[], targetDir?: GFile): Promise<void> {
    const dest = targetDir ?? tab.location
    const destUri = dest.getUri()
    const incoming = files.filter((f) => {
      const p = f.getParent()
      return !p || p.getUri() !== destUri
    })
    if (!incoming.length) return
    const plan = await this._resolvePlan(incoming, dest, !!targetDir)
    if (!plan || !plan.items.length) return
    if (targetDir) {
      const origParent = incoming[0].getParent()
      let dests = this.fileOps.moveItems(plan.items, plan.prune)
      if (plan.merged) this.toast('Merged folders can’t be undone')
      else if (origParent)
        this.undo.push({
          undo: () => {
            dests = this.fileOps.move(dests, origParent)
          },
          redo: () => {
            dests = this.fileOps.moveItems(plan.items, plan.prune)
          },
          undoLabel: 'Undo Move',
          redoLabel: 'Redo Move',
        })
    } else {
      let dests = this.fileOps.copyItems(plan.items)
      if (plan.merged) this.toast('Merged folders can’t be undone')
      else
        this.undo.push({
          undo: () => this.fileOps.trash(dests),
          redo: () => {
            dests = this.fileOps.copyItems(plan.items)
          },
          undoLabel: 'Undo Copy',
          redoLabel: 'Redo Copy',
        })
    }
  }

  /* Turn a set of sources + a destination into a runnable copy/move plan,
   * prompting for name collisions and recursively merging directory-on-directory
   * conflicts. Returns null if the user cancels, else { items, prune, merged } —
   * see planTransfer. `move` distinguishes cut/move from copy. */
  private _resolvePlan(
    files: GFile[],
    destDir: GFile,
    move = false,
  ): Promise<{ items: CopyItem[]; prune: GFile[]; merged: boolean } | null> {
    return planTransfer(this.window, files, destDir, move)
  }

  async _paste(): Promise<void> {
    const dest = this._pasteTarget || this.activeTab?.location
    if (!dest) return
    if (this.clipboard.isEmpty) {
      this._pasteFromSystem(dest)
      return
    }
    const files = this.clipboard.files.slice()
    const cut = this.clipboard.cut
    const plan = await this._resolvePlan(files, dest, cut)
    if (!plan || !plan.items.length) return
    if (cut) {
      const origParent = files[0].getParent()
      let dests = this.fileOps.moveItems(plan.items, plan.prune)
      this.clipboard.clear()
      if (plan.merged) this.toast('Merged folders can’t be undone')
      else if (origParent)
        this.undo.push({
          undo: () => {
            dests = this.fileOps.move(dests, origParent)
          },
          redo: () => {
            dests = this.fileOps.move(dests, dest)
          },
          undoLabel: 'Undo Move',
          redoLabel: 'Redo Move',
        })
    } else {
      let dests = this.fileOps.copyItems(plan.items)
      if (plan.merged) this.toast('Merged folders can’t be undone')
      else
        this.undo.push({
          undo: () => this.fileOps.trash(dests),
          redo: () => {
            dests = this.fileOps.copyItems(plan.items)
          },
          undoLabel: 'Undo Copy',
          redoLabel: 'Redo Copy',
        })
    }
  }

  /* Route Rename to single-item or batch based on selection size. */
  _renameSelected(): void {
    const sel = this._selected()
    if (sel.length > 1) this._batchRename(sel)
    else this._rename()
  }

  private async _batchRename(sel: Entry[]): Promise<void> {
    const plan = await batchRenameDialog(this.window, sel)
    if (!plan || !plan.length) return
    const items = plan
      .map((p) => ({ from: p.from, to: p.to, cur: this.fileOps.rename(p.file, p.to) }))
      .filter((x) => x.cur)
    if (!items.length) return
    this.undo.push({
      undo: () =>
        items.forEach((x) => {
          const b = this.fileOps.rename(x.cur, x.from)
          if (b) x.cur = b
        }),
      redo: () =>
        items.forEach((x) => {
          const f = this.fileOps.rename(x.cur, x.to)
          if (f) x.cur = f
        }),
      undoLabel: 'Undo Rename',
      redoLabel: 'Redo Rename',
    })
    this.toast(`Renamed ${items.length} file${items.length > 1 ? 's' : ''}`)
  }

  private async _rename(): Promise<void> {
    const sel = this._selected()
    if (sel.length !== 1) return
    const oldName = displayName(sel[0].info)
    const newName = await promptText(this.window, {
      heading: 'Rename',
      value: oldName,
      okLabel: 'Rename',
      selectBasename: true,
    })
    if (!newName || newName === oldName) return
    let cur = this.fileOps.rename(sel[0].file, newName)
    if (!cur) return
    this.undo.push({
      undo: () => {
        const back = this.fileOps.rename(cur, oldName)
        if (back) cur = back
      },
      redo: () => {
        const fwd = this.fileOps.rename(cur, newName)
        if (fwd) cur = fwd
      },
      undoLabel: 'Undo Rename',
      redoLabel: 'Redo Rename',
    })
    this.toast(`Renamed to “${newName}”`)
  }

  _trash(): void {
    const files = this._selectedFiles()
    if (!files.length || !this.fileOps.trash(files)) return
    this.undo.push({
      undo: () => this.fileOps.restoreFromTrash(files),
      redo: () => this.fileOps.trash(files),
      undoLabel: 'Undo Move to Trash',
      redoLabel: 'Redo Move to Trash',
    })
    const n = files.length
    this.toast(`Moved ${n} item${n > 1 ? 's' : ''} to Trash`, { label: 'Undo', name: 'win.undo' })
  }

  async _delete(): Promise<void> {
    const files = this._selectedFiles()
    if (!files.length) return
    const ok = await confirm(this.window, {
      heading: `Permanently delete ${files.length} item${files.length > 1 ? 's' : ''}?`,
      body: 'This action cannot be undone.',
      okLabel: 'Delete',
    })
    if (ok) this.fileOps.deletePermanently(files)
  }

  _properties(): void {
    const sel = this._selected()
    if (sel[0]) showProperties(this.window, sel[0].info, sel[0].file)
  }

  /* Properties for an arbitrary file (pathbar crumb menu, Computer drive menu). */
  _propertiesFor(file: GFile, opts?: { expandUsage?: boolean }): void {
    try {
      const info = file.queryInfo(ATTRS, Gio.FileQueryInfoFlags.NONE, null)
      showProperties(this.window, info, file, opts)
    } catch {}
  }

  _extractHere(): void {
    if (!this.activeTab) return
    const dest = this.activeTab.location
    for (const s of this._selected())
      if (isArchive(displayName(s.info))) this.archive.extractToNewFolder(s.file, dest)
  }

  async _compress(): Promise<void> {
    const files = this._selectedFiles()
    if (!files.length || !this.activeTab) return
    const base = files.length === 1 ? files[0].getBasename() : 'Archive'
    const res = await compressDialog(this.window, base)
    if (!res) return
    this.archive.compress(files, this.activeTab.location.getChild(res.name), res.format)
  }

  _restore(): void {
    const pairs = this._selected()
      .map((s) => [s.file, s.info.getAttributeByteString('trash::orig-path')] as [GFile, string])
      .filter((p) => !!p[1])
    if (pairs.length) this.fileOps.restore(pairs)
  }

  /* Restore the selected Trash items into a folder the user picks, rather than
   * their recorded original location (which may no longer exist, or where the
   * user simply doesn't want them). */
  private async _restoreTo(): Promise<void> {
    const sel = this._selected()
    if (!sel.length) return
    const dir = await chooseFolder(this.window, { title: 'Restore to Folder' })
    if (!dir) return
    const items = sel.map((s) => ({ file: s.file, name: displayName(s.info) }))
    if (this.fileOps.restoreTo(items, dir))
      this.toast(
        `Restored ${items.length} item${items.length > 1 ? 's' : ''} to “${locationName(dir)}”`,
      )
  }

  async _emptyTrash(): Promise<void> {
    const ok = await confirm(this.window, {
      heading: 'Empty all items from Trash?',
      body: 'All items will be permanently deleted.',
      okLabel: 'Empty Trash',
    })
    if (ok) this.fileOps.emptyTrash()
  }

  /* ---- Search / location ---- */
  _showLocationEntry(): void {
    /* Always open on the current location: refreshChrome only updates the text
     * on navigation, so a `!command` or an Escaped edit would otherwise leak
     * stale text into the next open. */
    const tab = this.activeTab
    if (tab) this.toolbar.locationEntry.setText(tab.location.getPath() || tab.location.getUri())
    this.toolbar.showStack('location')
    this.toolbar.locationEntry.grabFocus()
    this.toolbar.locationEntry.selectRegion(0, -1)
  }

  _toggleSearch(): void {
    this._setSearch(!this.searching)
  }

  private _setSearch(on: boolean): void {
    this.searching = on
    this.searchAction.setState(GLib.Variant.newBoolean(on))
    if (on) {
      this.toolbar.showStack('search')
      this.toolbar.searchEntry.grabFocus()
      this.activeTab?.beginSearch()
    } else {
      this.toolbar.showStack('pathbar')
      this.toolbar.searchEntry.setText('')
      this.activeTab?.endSearch()
    }
  }

  toast(text: string, action?: { label: string; name: string }): void {
    const t = new Adw.Toast({ title: text, useMarkup: false })
    if (action) {
      t.setButtonLabel(action.label)
      t.setActionName(action.name)
    }
    this.toastOverlay.addToast(t)
  }
}
