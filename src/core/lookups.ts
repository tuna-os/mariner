import type { GFileInfo } from './types.ts'

/* Lookups core formatters need from services (folder sizes, live tags).
 *
 * core/ must not import services/ (services import core), so the data a
 * formatter needs from a service arrives through this one typed table instead
 * of per-module setters that services called as an import side effect. The
 * contract is therefore in one place:
 *
 *  - Defaults are inert and documented: folder sizes unknown, nothing pending,
 *    tags read from the entry's xattr snapshot. A test that imports core alone
 *    gets exactly these, whatever else was imported before it.
 *  - Production installs the service-backed implementations once, at startup,
 *    via services/wire-lookups.ts (called from main.ts) — never at import time.
 *  - Tests that want other behaviour call `installLookups` with fakes and
 *    `resetLookups` afterwards. */
export interface Lookups {
  /* Recursive size of a folder; null when the feature is off, the location is
   * not local, or the size is not known yet. */
  dirSizeBytes: (info: GFileInfo) => number | null
  /* A folder-size scan is queued or running (the Size column shows "…"). */
  dirSizePending: (info: GFileInfo) => boolean
  /* Text for the Tags column. */
  tagsText: (info: GFileInfo) => string
}

const DEFAULTS: Readonly<Lookups> = {
  dirSizeBytes: () => null,
  dirSizePending: () => false,
  tagsText: info =>
    String(info.getAttributeString?.('xattr::xdg.tags') || '')
      .split(',').map(s => s.trim()).filter(Boolean).join(', '),
}

/* Read at call time by the formatters; mutated only through installLookups. */
export const lookups: Lookups = { ...DEFAULTS }

export function installLookups(overrides: Partial<Lookups>): void {
  Object.assign(lookups, overrides)
}

export function resetLookups(): void {
  Object.assign(lookups, DEFAULTS)
}
