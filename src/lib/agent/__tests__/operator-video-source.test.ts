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
import { TEST_BILLING_ACCOUNT_ID } from '@/lib/usage/__tests__/payer-test-double'

// ENG-1144 — charges go to the workspace's billing account, never the acting human.
vi.mock('@/lib/usage/workspace-payer', async (importOriginal) =>
  (await import('@/lib/usage/__tests__/payer-test-double')).clientPaysDouble(await importOriginal()))

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})

const watchMock = vi.fn()
// ENG-1953 — the free YouTube length read that prices the watch, and its unknown-length alert.
const priceMock = vi.fn()
const unknownAlertMock = vi.fn(async () => {})
vi.mock('@/lib/agent/watch-video-run', () => ({
  watchVideoTarget: (...a: unknown[]) => watchMock(...a),
  priceYouTubeWatch: (...a: unknown[]) => priceMock(...a),
  alertUnknownWatchLength: (...a: unknown[]) => unknownAlertMock(...(a as [])),
}))
// ENG-777 — the post path: one Apify resolve decides the kind, then the shared slide read.
const resolveMock = vi.fn()
vi.mock('@/lib/ingest/social-post-media', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/social-post-media')>()
  return { ...actual, resolveSocialPostMedia: (...a: unknown[]) => resolveMock(...a) }
})
const downloadMock = vi.fn()
const readSlidesMock = vi.fn()
// ENG-1041 — a refund that fails must reach staff as an alert, not just a log line.
const reportOpsAlertMock = vi.fn()
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: (...a: unknown[]) => reportOpsAlertMock(...a) }))
vi.mock('@/lib/agent/carousel-slide-read', () => ({
  downloadSlideParts: (...a: unknown[]) => downloadMock(...a),
  readCarouselSlides: (...a: unknown[]) => readSlidesMock(...a),
}))

import {
  createOperatorVideoReader,
  MAX_VIDEO_SOURCES_PER_RESEARCH,
  atMostAtOnce,
  CLIPS_HELD_AT_ONCE,
} from '@/lib/agent/operator-video-source'
import { WatchVideoError, WATCH_VIDEO_CREDIT_COST } from '@/lib/agent/watch-video'
import { READ_SOCIAL_POST_CENTS } from '@/lib/usage/prices'
import { WATCH_VIDEO_NOT_WATCHED_CREDIT_COST } from '@/lib/agent/tool-costs'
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

