import { ClipboardService } from './clipboard-service.ts'
import { FileOperations } from './file-operations.ts'
import { UndoService } from './undo-service.ts'
import { ArchiveService } from './archive-service.ts'
import { dirSizes } from './dir-size-service.ts'
import { recentFolders } from './recent-folders.ts'
import { tagsService } from './tags-service.ts'

/**
 * ServiceRegistry encapsulates all application services.
 * This allows:
 * - Services to be created once at app startup (not in AppWindow)
 * - Services to be injected into AppWindow (testable with mocks)
 * - Services to be reused in other contexts (CLI, headless tools)
 * - Clear dependency graph (all services in one place)
 */
export class ServiceRegistry {
  clipboard: ClipboardService
  fileOps: FileOperations
  undo: UndoService
  archive: ArchiveService
  /* Process-wide stores. They default to the module singletons so every window
   * shares one tag index and one size cache, but a caller (a test, a headless
   * tool) can pass its own instances through `overrides`. */
  dirSizes: typeof dirSizes
  tags: typeof tagsService
  recentFolders: typeof recentFolders

  constructor(overrides: Partial<Pick<ServiceRegistry, 'dirSizes' | 'tags' | 'recentFolders'>> = {}) {
    this.dirSizes = overrides.dirSizes ?? dirSizes
    this.tags = overrides.tags ?? tagsService
    this.recentFolders = overrides.recentFolders ?? recentFolders
    this.clipboard = new ClipboardService()
    this.fileOps = new FileOperations()
    this.undo = new UndoService()
    this.archive = new ArchiveService()
  }
}
