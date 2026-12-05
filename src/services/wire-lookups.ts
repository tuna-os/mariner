import { installLookups } from '../core/lookups.ts'
import { dirSizes } from './dir-size-service.ts'
import { tagsService } from './tags-service.ts'

/* Connect the core formatters (folder sizes, Tags column) to the live
 * services. Called once from main.ts at startup, before any window exists, so
 * the wiring no longer depends on which service module happened to be
 * imported first. See core/lookups.ts for the contract. */
export function wireServiceLookups(): void {
  installLookups({
    dirSizeBytes: (info) => {
      const path = info._file?.getPath?.()
      return path ? dirSizes.bytesOf(path) : null
    },
    dirSizePending: (info) => {
      const path = info._file?.getPath?.()
      return path ? dirSizes.isPending(path) : false
    },
    /* Live after toggles, hidden tags filtered. */
    tagsText: (info) => {
      const file = (info as any)._file
      return file ? tagsService.tagObjectsOf(file.getUri()).map(t => t.name).join(', ') : ''
    },
  })
}
