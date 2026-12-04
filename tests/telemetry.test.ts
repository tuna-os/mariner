import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'

import { configureTelemetry, logOperation, timeOperation } from '../src/core/telemetry.ts'

afterEach(() => configureTelemetry())

describe('telemetry', () => {
  test('is silent when disabled', () => {
    const lines: string[] = []
    configureTelemetry({ enabled: false, sink: l => lines.push(l) })
    logOperation({ event: 'x', operation: 'search' })
    timeOperation({ event: 'y', operation: 'search' })()
    assert.deepEqual(lines, [])
  })

  test('emits a prefixed JSON line with rounded duration', () => {
    const lines: string[] = []
    configureTelemetry({ enabled: true, sink: l => lines.push(l) })
    logOperation({ event: 'search_complete', operation: 'search', details: { result_count: 3 }, duration_ms: 12.6 })
    assert.equal(lines.length, 1)
    assert.ok(lines[0].startsWith('telemetry:'))
    const e = JSON.parse(lines[0].slice('telemetry:'.length))
    assert.equal(e.event, 'search_complete')
    assert.equal(e.details.result_count, 3)
    assert.equal(e.duration_ms, 13)
    assert.ok(typeof e.ts === 'string')
  })

  test('timeOperation merges details and records a duration', () => {
    const lines: string[] = []
    configureTelemetry({ enabled: true, sink: l => lines.push(l) })
    timeOperation({ event: 'folder_open', operation: 'folder_open', details: { a: 1 } })({ item_count: 2 })
    const e = JSON.parse(lines[0].slice('telemetry:'.length))
    assert.deepEqual(e.details, { a: 1, item_count: 2 })
    assert.ok(e.duration_ms >= 0)
  })

  test('a throwing sink never propagates', () => {
    configureTelemetry({ enabled: true, sink: () => { throw new Error('boom') } })
    logOperation({ event: 'x', operation: 'search' })
  })
})
