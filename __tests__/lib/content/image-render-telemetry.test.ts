/**
 * #347 — the render-failure classifier + the slide-render-failure alert reporter.
 *
 * The classifier is the load-bearing decision: retry ONLY transient blips, never a moderation refusal
 * (deterministic, retrying burns money) or a permanent fault. The reporter writes a deduplicated
 * `slide_render_failure` alert so a dropped slide is never silent.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  classifyImageRenderError,
  reportSlideRenderFailure,
  SLIDE_RENDER_FAILURE_KIND,
} from '@/lib/content/image-render-telemetry'

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('classifyImageRenderError', () => {
  it('classifies BytePlus moderation refusals as moderation (never retried)', () => {
    expect(classifyImageRenderError('Seedream API error 400: OutputImageSensitiveContentDetected')).toBe('moderation')
    expect(classifyImageRenderError('Seedream API error 400: IPInfringementSuspect')).toBe('moderation')
  })

  it('classifies CDN/network/storage blips + exhausted 429/5xx as transient (retried)', () => {
    expect(classifyImageRenderError('image download failed: 503')).toBe('transient')
    expect(classifyImageRenderError('Seedream API: max retries exceeded')).toBe('transient')
    expect(classifyImageRenderError('Seedream API error 502: bad gateway')).toBe('transient')
    expect(classifyImageRenderError('Seedream API error 429: rate limited')).toBe('transient')
    expect(classifyImageRenderError('upload failed: storage timeout')).toBe('transient')
    expect(classifyImageRenderError('fetch failed')).toBe('transient')
    expect(classifyImageRenderError('Seedream render exceeded the route deadline')).toBe('transient')
  })

  it('classifies bad-parameter 400s, SSRF blocks, and empty responses as permanent (not retried)', () => {
    expect(classifyImageRenderError('Seedream API error 400: size invalid')).toBe('permanent')
    expect(classifyImageRenderError('SSRF blocked: unexpected host in response URL')).toBe('permanent')
    expect(classifyImageRenderError('No URL in Seedream response')).toBe('permanent')
  })
})

/** Minimal ops_alerts capture: no existing row → the reporter inserts. */
function fakeClient() {
  const inserts: Array<Record<string, unknown>> = []
  const c = {
    from() {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.update = () => b
      b.insert = (vals: Record<string, unknown>) => {
        inserts.push(vals)
        return { then: (r: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(r) }
      }
      b.eq = () => b
      b.maybeSingle = () => Promise.resolve({ data: null, error: null })
      return b
    },
  } as unknown as SupabaseClient
  return { client: c, inserts }
}

describe('reportSlideRenderFailure', () => {
  it('writes a deduped slide_render_failure alert with the class + attempts in context', async () => {
    const { client, inserts } = fakeClient()
    await reportSlideRenderFailure(client, {
      dedupeKey: 'run-1:2',
      label: 'run run-1 slide 3',
      attempts: 3,
      errorClass: 'transient',
      message: 'image download failed: 503',
      context: { runId: 'run-1', slideIndex: 2 },
    })
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({ kind: SLIDE_RENDER_FAILURE_KIND, dedupe_key: 'run-1:2' })
    const ctx = inserts[0].context as Record<string, unknown>
    expect(ctx).toMatchObject({ errorClass: 'transient', attempts: 3, runId: 'run-1', slideIndex: 2 })
  })

  it('never throws — a missing table is swallowed', async () => {
    const broken = {
      from() {
        const b: Record<string, unknown> = {}
        b.select = () => b
        b.eq = () => b
        b.maybeSingle = () => Promise.resolve({ data: null, error: { message: 'relation "ops_alerts" does not exist' } })
        return b
      },
    } as unknown as SupabaseClient
    await expect(
      reportSlideRenderFailure(broken, { dedupeKey: 'x', label: 'x', attempts: 1, errorClass: 'permanent', message: 'boom' }),
    ).resolves.toBeUndefined()
  })
})
