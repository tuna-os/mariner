/* Opt-in structured operation events. Off unless MARINER_TELEMETRY=1; when on,
 * one JSON object per line goes to stderr behind a `telemetry:` prefix
 * (`mariner 2>&1 | grep '^telemetry:'`). Nothing is written to disk or sent
 * anywhere. Events carry counts and timings only — never search text, file
 * names or paths, which are user content. No gi: imports, so it is unit
 * testable without node-gtk. */

export interface TelemetryEvent {
  event: string
  operation: 'search' | 'disk_scan' | 'folder_open' | 'file_operation'
  details?: Record<string, string | number | boolean | null>
  duration_ms?: number
}

type Sink = (line: string) => void

const stderrSink: Sink = line => {
  try { process.stderr.write(line + '\n') } catch { /* non-fatal */ }
}

let sink: Sink = stderrSink
let forced: boolean | null = null

export function telemetryEnabled(): boolean {
  return forced ?? process.env.MARINER_TELEMETRY === '1'
}

/* Test seam: override the enabled flag and the output sink; call with no
 * arguments to restore the defaults. */
export function configureTelemetry(opts: { enabled?: boolean; sink?: Sink } = {}): void {
  forced = opts.enabled ?? null
  sink = opts.sink ?? stderrSink
}

export function logOperation(e: TelemetryEvent): void {
  if (!telemetryEnabled()) return
  const rounded = e.duration_ms === undefined ? {} : { duration_ms: Math.round(e.duration_ms) }
  try {
    sink('telemetry:' + JSON.stringify({ ts: new Date().toISOString(), ...e, ...rounded }))
  } catch { /* non-fatal */ }
}

/* Start a timer; the returned function logs the event with the elapsed time. */
export function timeOperation(
  base: Omit<TelemetryEvent, 'duration_ms'>,
): (details?: TelemetryEvent['details']) => void {
  const start = performance.now()
  return details =>
    logOperation({ ...base, details: { ...base.details, ...details }, duration_ms: performance.now() - start })
}
