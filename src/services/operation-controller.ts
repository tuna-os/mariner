import type { OpError } from '../core/types.ts'

/* Structural views of what the controller needs, so it is testable with plain
 * emitters and carries no GTK dependency. */
interface Emitter {
  on(event: string, fn: (...args: any[]) => void): unknown
  off(event: string, fn: (...args: any[]) => void): unknown
}
interface Cancellable extends Emitter {
  pause(id: number): void
  resume(id: number): void
}
export interface OperationServices {
  fileOps: Cancellable & { cancel(id: number): void }
  archive: Cancellable
}
export interface OperationQueue {
  bind(
    emitter: any,
    prefix: string,
    actions: {
      cancel?: (id: number) => void
      pause?: (id: number) => void
      resume?: (id: number) => void
    },
  ): () => void
}

/**
 * OperationController owns the wiring between the operation services
 * (file operations, archives) and their consumers: it binds both to a progress
 * queue and turns their completion/error events into user messages. AppWindow
 * supplies a queue and a `notify` sink; a headless caller can supply others.
 */
export class OperationController {
  private _disposers: Array<() => void> = []

  private services: OperationServices
  private queue: OperationQueue
  private notify: (message: string) => void

  constructor(
    services: OperationServices,
    queue: OperationQueue,
    notify: (message: string) => void,
  ) {
    this.services = services
    this.queue = queue
    this.notify = notify
  }

  /* Wire everything. Idempotent only via dispose(); call once per controller. */
  attach(): void {
    const { fileOps, archive } = this.services
    this._disposers.push(
      this.queue.bind(fileOps, 'f', {
        cancel: (id) => fileOps.cancel(id),
        pause: (id) => fileOps.pause(id),
        resume: (id) => fileOps.resume(id),
      }),
      this.queue.bind(archive, 'a', {
        pause: (id) => archive.pause(id),
        resume: (id) => archive.resume(id),
      }),
    )
    /* Quick-op success toasts come from the callers that record undo (so they
     * can attach an Undo button); only failures are reported here. */
    this._listen(fileOps, 'error', ({ title, message }: OpError) =>
      this.notify(`${title} failed: ${message}`),
    )
    this._listen(archive, 'done', ({ title }: { title: string }) => this.notify(`${title} — done`))
    this._listen(archive, 'error', ({ title, message }: OpError) =>
      this.notify(`${title} failed: ${message}`),
    )
  }

  /* Remove every listener and queue binding added by attach(). */
  dispose(): void {
    for (const d of this._disposers.splice(0)) d()
  }

  private _listen(emitter: Emitter, event: string, fn: (...args: any[]) => void): void {
    emitter.on(event, fn)
    this._disposers.push(() => emitter.off(event, fn))
  }
}
