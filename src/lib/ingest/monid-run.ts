import { isApifyConfigured } from './apify'

/**
 * Bounded Monid HTTP run (POST /v1/run, poll GET /v1/runs/{id}).
 *
 * ENG-1118 — second source after Apify for social-post reads. Fail-open: missing key, a start
 * error, a failed/blocked/timed-out run, or a deadline all return null. Callers never throw a
 * Monid miss into the chat turn.
 */

/**
 * Facebook, Instagram, TikTok and the X backup all need Apify or Monid. Threads and X syndication
 * do not. When both keys are unset the read must say so — a "private or blocked" sentence would
 * blame the platform for a server that was never configured.
 */
export function socialVendorsConfigured(): boolean {
  return isApifyConfigured() || Boolean(process.env.MONID_API_KEY?.trim())
}

export const SOCIAL_READ_UNCONFIGURED =
  'Social post reading is not configured (APIFY_TOKEN and MONID_API_KEY are unset).'

const MONID_API_BASE = (process.env.MONID_API_BASE_URL?.trim() || 'https://api.monid.ai').replace(/\/+$/, '')
const DEFAULT_WAIT_MS = 45_000
const POLL_MS = 3_000

/**
 * ENG-1368 — the HTTP API reads `input.queryParams` and `input.pathParams` (the CLI's own request,
 * 16 Oct). A bare `query` was taken as the BODY: staging's first TikHub read went out as
 * `{ body: { query: { share_url } } }` and TikHub answered 422. PURE.
 */
export function monidHttpInput(input: RunMonidJsonOptions['input']): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {}
  if (input.body && Object.keys(input.body).length > 0) out.body = input.body
  if (input.query && Object.keys(input.query).length > 0) out.queryParams = input.query
  if (input.path && Object.keys(input.path).length > 0) out.pathParams = input.path
  return out
}

export interface RunMonidJsonOptions {
  provider: string
  endpoint: string
  /**
   * `monid inspect`'s `body` / `queryParams` / `pathParams`, here as `body` / `query` / `path`. Sent
   * as the HTTP `input` object under Monid's own names ({@link monidHttpInput}).
   */
  input: { body?: Record<string, unknown>; query?: Record<string, unknown>; path?: Record<string, unknown> }
  waitMs?: number
  /** Log label only — never secrets. */
  label: string
}

function monidApiKey(): string | null {
  const key = process.env.MONID_API_KEY?.trim()
  return key || null
}

/** Flatten a completed run's output into row objects the platform parsers already know. */
export function monidRows(output: unknown): unknown[] {
  if (output == null) return []
  if (Array.isArray(output)) return output
  if (typeof output === 'object') {
    const o = output as Record<string, unknown>
    if (Array.isArray(o.items)) return o.items
    if (Array.isArray(o.data)) return o.data
    if (Array.isArray(o.results)) return o.results
  }
  return [output]
}

/**
 * Start a Monid run and wait (bounded) for COMPLETED output. Null on any failure.
 */
export async function runMonidJson(opts: RunMonidJsonOptions): Promise<unknown | null> {
  const key = monidApiKey()
  if (!key) return null
  const waitMs = opts.waitMs ?? DEFAULT_WAIT_MS
  try {
    const started = await fetch(`${MONID_API_BASE}/v1/run`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'X-Monid-Client': 'a47-newsroom',
      },
      body: JSON.stringify({
        provider: opts.provider,
        endpoint: opts.endpoint,
        input: monidHttpInput(opts.input),
      }),
      signal: AbortSignal.timeout(20_000),
    })
    const startedBody = await started.json().catch(() => null) as { id?: string; runId?: string } | null
    const runId = startedBody?.id || startedBody?.runId
    if (!started.ok || !runId) {
      console.warn(`[monid-run] ${opts.label} start failed`, started.status)
      return null
    }
    const deadline = Date.now() + waitMs
    while (Date.now() < deadline) {
      const res = await fetch(`${MONID_API_BASE}/v1/runs/${encodeURIComponent(runId)}`, {
        headers: { Authorization: `Bearer ${key}`, 'X-Monid-Client': 'a47-newsroom' },
        signal: AbortSignal.timeout(15_000),
      })
      const body = await res.json().catch(() => null) as {
        status?: string
        output?: unknown
        result?: unknown
        providerResponse?: { httpStatus?: number }
      } | null
      const status = (body?.status || '').toUpperCase()
      if (status === 'FAILED' || status === 'BLOCKED' || status === 'STOPPED' || status === 'TIME_OUT' || status === 'TIMED_OUT') {
        console.warn(`[monid-run] ${opts.label} run`, status)
        return null
      }
      if (status === 'COMPLETED') {
        // A provider refusal still COMPLETES the run (MrScraper's 403 "token limit", TikHub's 422), unbilled.
        const providerStatus = body?.providerResponse?.httpStatus
        if (typeof providerStatus === 'number' && providerStatus >= 400) {
          console.warn(`[monid-run] ${opts.label} provider answered`, providerStatus)
          return null
        }
        return body?.output ?? body?.result ?? null
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS))
    }
    console.warn(`[monid-run] ${opts.label} run timed out`)
    return null
  } catch (err) {
    console.warn(`[monid-run] ${opts.label} fetch failed`, err instanceof Error ? err.message : String(err))
    return null
  }
}
