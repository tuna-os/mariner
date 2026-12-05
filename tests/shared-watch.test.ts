import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { SharedWatchRegistry } from '../src/core/shared-watch.ts'

describe('SharedWatchRegistry', () => {
  test('attaches one watch per key and notifies every subscriber', () => {
    const reg = new SharedWatchRegistry()
    let attached = 0
    let fire: () => void = () => {}
    const attach = (notify: () => void) => { attached++; fire = notify; return { cancel() {} } }
    let a = 0, b = 0
    reg.subscribe('/docs', () => a++, attach)
    reg.subscribe('/docs', () => b++, attach)
    assert.equal(attached, 1)
    fire()
    assert.deepEqual([a, b], [1, 1])
  })

  test('cancels the watch only when the last subscriber leaves', () => {
    const reg = new SharedWatchRegistry()
    let cancelled = 0
    const attach = () => ({ cancel() { cancelled++ } })
    const u1 = reg.subscribe('/docs', () => {}, attach)
    const u2 = reg.subscribe('/docs', () => {}, attach)
    u1(); u1()
    assert.equal(cancelled, 0)
    u2()
    assert.equal(cancelled, 1)
    assert.equal(reg.size, 0)
  })

  test('different keys get separate watches, and re-subscribing re-attaches', () => {
    const reg = new SharedWatchRegistry()
    let attached = 0
    const attach = () => { attached++; return { cancel() {} } }
    const u = reg.subscribe('/a', () => {}, attach)
    reg.subscribe('/b', () => {}, attach)
    assert.equal(attached, 2)
    u()
    reg.subscribe('/a', () => {}, attach)
    assert.equal(attached, 3)
  })

  test('a backend without a monitor still subscribes cleanly', () => {
    const reg = new SharedWatchRegistry()
    const u = reg.subscribe('recent:///', () => {}, () => { throw new Error('no monitor') })
    u()
    assert.equal(reg.size, 0)
  })
})
