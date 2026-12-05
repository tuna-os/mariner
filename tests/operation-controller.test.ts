import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { describe, test } from 'node:test'

import { OperationController } from '../src/services/operation-controller.ts'

function setup() {
  const calls: string[] = []
  const fileOps: any = Object.assign(new EventEmitter(), {
    cancel: (id: number) => calls.push(`cancel${id}`),
    pause: (id: number) => calls.push(`fpause${id}`),
    resume: (id: number) => calls.push(`fresume${id}`),
  })
  const archive: any = Object.assign(new EventEmitter(), {
    pause: (id: number) => calls.push(`apause${id}`),
    resume: (id: number) => calls.push(`aresume${id}`),
  })
  const bound: Array<{ emitter: any; prefix: string; actions: any }> = []
  let unbound = 0
  const queue = {
    bind: (emitter: any, prefix: string, actions: any) => {
      bound.push({ emitter, prefix, actions })
      return () => unbound++
    },
  }
  const messages: string[] = []
  const ctl = new OperationController({ fileOps, archive }, queue, (m) => messages.push(m))
  return { ctl, fileOps, archive, bound, messages, calls, unbound: () => unbound }
}

describe('OperationController', () => {
  test('binds both services to the queue with their actions', () => {
    const t = setup()
    t.ctl.attach()
    assert.deepEqual(t.bound.map((b) => b.prefix), ['f', 'a'])
    t.bound[0].actions.cancel(1)
    t.bound[0].actions.pause(2)
    t.bound[1].actions.resume(3)
    assert.deepEqual(t.calls, ['cancel1', 'fpause2', 'aresume3'])
    assert.equal(t.bound[1].actions.cancel, undefined)
  })

  test('turns errors and archive completion into messages', () => {
    const t = setup()
    t.ctl.attach()
    t.fileOps.emit('error', { title: 'Copy', message: 'no space' })
    t.archive.emit('done', { title: 'Extract' })
    t.archive.emit('error', { title: 'Compress', message: 'boom' })
    assert.deepEqual(t.messages, ['Copy failed: no space', 'Extract — done', 'Compress failed: boom'])
  })

  test('dispose removes listeners and queue bindings', () => {
    const t = setup()
    t.ctl.attach()
    t.ctl.dispose()
    t.archive.emit('done', { title: 'Extract' })
    assert.deepEqual(t.messages, [])
    assert.equal(t.unbound(), 2)
    assert.equal(t.fileOps.listenerCount('error'), 0)
  })
})
