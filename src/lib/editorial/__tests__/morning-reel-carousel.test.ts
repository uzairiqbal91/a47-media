// @vitest-environment node
/**
 * ENG-1373 (Andre, 18 Oct) — when the morning hunt chooses a clip for a reel, the card also offers
 * "Make it a video carousel": 6–8 moments of that same clip, 55¢ per video page, through the
 * one-video maker's own charge. Nothing is made until a person accepts; an approved video carousel
 * takes the reel's slot (the slot side is pinned in publish-dispatch.test.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { FakeSupabase, fakeClient } from './fake-supabase'
import { REEL_CAROUSEL_MIN_SECONDS, reelCarouselOffers, reelCarouselRequestId, reelCarouselSource, reelCarouselSlides, releaseReelSlotForVideoCarousel, startReelVideoCarousel } from '../morning-reel-carousel'
import { HELD_REASONS } from '../types'
import { reelCarouselStage } from '../today-view'
import { reelCarouselLine } from '@/components/workspace/today/today-copy'

const WS = 'ws-1'
const ITEM = 'item-1'
const OFFER = { candidate_id: 'cand-1', post_url: 'https://www.instagram.com/reel/abc/', account: '@lovindubai', slides: 6 }

function enableStyledVideo() {
  vi.stubEnv('CHAT_REELS_ENABLED', 'true')
  vi.stubEnv('STYLED_VIDEO_ENABLED', 'true')
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('the offer (pure)', () => {
  it('6 to 8 slides by the clip\'s length; too short for six moments: none', () => {
    expect(reelCarouselSlides(REEL_CAROUSEL_MIN_SECONDS - 1)).toBeNull()
    expect(reelCarouselSlides(null)).toBeNull()
    expect(reelCarouselSlides(30)).toBe(6)
    expect(reelCarouselSlides(45)).toBe(7)
    expect(reelCarouselSlides(60)).toBe(8)
    expect(reelCarouselSlides(600)).toBe(8)
  })

  it('one per chosen reel, naming its story; never for a short clip, an unsupported platform, or with the maker switched off', () => {
    const chosen = [
      { id: 'a', account: '@a', post_url: 'https://www.instagram.com/reel/a/', platform: 'instagram', source_seconds: 50 },
      { id: 'b', account: '@b', post_url: 'https://www.tiktok.com/@b/video/1', platform: 'tiktok', source_seconds: 12 },
      { id: 'c', account: '@c', post_url: 'https://youtube.com/shorts/c', platform: 'youtube', source_seconds: 50 },
    ]
    const items = new Map([['a', 'item-a'], ['b', 'item-b'], ['c', 'item-c']])
    expect(reelCarouselOffers(chosen, items, true)).toEqual([{ item_id: 'item-a', candidate_id: 'a', account: '@a', post_url: 'https://www.instagram.com/reel/a/', slides: 7 }])
    expect(reelCarouselOffers(chosen, items, false)).toEqual([])
    expect(reelCarouselOffers(chosen, new Map(), true)).toEqual([])
  })

  it('one request id per story, the same every time', () => {
    expect(reelCarouselRequestId(ITEM)).toBe(reelCarouselRequestId(ITEM))
    expect(reelCarouselRequestId(ITEM)).not.toBe(reelCarouselRequestId('item-2'))
    expect(reelCarouselRequestId(ITEM)).toMatch(/^[0-9a-f-]{36}$/)
  })
})

describe('the clip the carousel is cut from (ENG-1665, pure)', () => {
  const CLEAN = { post_url: 'https://www.instagram.com/p/DezkCi_scAh/', account: '@eusimonahapciuc', platform: 'instagram' }
  const CREDIT = { post_url: 'https://www.instagram.com/p/DezkCi_scAh/', account: '@eusimonahapciuc', platform: 'instagram' }

  it('the clean copy the morning found, credited to the original creator (as the reel is)', () => {
    expect(reelCarouselSource(OFFER, { clean_copy: CLEAN, credit: CREDIT })).toEqual({
      url: CLEAN.post_url,
      account: '@eusimonahapciuc',
      credit: { postUrl: CREDIT.post_url, account: '@eusimonahapciuc', platform: 'instagram' },
    })
  })

  it('a clean copy whose original creator posted elsewhere credits that creator', () => {
    const credit = { post_url: 'https://www.tiktok.com/@maker/video/1', account: '@maker', platform: 'tiktok' }
    const clean = { post_url: 'https://x.com/someone/status/2113941743997510084', account: '@someone', platform: 'x' }
    expect(reelCarouselSource(OFFER, { clean_copy: clean, credit })).toEqual({ url: clean.post_url, account: '@someone', credit: { postUrl: credit.post_url, account: '@maker', platform: 'tiktok' } })
  })

  it('no clean copy: the offer\'s own clip, as before', () => {
    const own = { url: OFFER.post_url, account: OFFER.account, credit: null }
    expect(reelCarouselSource(OFFER, null)).toEqual(own)
    expect(reelCarouselSource(OFFER, { credit: CREDIT })).toEqual(own)
    expect(reelCarouselSource(OFFER, { clean_copy: { ...CLEAN, post_url: '' } })).toEqual(own)
  })

  it('review of #2035: a clean copy on YouTube is cut from as its Short link (fetched whole), never swapped for the repost', () => {
    expect(reelCarouselSource(OFFER, { clean_copy: { post_url: 'https://www.youtube.com/watch?v=abcdefghijk', account: '@yt', platform: 'youtube' } }))
      .toEqual({ url: 'https://www.youtube.com/shorts/abcdefghijk', account: '@yt', credit: null })
    expect(reelCarouselSource(OFFER, { clean_copy: { post_url: 'https://youtu.be/abcdefghijk', account: '@yt', platform: 'youtube' } }))
      .toMatchObject({ url: 'https://www.youtube.com/shorts/abcdefghijk' })
    expect(reelCarouselSource(OFFER, { clean_copy: { post_url: 'https://www.youtube.com/shorts/abcdefghijk', account: '@yt', platform: 'youtube' } })).toMatchObject({ url: 'https://www.youtube.com/shorts/abcdefghijk', account: '@yt' })
  })

  it('review of #2035: the platform is the one the link names, not the stored field (prod 17b1ef1b stored none)', () => {
    expect(reelCarouselSource(OFFER, { clean_copy: { post_url: 'https://x.com/someone/status/2113941743997510084', account: '@someone' } })).toMatchObject({ url: 'https://x.com/someone/status/2113941743997510084', account: '@someone' })
    expect(reelCarouselSource(OFFER, { clean_copy: { post_url: 'https://x.com/someone/status/2113941743997510084', account: '@someone', platform: 'youtube' } })).toMatchObject({ url: 'https://x.com/someone/status/2113941743997510084' })
  })

  it('review of #2035: a clean copy the maker cannot cut from is null, never the repost', () => {
    expect(reelCarouselSource(OFFER, { clean_copy: { post_url: 'https://www.facebook.com/watch/?v=123', account: '@fb', platform: 'facebook' } })).toBeNull()
    expect(reelCarouselSource(OFFER, { clean_copy: { post_url: 'not a link', account: '@a', platform: 'instagram' } })).toBeNull()
    // A YouTube copy with no account: the maker could not credit a rewritten link.
    expect(reelCarouselSource(OFFER, { clean_copy: { post_url: 'https://www.youtube.com/watch?v=abcdefghijk', platform: 'youtube' } })).toBeNull()
  })

  it('review of #2035: no offer for a reel whose clean copy cannot be cut from', () => {
    const chosen = [
      { id: 'a', account: '@a', post_url: 'https://www.instagram.com/reel/a/', platform: 'instagram', source_seconds: 50, analysis: { clean_copy: { post_url: 'https://www.facebook.com/watch/?v=1', account: '@fb' } } },
      { id: 'b', account: '@b', post_url: 'https://www.instagram.com/reel/b/', platform: 'instagram', source_seconds: 50, analysis: { clean_copy: { post_url: 'https://www.youtube.com/watch?v=abcdefghijk', account: '@yt' } } },
      { id: 'c', account: '@c', post_url: 'https://www.instagram.com/reel/c/', platform: 'instagram', source_seconds: 50, analysis: null },
    ]
    const items = new Map([['a', 'item-a'], ['b', 'item-b'], ['c', 'item-c']])
    expect(reelCarouselOffers(chosen, items, true).map((o) => o.item_id)).toEqual(['item-b', 'item-c'])
  })

  it('ENG-1726 — the offer names the creator the slides credit, and keeps the candidate\'s own post for the accept', () => {
    // prod, 27 Oct: a @lovindubai repost, a clean X copy, credited to the original creator
    const repost = { id: 'a', account: '@lovindubai', post_url: 'https://www.instagram.com/p/De8sMH8D5TD/', platform: 'instagram', source_seconds: 40 }
    const clean = { post_url: 'https://x.com/SantaExqCobarr/status/2113689891879965014', account: '@SantaExqCobarr', platform: 'x' }
    const credit = { post_url: 'https://www.instagram.com/222lava_official/', account: '@222lava_official', platform: 'instagram' }
    const items = new Map([['a', 'item-a']])

    expect(reelCarouselOffers([{ ...repost, analysis: { clean_copy: clean, credit } }], items, true)).toEqual([{
      item_id: 'item-a', candidate_id: 'a', account: '@lovindubai', post_url: repost.post_url, slides: 6,
      credit_account: '@222lava_official', credit_url: credit.post_url,
    }])
    // A clean copy with no separate creator: its poster is the one credited.
    expect(reelCarouselOffers([{ ...repost, analysis: { clean_copy: clean } }], items, true)[0])
      .toMatchObject({ credit_account: '@SantaExqCobarr', credit_url: clean.post_url })
    // No clean copy: the post's own account, nothing extra.
    expect(reelCarouselOffers([{ ...repost, analysis: null }], items, true)[0]).not.toHaveProperty('credit_account')
  })
})

describe('accepting the offer', () => {
  let db: FakeSupabase
  const charge = vi.fn()
  const dispatch = vi.fn(async () => ({ started: ['x'], failed: [] }))

  beforeEach(() => {
    enableStyledVideo()
    vi.clearAllMocks()
    db = new FakeSupabase({
      daily_plan_items: [{ id: ITEM, format: 'clip_reel', material: { video: { candidate_id: 'cand-1' } }, updated_at: '2026-10-18T05:00:00.000Z' }],
      editorial_reels: [],
    })
    charge.mockImplementation(async (_s: unknown, input: { cents: number }) => ({ ok: true, charge: { status: 'ok', chargedTo: 'pub-1', cents: input.cents, usageRef: 'u-1', alreadyCharged: false } }))
  })

  const material = () => (db.rows('daily_plan_items')[0].material as Record<string, Record<string, unknown>>)
  const accept = () => startReelVideoCarousel(fakeClient(db), {
    workspaceId: WS,
    item: { id: ITEM, headline: 'Rain in Dubai', execution_status: 'held', material: db.rows('daily_plan_items')[0].material },
    actorUserId: 'person-1',
    offer: OFFER,
  }, { charge: charge as never, dispatch: dispatch as never })

  it('holds pages × 55¢ once through the maker\'s charge, records a one-video request for the clip, and names it on the story', async () => {
    const outcome = await accept()
    expect(outcome).toMatchObject({ ok: true, started: true })
    const requestId = reelCarouselRequestId(ITEM)
    expect(charge).toHaveBeenCalledTimes(1)
    expect(charge.mock.calls[0][1]).toMatchObject({ workspaceId: WS, actorUserId: 'person-1', kind: 'reel', cents: 6 * 55, dedupeId: requestId })
    const [reel] = db.rows('editorial_reels')
    expect(reel).toMatchObject({ id: requestId, origin: 'chat', client_workspace_id: WS, conversation_id: null, chat_stage: 'planning' })
    expect(reel.chat_request).toMatchObject({ morningItemId: ITEM, postUrl: OFFER.post_url })
    expect(reel.styled).toMatchObject({ format: 'carousel', moments: { url: OFFER.post_url, slides: 6 }, hold: { videoPages: 6, cents: 330 }, plan: { status: 'researching' } })
    expect(material().video_carousel).toMatchObject({ accepted_by: 'person-1', candidate_id: 'cand-1', styled_reel_id: requestId, slides: 6, started_at: expect.any(String) })
    // The story's own facts are kept.
    expect(material().video).toEqual({ candidate_id: 'cand-1' })
    expect(dispatch).toHaveBeenCalledWith(requestId, 'plan')
  })

  it('ENG-1665: cut from the clean copy the morning found, credited to its original creator, never the cluttered repost', async () => {
    const clean = { post_url: 'https://www.instagram.com/p/DezkCi_scAh/', account: '@eusimonahapciuc', platform: 'instagram' }
    db.rows('editorial_video_candidates').push({ id: 'cand-1', client_workspace_id: WS, analysis: { clean_copy: clean, credit: clean } })
    expect(await accept()).toMatchObject({ ok: true, started: true })
    const [reel] = db.rows('editorial_reels')
    expect(reel.source_post_url).toBe(clean.post_url)
    expect(reel.chat_request).toMatchObject({ postUrl: clean.post_url, morningItemId: ITEM })
    expect(reel.styled).toMatchObject({
      pastedUrls: [clean.post_url],
      moments: { url: clean.post_url, account: '@eusimonahapciuc', credit: { postUrl: clean.post_url, account: '@eusimonahapciuc', platform: 'instagram' }, slides: 6 },
    })
  })

  it('review of #2035: a clean copy the maker cannot cut from is refused before the claim and the charge', async () => {
    db.rows('editorial_video_candidates').push({ id: 'cand-1', client_workspace_id: WS, analysis: { clean_copy: { post_url: 'https://www.facebook.com/watch/?v=123', account: '@fb' } } })
    expect(await accept()).toMatchObject({ ok: false, status: 409 })
    expect(charge).not.toHaveBeenCalled()
    expect(db.rows('editorial_reels')).toHaveLength(0)
    expect(material().video_carousel).toBeUndefined()
  })

  it('review of #2035: a YouTube clean copy is cut from as its Short link', async () => {
    db.rows('editorial_video_candidates').push({ id: 'cand-1', client_workspace_id: WS, analysis: { clean_copy: { post_url: 'https://www.youtube.com/watch?v=abcdefghijk', account: '@maker' } } })
    expect(await accept()).toMatchObject({ ok: true, started: true })
    expect(db.rows('editorial_reels')[0].styled).toMatchObject({ moments: { url: 'https://www.youtube.com/shorts/abcdefghijk', account: '@maker' } })
  })

  it('ENG-1665: another workspace\'s candidate is never read', async () => {
    db.rows('editorial_video_candidates').push({ id: 'cand-1', client_workspace_id: 'ws-other', analysis: { clean_copy: { post_url: 'https://www.instagram.com/p/other/', account: '@other', platform: 'instagram' } } })
    expect(await accept()).toMatchObject({ ok: true, started: true })
    expect(db.rows('editorial_reels')[0].styled).toMatchObject({ moments: { url: OFFER.post_url } })
  })

  it('a second tap (or a second tab) charges nothing more and makes no second request', async () => {
    await accept()
    const again = await accept()
    expect(again).toMatchObject({ ok: true, started: false })
    expect(charge).toHaveBeenCalledTimes(1)
    expect(db.rows('editorial_reels')).toHaveLength(1)
  })

  it('out of usage: nothing is recorded or started, and it can be tried again', async () => {
    charge.mockResolvedValueOnce({ ok: false, reason: 'out_of_usage', error: 'The weekly usage is used up.' })
    const outcome = await accept()
    expect(outcome).toEqual({ ok: false, status: 402, error: 'The weekly usage is used up.' })
    expect(db.rows('editorial_reels')).toHaveLength(0)
    expect(dispatch).not.toHaveBeenCalled()
    expect(material().video_carousel?.started_at ?? null).toBeNull()
    // The retry goes through, on the same request.
    expect(await accept()).toMatchObject({ ok: true, started: true })
    expect(db.rows('editorial_reels')).toHaveLength(1)
  })

  it('the request could not be recorded: the charge is given back once, and the spent charge is never reused for a free one', async () => {
    const rpc = vi.fn(async () => ({ error: null }))
    const failing = {
      rpc,
      from: (table: string) => {
        const query = (db as unknown as { from: (t: string) => Record<string, unknown> }).from(table)
        if (table !== 'editorial_reels') return query
        return new Proxy(query, {
          get(target, prop) {
            if (prop === 'insert') return () => ({ select: () => ({ single: async () => ({ data: null, error: { message: 'boom' } }) }) })
            const value = target[prop as string]
            return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value
          },
        })
      },
    } as never
    const run = () => startReelVideoCarousel(failing, { workspaceId: WS, item: { id: ITEM, execution_status: 'held', material: db.rows('daily_plan_items')[0].material }, actorUserId: 'person-1', offer: OFFER }, { charge: charge as never, dispatch: dispatch as never })
    expect(await run()).toMatchObject({ ok: false, status: 503 })
    expect(rpc).toHaveBeenCalledWith('refund_credits', expect.objectContaining({ p_amount: 330 }))
    expect(material().video_carousel).toMatchObject({ charge_refunded: true })
    // A retry would find the charge already taken (deduped) and make the carousel unpaid: refused.
    charge.mockImplementation(async () => ({ ok: true, charge: { status: 'ok', chargedTo: 'pub-1', cents: 330, usageRef: 'u-1', alreadyCharged: true } }))
    expect(await run()).toMatchObject({ ok: false, status: 409 })
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('ENG-1666: the reel already out (or going out) on Instagram, by hand or otherwise: refused 409 before any claim or charge', async () => {
    for (const status of ['completed', 'uploading']) {
      db.rows('content_output_posts').splice(0)
      db.rows('content_output_posts').push({ id: `post-${status}`, content_output_id: 'reel-piece', platform: 'instagram', status })
      const outcome = await startReelVideoCarousel(fakeClient(db), { workspaceId: WS, item: { id: ITEM, execution_status: 'made', material: db.rows('daily_plan_items')[0].material, content_output_id: 'reel-piece' }, actorUserId: 'p', offer: OFFER }, { charge: charge as never, dispatch: dispatch as never })
      expect(outcome).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('already posted on Instagram') })
    }
    expect(charge).not.toHaveBeenCalled()
    expect(db.rows('editorial_reels')).toHaveLength(0)
    expect(material().video_carousel).toBeUndefined()
  })

  it('ENG-1666: a failed or other-platform post does not count; a failed read refuses', async () => {
    db.rows('content_output_posts').push(
      { id: 'post-failed', content_output_id: 'reel-piece', platform: 'instagram', status: 'failed' },
      { id: 'post-x', content_output_id: 'reel-piece', platform: 'x', status: 'completed' },
    )
    const item = { id: ITEM, execution_status: 'made', material: db.rows('daily_plan_items')[0].material, content_output_id: 'reel-piece' }
    const unread = {
      rpc: vi.fn(),
      from: (table: string) => table === 'content_output_posts'
        ? { select: () => ({ in: () => ({ eq: () => ({ in: async () => ({ data: null, error: { message: 'connection reset' } }) }) }) }) }
        : (db as unknown as { from: (t: string) => unknown }).from(table),
    } as never
    expect(await startReelVideoCarousel(unread, { workspaceId: WS, item, actorUserId: 'p', offer: OFFER }, { charge: charge as never, dispatch: dispatch as never })).toMatchObject({ ok: false, status: 503 })
    expect(charge).not.toHaveBeenCalled()
    expect(await startReelVideoCarousel(fakeClient(db), { workspaceId: WS, item, actorUserId: 'p', offer: OFFER }, { charge: charge as never, dispatch: dispatch as never })).toMatchObject({ ok: true, started: true })
  })

  it('a story already posted or stopped, or the maker switched off: refused before any charge', async () => {
    const posted = await startReelVideoCarousel(fakeClient(db), { workspaceId: WS, item: { id: ITEM, execution_status: 'published', material: {} }, actorUserId: 'p', offer: OFFER }, { charge: charge as never, dispatch: dispatch as never })
    expect(posted).toMatchObject({ ok: false, status: 409 })
    vi.stubEnv('STYLED_VIDEO_ENABLED', 'false')
    expect(await accept()).toMatchObject({ ok: false, status: 409 })
    expect(charge).not.toHaveBeenCalled()
  })
})

describe('a person approves the finished video carousel: the reel story is released for its slot', () => {
  const REQUEST = reelCarouselRequestId(ITEM)
  const NOW = new Date('2026-10-18T06:00:00.000Z')

  function world(overrides: { piece?: Record<string, unknown>; item?: Record<string, unknown>; reel?: Record<string, unknown> } = {}) {
    return new FakeSupabase({
      editorial_routines: [{ id: 'routine-1', status: 'active' }],
      daily_plans: [{ id: 'plan-1', client_workspace_id: WS, routine_id: 'routine-1', status: 'executing', plan_date: '2026-10-18', timezone: 'Asia/Dubai' }],
      daily_plan_items: [{
        id: ITEM, plan_id: 'plan-1', daily_plan_id: 'plan-1', headline: 'Rain in Dubai', format: 'clip_reel', content_output_id: 'reel-out-1',
        material: { video_carousel: { accepted_by: 'person-1', accepted_at: 'x', candidate_id: 'cand-1', started_at: 'y', styled_reel_id: REQUEST } },
        execution_status: 'held', held_reason: HELD_REASONS.videoNotWatched, video_approved_at: null, video_approved_by: null,
        ...overrides.item,
      }],
      daily_plan_events: [],
      editorial_reels: [{ id: REQUEST, client_workspace_id: WS, chat_request: { morningItemId: ITEM }, ...overrides.reel }],
      content_outputs: [
        { id: 'reel-out-1', client_workspace_id: WS, review_status: 'pending_review', reviewed_by: null },
        {
          id: 'vc-1', client_workspace_id: WS, review_status: 'approved', reviewed_by: 'person-2', reviewed_at: '2026-10-18T05:50:00.000Z', video_status: 'completed', created_at: '2026-10-18T05:40:00.000Z',
          content: { kind: 'styled_video', format: 'carousel', plan_status: 'made', styled_reel_id: REQUEST },
          ...overrides.piece,
        },
      ],
    })
  }

  it('stamps the story with the approver and puts it back on the queue (the reel itself is never approved)', async () => {
    const db = world()
    expect(await releaseReelSlotForVideoCarousel(fakeClient(db), 'vc-1', NOW)).toBe(true)
    expect(db.rows('daily_plan_items')[0]).toMatchObject({ video_approved_by: 'person-2', video_approved_at: '2026-10-18T05:50:00.000Z', execution_status: 'queued', held_reason: null })
    expect(db.rows('content_outputs').find((r) => r.id === 'reel-out-1')).toMatchObject({ review_status: 'pending_review' })
    expect(db.rows('daily_plan_events').filter((e) => e.event_type === 'video_approved')).toEqual([expect.objectContaining({ actor_kind: 'human', payload: expect.objectContaining({ content_output_id: 'vc-1', video_carousel: true }) })])
    // Once only.
    expect(await releaseReelSlotForVideoCarousel(fakeClient(db), 'vc-1', NOW)).toBe(false)
  })

  it.each([
    ['approved by the plan, not a person', { piece: { reviewed_by: null } }],
    ['not finished', { piece: { video_status: 'processing' } }],
    ['the request names another story', { reel: { chat_request: { morningItemId: 'item-2' } } }],
    ['the story points at another request', { item: { material: { video_carousel: { accepted_by: 'p', accepted_at: 'x', candidate_id: 'c', styled_reel_id: 'other' } } } }],
    ['the story already posted', { item: { execution_status: 'published' } }],
  ])('leaves the story alone when the video carousel is %s', async (_why, overrides) => {
    const db = world(overrides as never)
    expect(await releaseReelSlotForVideoCarousel(fakeClient(db), 'vc-1', NOW)).toBe(false)
    expect(db.rows('daily_plan_items')[0]).toMatchObject({ video_approved_at: null })
  })
})

describe('what the reel story\'s card says once the video carousel is chosen', () => {
  it('follows the request: planning, plan ready (with its piece), being made, made, failed with the reason', () => {
    const row = (status: string, chatStage: string | null, extra: Record<string, unknown> = {}) => ({ status, chat_stage: chatStage, error: null, styled: { draftPieceId: 'piece-1' }, ...extra })
    expect(reelCarouselStage(row('queued', 'planning', { styled: {} }))).toEqual({ stage: 'planning', pieceId: null, error: null })
    expect(reelCarouselStage(row('queued', 'plan_ready'))).toEqual({ stage: 'plan_ready', pieceId: 'piece-1', error: null })
    expect(reelCarouselStage(row('making', 'making'))).toMatchObject({ stage: 'making' })
    expect(reelCarouselStage(row('ready', 'making'))).toMatchObject({ stage: 'made', pieceId: 'piece-1' })
    expect(reelCarouselStage(row('failed', 'planning', { error: 'The video could not be watched.' }))).toEqual({ stage: 'failed', pieceId: 'piece-1', error: 'The video could not be watched.' })
    expect(reelCarouselLine({ stage: 'plan_ready', pieceId: 'piece-1', error: null }).link).toMatch(/approve the plan/)
    expect(reelCarouselLine({ stage: 'made', pieceId: 'piece-1', error: null }).text).toMatch(/instead of the reel/)
    expect(reelCarouselLine({ stage: 'failed', pieceId: null, error: 'It was turned down.' }).text).toBe('The video carousel could not be made. It was turned down.')
    expect(reelCarouselLine(null).text).toMatch(/plan is being made/)
  })
})
