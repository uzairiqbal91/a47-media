/**
 * ENG-568 — the metered half of the video-source adapter.
 *
 * The money is the reason this is its own module, so the money is what these tests are about: one
 * charge per VIDEO (not per research call), a refund on any definite failure, a per-call ceiling, and
 * a dedupe id that is stable across a replay but different between two videos in the same call.
 * That last property is the one a single shared key would break — every video after the first would
 * ride free on the credit guard.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})

const watchMock = vi.fn()
vi.mock('@/lib/agent/watch-video-run', () => ({ watchVideoTarget: (...a: unknown[]) => watchMock(...a) }))

import {
  createOperatorVideoReader,
  MAX_VIDEO_SOURCES_PER_RESEARCH,
} from '@/lib/agent/operator-video-source'
import { WatchVideoError, WATCH_VIDEO_CREDIT_COST } from '@/lib/agent/watch-video'
import type { SupabaseClient } from '@supabase/supabase-js'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'user-1'
const KEY = 'a47-effect-abc123'
const TIKTOK = 'https://www.tiktok.com/@tiktok/video/7680721699171601694'
const TIKTOK_2 = 'https://www.tiktok.com/@nasa/video/7680721699171601695'
const REEL = 'https://www.instagram.com/reel/DVBOpRPgc9Q/'
const YT = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'

const WATCHED = {
  analysis: { transcript: 'The fee drops in October.', breakdown: '## BREAKDOWN\n**Hook:** x', raw: 'r', model: 'google/gemini-3.8-flash' },
  sourceUrl: TIKTOK,
  platform: 'tiktok' as const,
  author: '@tiktok',
  caption: 'Everything changing',
  durationSeconds: 56,
}

let calls: Array<{ fn: string; args: Record<string, unknown> }>
let client: SupabaseClient

function makeClient(opts: { deductError?: string } = {}) {
  return {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args })
      if (fn === 'deduct_credits' && opts.deductError) {
        return { data: null, error: { message: opts.deductError } }
      }
      return { data: null, error: null }
    },
  } as unknown as SupabaseClient
}

function makeReader(overrides: Partial<Parameters<typeof createOperatorVideoReader>[0]> = {}) {
  return createOperatorVideoReader({
    serviceClient: client,
    workspaceId: WS,
    actorUserId: USER,
    idempotencyKey: KEY,
    ...overrides,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  calls = []
  client = makeClient()
  watchMock.mockResolvedValue(WATCHED)
})

describe('handles — free, and only what the watch path reads', () => {
  it('claims YouTube, TikTok and Instagram video links', () => {
    const r = makeReader()
    expect(r.handles(YT)).toBe(true)
    expect(r.handles(TIKTOK)).toBe(true)
    expect(r.handles(REEL)).toBe(true)
  })

  it('does not claim a news page, a profile, or a host with no adapter', () => {
    const r = makeReader()
    expect(r.handles('https://www.reuters.com/world/story')).toBe(false)
    expect(r.handles('https://www.tiktok.com/@tiktok')).toBe(false)
    expect(r.handles('https://vimeo.com/12345')).toBe(false)
  })

  it('costs nothing — no charge, no watch', () => {
    makeReader().handles(TIKTOK)
    expect(calls).toHaveLength(0)
    expect(watchMock).not.toHaveBeenCalled()
  })
})

describe('read — charge, watch, and what comes back', () => {
  it('meters BEFORE the vendor call and returns the transcript with its platform facts', async () => {
    const out = await makeReader().read(TIKTOK)
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.video.transcript).toBe('The fee drops in October.')
    expect(out.video.platform).toBe('tiktok')
    expect(out.video.author).toBe('@tiktok')
    expect(out.video.caption).toBe('Everything changing')
    expect(out.video.canonicalUrl).toBe(TIKTOK)

    expect(calls.map((c) => c.fn)).toEqual(['deduct_credits'])
    expect(calls[0].args.p_amount).toBe(WATCH_VIDEO_CREDIT_COST)
    expect(calls[0].args.p_publisher_id).toBe(USER)
    expect(calls[0].args.p_dedupe_id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('charges ONCE PER VIDEO, with a different dedupe id for each', async () => {
    const r = makeReader()
    await r.read(TIKTOK)
    watchMock.mockResolvedValueOnce({ ...WATCHED, sourceUrl: TIKTOK_2 })
    await r.read(TIKTOK_2)

    const deducts = calls.filter((c) => c.fn === 'deduct_credits')
    expect(deducts).toHaveLength(2)
    // The property a single shared key would break: two videos, two charges.
    expect(deducts[0].args.p_dedupe_id).not.toBe(deducts[1].args.p_dedupe_id)
  })

  it('is REPLAY-STABLE: the same key and url recompute the same dedupe id', async () => {
    await makeReader().read(TIKTOK)
    const first = calls[0].args.p_dedupe_id
    calls = []
    // A replayed effect builds a new reader from the same effect key.
    await makeReader().read(TIKTOK)
    expect(calls[0].args.p_dedupe_id).toBe(first)
  })

  it('a DIFFERENT research call charges separately for the same video', async () => {
    await makeReader().read(TIKTOK)
    const first = calls[0].args.p_dedupe_id
    calls = []
    await makeReader({ idempotencyKey: 'a47-effect-other' }).read(TIKTOK)
    expect(calls[0].args.p_dedupe_id).not.toBe(first)
  })

  it('a failed charge refuses WITHOUT watching, and nothing is refunded', async () => {
    client = makeClient({ deductError: 'Insufficient credits' })
    const out = await makeReader().read(TIKTOK)
    expect(out.ok).toBe(false)
    expect(watchMock).not.toHaveBeenCalled()
    expect(calls.map((c) => c.fn)).toEqual(['deduct_credits'])
  })
})

describe('refunds — a watch that did not happen is given back', () => {
  it.each([
    ['unavailable', 'unsupported_target'],
    ['unsupported_post', 'unsupported_target'],
    ['too_long', 'unsupported_target'],
    ['too_large', 'unsupported_target'],
    ['vendor_error', 'fetch_failed'],
  ])('a %s failure refunds and reports %s', async (code, reason) => {
    watchMock.mockRejectedValueOnce(new WatchVideoError(code as never, 'nope'))
    const out = await makeReader().read(TIKTOK)
    expect(out.ok).toBe(false)
    if (!out.ok) expect(out.reason).toBe(reason)
    expect(calls.map((c) => c.fn)).toEqual(['deduct_credits', 'refund_credits'])
    expect(calls[1].args.p_amount).toBe(WATCH_VIDEO_CREDIT_COST)
  })

  it('an unexpected throw refunds too', async () => {
    watchMock.mockRejectedValueOnce(new Error('boom'))
    const out = await makeReader().read(TIKTOK)
    expect(out.ok).toBe(false)
    expect(calls.map((c) => c.fn)).toEqual(['deduct_credits', 'refund_credits'])
  })
})

describe('the per-call ceiling — a pasted list is not a budget', () => {
  it(`stops after ${MAX_VIDEO_SOURCES_PER_RESEARCH} videos, before charging the next`, async () => {
    const r = makeReader()
    for (let i = 0; i < MAX_VIDEO_SOURCES_PER_RESEARCH; i += 1) {
      expect((await r.read(`${TIKTOK}${i}`)).ok).toBe(true)
    }
    const deductsBefore = calls.filter((c) => c.fn === 'deduct_credits').length
    const refused = await r.read(TIKTOK_2)
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.reason).toBe('fan_out_exceeded')
    expect(calls.filter((c) => c.fn === 'deduct_credits')).toHaveLength(deductsBefore)
    expect(watchMock).toHaveBeenCalledTimes(MAX_VIDEO_SOURCES_PER_RESEARCH)
  })

  it('the ceiling is per reader, so a new research call starts fresh', async () => {
    const first = makeReader({ maxVideos: 1 })
    await first.read(TIKTOK)
    expect((await first.read(TIKTOK_2)).ok).toBe(false)
    expect((await makeReader({ maxVideos: 1 }).read(TIKTOK_2)).ok).toBe(true)
  })

  it('a refused CLASSIFY does not consume the budget or charge', async () => {
    const r = makeReader()
    const out = await r.read('https://www.tiktok.com/@tiktok')
    expect(out.ok).toBe(false)
    expect(calls).toHaveLength(0)
  })
})