function makeClient(opts: { deductError?: string; refundError?: string } = {}) {
  return {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args })
      if (fn === 'deduct_credits' && opts.deductError) {
        return { data: null, error: { message: opts.deductError } }
      }
      if (fn === 'refund_credits' && opts.refundError) {
        return { data: null, error: { message: opts.refundError } }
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
  priceMock.mockResolvedValue({ cents: WATCH_VIDEO_CREDIT_COST, durationSeconds: 300, info: { durationSeconds: 300, title: 'Five minutes' }, tooLong: false })
  resolveMock.mockResolvedValue(null)
  downloadMock.mockResolvedValue({ parts: [{ base64: 'QUJD', mimeType: 'image/jpeg', label: 'Slide 1 of 1:' }], videoSlides: [], unreadSlides: [] })
  readSlidesMock.mockResolvedValue({ slides: [{ index: 1, on_screen_text: 'Trishika, Mumbai: $18 a month on ChatGPT', description: 'a portrait' }] })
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

  // ENG-1221 — an X video post is read by the X adapter as post TEXT, never watched as a research
  // source, so its typed words cannot sit unlabelled beside a transcript. Claiming X here would send
  // every pasted X post to the paid watch path; if that is ever wanted, label as ENG-1216 does.
  it('does not claim an X video post', () => {
    const r = makeReader()
    expect(r.handles('https://x.com/a16z/status/2108287764303372392')).toBe(false)
    expect(r.handles('https://x.com/a16z/status/2108287764303372392/video/1')).toBe(false)
    expect(r.handles('https://twitter.com/a16z/status/2108287764303372392')).toBe(false)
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
    // ENG-1144 — billed to the workspace's billing account, never the acting human.
    expect(calls[0].args.p_publisher_id).toBe(TEST_BILLING_ACCOUNT_ID)
    expect(calls[0].args.p_publisher_id).not.toBe(USER)
    expect(calls[0].args.p_dedupe_id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('ENG-1926: a 15-minute cut is cited as the opening, and a missing sound is not cited as speech', async () => {
    watchMock.mockResolvedValueOnce({
      ...WATCHED,
      analysis: {
        ...WATCHED.analysis,
        transcript: 'The fee drops in October.',
        onScreenText: 'October',
        partial: true,
        partialReason: 'duration_cap',
      },
    })
    const cut = await makeReader().read(TIKTOK)
    expect(cut.ok).toBe(true)
    if (!cut.ok) return
    expect(cut.video.transcript).toMatch(/^Only the first 15 minutes were watched\. The fee drops/)
    expect(cut.video.onScreenText).toMatch(/^Only the first 15 minutes were watched\. October/)

    watchMock.mockResolvedValueOnce({
      ...WATCHED,
      analysis: { ...WATCHED.analysis, transcript: 'I think they said the fee drops.', soundMissing: true },
    })
    const silent = await makeReader().read(TIKTOK_2)
    expect(silent.ok).toBe(true)
    if (!silent.ok) return
    expect(silent.video.transcript).toBe('')
    expect(silent.video.caption).toBe('Everything changing')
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

describe('ENG-1925 — a caption-only result is priced as caption-only', () => {
  const NOT_WATCHED = {
    ...WATCHED,
    analysis: { ...WATCHED.analysis, partial: true, partialReason: 'not_watched' as const },
  }

  it('refunds the difference on the same dedupe key, once', async () => {
    watchMock.mockResolvedValueOnce(NOT_WATCHED)
    const out = await makeReader().read(TIKTOK)
    expect(out.ok).toBe(true)
    expect(calls.map((c) => c.fn)).toEqual(['deduct_credits', 'refund_credits'])
    expect(calls[0].args.p_amount).toBe(WATCH_VIDEO_CREDIT_COST)
    expect(calls[1].args.p_amount).toBe(WATCH_VIDEO_CREDIT_COST - WATCH_VIDEO_NOT_WATCHED_CREDIT_COST)
    // Same charge ref as the deduction, so the refund returns to the bucket it came from and the
    // usage ledger caps it at what was charged.
    expect(calls[1].args.p_usage_ref).toBe(`dd:${calls[0].args.p_dedupe_id}`)
  })

  it('a watched video is still charged in full, with no refund', async () => {
    const out = await makeReader().read(TIKTOK)
    expect(out.ok).toBe(true)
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

  it('ENG-1041 — a refund that fails raises a staff alert keyed on the charge', async () => {
    client = makeClient({ refundError: 'fk violation' })
    watchMock.mockRejectedValueOnce(new WatchVideoError('vendor_error', 'nope'))
    const out = await makeReader().read(TIKTOK)
    expect(out.ok).toBe(false)
    expect(reportOpsAlertMock).toHaveBeenCalledTimes(1)
    const [, report] = reportOpsAlertMock.mock.calls[0] as [unknown, { kind: string; dedupeKey: string; context: Record<string, unknown> }]
    expect(report.kind).toBe('refund_failure')
    expect(report.dedupeKey).toBe(calls[0].args.p_dedupe_id)
    expect(report.context).toMatchObject({ amount: WATCH_VIDEO_CREDIT_COST, error: 'fk violation' })
  })

  it('ENG-1041 — a refund that succeeds raises no alert', async () => {
    watchMock.mockRejectedValueOnce(new WatchVideoError('vendor_error', 'nope'))
    await makeReader().read(TIKTOK)
    expect(reportOpsAlertMock).not.toHaveBeenCalled()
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

// ─────────────────────────────────────────────────────────────────────────────
// ENG-777 — an Instagram photo or carousel post is read as a SOURCE, not sent to the reel fetcher.
// ─────────────────────────────────────────────────────────────────────────────
describe('ENG-777 — a pasted Instagram photo/carousel becomes a source', () => {
  const POST = 'https://www.instagram.com/p/DdUKA-hICr1/'
  const CAROUSEL = {
    imageUrl: 'https://scontent.cdninstagram.com/v/cover.jpg',
    caption: 'How three AI workers spend on chatbots',
    authorHandle: '@restofworld',
    postedAt: '2026-09-18T10:00:00.000Z',
    kind: 'carousel' as const,
    slides: [
      { index: 1, kind: 'image' as const, url: 'https://scontent.cdninstagram.com/v/cover.jpg' },
      { index: 2, kind: 'image' as const, url: 'https://scontent.cdninstagram.com/v/slide2.jpg' },
    ],
  }

  it('resolves the post FIRST (attributed to the workspace), charges ONE credit, and returns caption + every slide\'s words as a silent-video shape', async () => {
    resolveMock.mockResolvedValueOnce(CAROUSEL)
    readSlidesMock.mockResolvedValueOnce({ slides: [
      { index: 1, on_screen_text: 'Trishika, Mumbai: $18 a month on ChatGPT', description: 'portrait' },
      { index: 2, on_screen_text: 'Phillip, Taoyuan: $20 on Claude', description: 'portrait' },
    ] })
    const out = await makeReader().read(POST)
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.video.transcript).toBe('') // silent by construction → `video_captions`
    expect(out.video.onScreenText).toBe('[Slide 1] Trishika, Mumbai: $18 a month on ChatGPT\n[Slide 2] Phillip, Taoyuan: $20 on Claude')
    expect(out.video.caption).toBe('How three AI workers spend on chatbots')
    expect(out.video.author).toBe('@restofworld')
    expect(out.video.postedAt).toBe('2026-09-18T10:00:00.000Z')
    expect(out.video.platform).toBe('instagram')
    expect(out.video.canonicalUrl).toBe(POST)
    // The resolve carried the workspace cost sink, so the Apify spend is attributed.
    expect(resolveMock).toHaveBeenCalledWith(POST, expect.objectContaining({ workspaceId: WS, actorUserId: USER }))
    // ONE credit, the image-read price, never the video price; the reel fetcher never ran.
    expect(calls.map((c) => c.fn)).toEqual(['deduct_credits'])
    expect(calls[0].args.p_amount).toBe(READ_SOCIAL_POST_CENTS)
    expect(watchMock).not.toHaveBeenCalled()
  })

  it('the post charge has its own dedupe id, stable across a replay and distinct from the video charge', async () => {
    resolveMock.mockResolvedValue(CAROUSEL)
    await makeReader().read(POST)
    await makeReader().read(POST)
    const ids = calls.filter((c) => c.fn === 'deduct_credits').map((c) => c.args.p_dedupe_id)
    expect(ids[0]).toBe(ids[1])
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/)
    resolveMock.mockResolvedValueOnce({ ...CAROUSEL, kind: 'video' as const })
    await makeReader().read(POST) // a `/p/` VIDEO takes the watch path under a different id
    const videoId = calls[calls.length - 1].args.p_dedupe_id
    expect(videoId).not.toBe(ids[0])
  })

  it('a `/p/` link that resolves to a VIDEO falls through to the watch path exactly as before', async () => {
    resolveMock.mockResolvedValueOnce({ ...CAROUSEL, kind: 'video' as const })
    const out = await makeReader().read(POST)
    expect(out.ok).toBe(true)
    expect(watchMock).toHaveBeenCalledTimes(1)
    expect(calls[0].args.p_amount).toBe(WATCH_VIDEO_CREDIT_COST)
    expect(readSlidesMock).not.toHaveBeenCalled()
  })

  it('an unresolvable `/p/` link (Apify gave nothing) falls through to the watch path — the old behaviour', async () => {
    resolveMock.mockResolvedValueOnce(null)
    await makeReader().read(POST)
    expect(watchMock).toHaveBeenCalledTimes(1)
  })

  it('a reel is NEVER resolved first — it stays watch-first with no extra Apify call', async () => {
    await makeReader().read(REEL)
    expect(resolveMock).not.toHaveBeenCalled()
    expect(watchMock).toHaveBeenCalledTimes(1)
  })

  it('a failed slide read after the charge refunds the ONE credit', async () => {
    resolveMock.mockResolvedValueOnce(CAROUSEL)
    readSlidesMock.mockRejectedValueOnce(new Error('OpenRouter Vision API error: 502'))
    const out = await makeReader().read(POST)
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.reason).toBe('fetch_failed')
    expect(calls.map((c) => c.fn)).toEqual(['deduct_credits', 'refund_credits'])
    expect(calls[1].args.p_amount).toBe(READ_SOCIAL_POST_CENTS)
  })

  it('no downloadable slide at all is refused and refunded, never read as an empty source', async () => {
    resolveMock.mockResolvedValueOnce(CAROUSEL)
    downloadMock.mockResolvedValueOnce({ parts: [], videoSlides: [], unreadSlides: [1, 2] })
    const out = await makeReader().read(POST)
    expect(out.ok).toBe(false)
    expect(calls.map((c) => c.fn)).toEqual(['deduct_credits', 'refund_credits'])
    expect(readSlidesMock).not.toHaveBeenCalled()
  })

  it('posts share the per-call cap with videos, so research\'s credit quote stays an upper bound', async () => {
    resolveMock.mockResolvedValue(CAROUSEL)
    const r = makeReader({ maxVideos: 2 })
    expect((await r.read(POST)).ok).toBe(true)
    expect((await r.read('https://www.instagram.com/p/DdEy97xj9P-/')).ok).toBe(true)
    const third = await r.read(TIKTOK)
    expect(third.ok).toBe(false)
    if (!third.ok) expect(third.reason).toBe('fan_out_exceeded')
  })

  it('a post read does not spend the per-turn WATCH budget', async () => {
    resolveMock.mockResolvedValueOnce(CAROUSEL)
    const turnUrls = { watchVideoCalls: 0 }
    await makeReader({ turnUrls }).read(POST)
    expect(turnUrls.watchVideoCalls).toBe(0)
  })
})

describe('ENG-779 — a safety-blocked watch keeps its name through the source path', () => {
  it('maps safety_blocked to its own refusal reason and refunds', async () => {
    watchMock.mockRejectedValueOnce(new WatchVideoError('safety_blocked', 'blocked twice'))
    const out = await makeReader().read(TIKTOK)
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.reason).toBe('safety_blocked')
    expect(calls.map((c) => c.fn)).toEqual(['deduct_credits', 'refund_credits'])
  })
})

describe('ENG-1820 — a YouTube read carries exact caption quotes, side by side with the watch', () => {
  const QUOTE = { startSeconds: 2722, quote: 'The founders cannot treat the company like his ATM machine.', speaker: 'Gary Ting' }

  it('YouTube: the bank is built in parallel and rides on the read; nothing extra is charged', async () => {
    watchMock.mockResolvedValueOnce({ ...WATCHED, sourceUrl: YT, platform: 'youtube' })
    const buildQuoteBank = vi.fn(async () => ({ bank: [QUOTE] }))
    const r = createOperatorVideoReader({ serviceClient: client, workspaceId: WS, actorUserId: USER, idempotencyKey: KEY, buildQuoteBank })
    const got = await r.read(YT)
    expect(got.ok && got.video.quotes).toEqual([QUOTE])
    expect(buildQuoteBank).toHaveBeenCalledWith(YT, expect.objectContaining({ workspaceId: WS, actorUserId: USER }))
    expect(calls.filter((c) => c.fn === 'deduct_credits')).toHaveLength(1)
  })

  it('an empty bank adds no field; a TikTok never builds one', async () => {
    watchMock.mockResolvedValueOnce({ ...WATCHED, sourceUrl: YT, platform: 'youtube' })
    const empty = vi.fn(async () => ({ bank: [], reason: 'no captions' }))
    const yt = await createOperatorVideoReader({ serviceClient: client, workspaceId: WS, actorUserId: USER, idempotencyKey: KEY, buildQuoteBank: empty }).read(YT)
    expect(yt.ok && 'quotes' in yt.video).toBe(false)

    watchMock.mockResolvedValueOnce(WATCHED)
    const never = vi.fn(async () => ({ bank: [QUOTE] }))
    await createOperatorVideoReader({ serviceClient: client, workspaceId: WS, actorUserId: USER, idempotencyKey: `${KEY}-2`, buildQuoteBank: never }).read(TIKTOK)
    expect(never).not.toHaveBeenCalled()
  })

  it('a bank that throws never fails the read', async () => {
    watchMock.mockResolvedValueOnce({ ...WATCHED, sourceUrl: YT, platform: 'youtube' })
    const boom = vi.fn(async () => { throw new Error('apify down') })
    const got = await createOperatorVideoReader({ serviceClient: client, workspaceId: WS, actorUserId: USER, idempotencyKey: KEY, buildQuoteBank: boom }).read(YT)
    expect(got.ok).toBe(true)
  })
})

describe('ENG-1820 — a dubbed video\'s other-language caption track is never quoted', () => {
  it('Chinese caption quotes on an English-spoken keynote are dropped; English ones are kept', async () => {
    watchMock.mockResolvedValueOnce({ ...WATCHED, analysis: { ...WATCHED.analysis, transcript: '[00:00] Big day everyone. Biggest day of the year.' }, sourceUrl: YT, platform: 'youtube' })
    const zh = { startSeconds: 3927, quote: '更重要的是，它必须能懂你，并以你的个人情境为基础。', speaker: 'Tim Cook' }
    const en = { startSeconds: 88, quote: 'Good morning. Welcome to Apple Park, it is great to have you here.', speaker: 'Tim Cook' }
    const got = await createOperatorVideoReader({ serviceClient: client, workspaceId: WS, actorUserId: USER, idempotencyKey: KEY, buildQuoteBank: vi.fn(async () => ({ bank: [zh, en] })) }).read(YT)
    expect(got.ok && got.video.quotes).toEqual([en])
  })
})

describe('ENG-1929 — at most two clips in memory at a time', () => {
  /** A task that waits until the test lets it finish, so overlap is decided by the gate, not by timing. */
  function heldTask(gate: ReturnType<typeof atMostAtOnce>, name: string, log: string[], fail = false) {
    let finish!: () => void
    const released = new Promise<void>((r) => { finish = r })
    const done = gate(async () => {
      log.push(`start ${name}`)
      await released
      log.push(`end ${name}`)
      if (fail) throw new Error(name)
      return name
    })
    return { done, finish }
  }
  const tick = () => new Promise((r) => setTimeout(r, 0))

  it('research holds two clips at once', () => {
    expect(CLIPS_HELD_AT_ONCE).toBe(2)
  })

  it('two sends overlap and the third waits until one of them ends', async () => {
    const gate = atMostAtOnce(2)
    const log: string[] = []
    const a = heldTask(gate, 'a', log)
    const b = heldTask(gate, 'b', log)
    const c = heldTask(gate, 'c', log)
    await tick()
    expect(log).toEqual(['start a', 'start b'])
    b.finish()
    await b.done
    await tick()
    expect(log).toEqual(['start a', 'start b', 'end b', 'start c'])
    a.finish()
    c.finish()
    await expect(Promise.all([a.done, c.done])).resolves.toEqual(['a', 'c'])
  })

  it('a failed send frees its slot for the next one', async () => {
    const gate = atMostAtOnce(2)
    const log: string[] = []
    const a = heldTask(gate, 'a', log)
    const b = heldTask(gate, 'b', log, true)
    const c = heldTask(gate, 'c', log)
    const d = heldTask(gate, 'd', log)
    await tick()
    b.finish()
    await expect(b.done).rejects.toThrow('b')
    await tick()
    expect(log).toEqual(['start a', 'start b', 'end b', 'start c'])
    a.finish()
    await a.done
    await tick()
    expect(log.at(-1)).toBe('start d')
    c.finish()
    d.finish()
    await Promise.all([c.done, d.done])
  })

  it('every watch in one research call shares the same gate; a new research call gets its own', async () => {
    const reader = makeReader()
    await reader.read(TIKTOK)
    await reader.read(TIKTOK_2)
    await makeReader().read(TIKTOK)
    const gates = watchMock.mock.calls.map((c) => (c[1] as { holdingBytes?: unknown }).holdingBytes)
    expect(typeof gates[0]).toBe('function')
    expect(gates[1]).toBe(gates[0])
    expect(gates[2]).not.toBe(gates[0])
  })
})

describe('ENG-1929 — research\'s deadline cancels its watches', () => {
  it('each watch gets a signal that fires at the research deadline, and the cancelled read is refunded', async () => {
    let seen: AbortSignal | undefined
    watchMock.mockImplementationOnce(async (_target: unknown, opts: { signal?: AbortSignal }) => {
      seen = opts.signal
      // What the real watch does: ffmpeg is killed and the watch rethrows the signal's reason.
      await new Promise((_, reject) => opts.signal!.addEventListener('abort', () => reject(opts.signal!.reason), { once: true }))
    })
    const started = Date.now()
    const got = await makeReader({ deadlineAt: started + 50 }).read(TIKTOK)
    expect(seen).toBeInstanceOf(AbortSignal)
    expect(seen!.aborted).toBe(true)
    expect(Date.now() - started).toBeLessThan(2_000)
    expect(got).toEqual({ ok: false, reason: 'fetch_failed' })
    // The usual failed-watch refund, exactly as any other failed watch.
    expect(calls.map((c) => c.fn)).toEqual(['deduct_credits', 'refund_credits'])
    expect(calls[1].args.p_amount).toBe(WATCH_VIDEO_CREDIT_COST)
  })

  it('with no deadline, no signal is passed (callers outside research are unchanged)', async () => {
    await makeReader().read(TIKTOK)
    expect((watchMock.mock.calls[0][1] as { signal?: unknown }).signal).toBeUndefined()
  })
})

describe('ENG-1953 — a pasted YouTube video is priced by its length in research too', () => {
  const YOUTUBE = 'https://www.youtube.com/watch?v=ji5_MqicxSo'

  it('a 76-minute video is charged $2.32, with no separate yes, and the length read is handed to the watch', async () => {
    const info = { durationSeconds: 76 * 60, title: 'The Last Lecture' }
    priceMock.mockResolvedValueOnce({ cents: 232, durationSeconds: 76 * 60, info, tooLong: false })
    watchMock.mockResolvedValueOnce({ ...WATCHED, platform: 'youtube', sourceUrl: YOUTUBE })
    const out = await makeReader().read(YOUTUBE)
    expect(out.ok).toBe(true)
    expect(calls.map((c) => c.fn)).toEqual(['deduct_credits'])
    expect(calls[0].args.p_amount).toBe(232)
    expect(String(calls[0].args.p_description)).toMatch(/76 min YouTube video/)
    expect((watchMock.mock.calls[0][1] as { youTubeInfo: unknown }).youTubeInfo).toBe(info)
    expect(unknownAlertMock).not.toHaveBeenCalled()
  })

  it('an unknown length is charged the base price and raises the staff alert', async () => {
    priceMock.mockResolvedValueOnce({ cents: WATCH_VIDEO_CREDIT_COST, durationSeconds: null, info: null, tooLong: false })
    watchMock.mockResolvedValueOnce({ ...WATCHED, platform: 'youtube', sourceUrl: YOUTUBE })
    const out = await makeReader().read(YOUTUBE)
    expect(out.ok).toBe(true)
    expect(calls[0].args.p_amount).toBe(WATCH_VIDEO_CREDIT_COST)
    expect(unknownAlertMock).toHaveBeenCalledTimes(1)
  })

  it('a video over the 2½-hour limit is refused with its own reason (not "not publicly readable"), before any charge', async () => {
    priceMock.mockResolvedValueOnce({ cents: 1000, durationSeconds: 4 * 3600, info: null, tooLong: true })
    const out = await makeReader().read(YOUTUBE)
    expect(out).toEqual({ ok: false, reason: 'video_too_long' })
    expect(calls).toEqual([])
    expect(watchMock).not.toHaveBeenCalled()
  })

  it('a TikTok clip is not priced by length: it keeps the flat price and never reads YouTube', async () => {
    await makeReader().read(TIKTOK)
    expect(priceMock).not.toHaveBeenCalled()
    expect(calls[0].args.p_amount).toBe(WATCH_VIDEO_CREDIT_COST)
  })
})
