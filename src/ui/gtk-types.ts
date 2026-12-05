/* Structural types for the GTK/libadwaita objects the UI layer touches.
 *
 * `gi.d.ts` declares every `gi:` namespace as `any`, so a field typed `any`
 * gets no checking at all. These interfaces describe only the members this
 * codebase calls, so a misspelt method or a wrong argument count fails
 * `npm run typecheck`. They are deliberately minimal and structural: add a
 * member when code needs it. There is no index signature, so an unknown
 * member is a compile error, which is the point.
 *
 * `on` is node-gtk's signal connector: `widget.on('signal-name', handler)`.
 * Handler arguments vary per signal and node-gtk appends the emitter, so the
 * handler stays `(...args: any[]) => any`. */

// biome-ignore lint/suspicious/noExplicitAny: handler arguments differ per signal
export type SignalHandler = (...args: any[]) => unknown

export interface GObjectLike {
  on(signal: string, handler: SignalHandler): number
}

export interface WidgetLike extends GObjectLike {
  grabFocus(): boolean
  addCssClass(name: string): void
}

export interface EditableLike extends WidgetLike {
  setText(text: string): void
  selectRegion(start: number, end: number): void
}

export interface ActionLike extends GObjectLike {
  setEnabled(enabled: boolean): void
  setState(state: unknown): void
}

export interface ToastOverlayLike extends WidgetLike {
  addToast(toast: unknown): void
  setChild(child: unknown): void
}

export interface SplitViewLike extends WidgetLike {
  setContent(content: unknown): void
  setSidebar(sidebar: unknown): void
}

export interface BannerLike extends WidgetLike {
  setRevealed(revealed: boolean): void
}

export interface TabViewLike extends WidgetLike {
  closePageFinish(page: unknown, confirm: boolean): void
  getNPages(): number
  getSelectedPage(): unknown
  setSelectedPage(page: unknown): void
  append(child: unknown): unknown
  closePage(page: unknown): boolean
  selectPreviousPage(): boolean
  selectNextPage(): boolean
}

export interface ClipboardLike {
  setContent(provider: unknown): boolean
  readTextAsync(cancellable: unknown, callback: SignalHandler): void
  readTextFinish(result: unknown): string | null
}

export interface ApplicationWindowLike extends WidgetLike {
  addAction(action: unknown): void
  removeAction(name: string): void
  addBreakpoint(breakpoint: unknown): void
  addController(controller: unknown): void
  close(): void
  present(): void
  maximize(): void
  isMaximized(): boolean
  getClipboard(): ClipboardLike
  getDefaultSize(): [number, number] | number[]
  setDefaultSize(width: number, height: number): void
  setContent(content: unknown): void
  setTitle(title: string): void
}
