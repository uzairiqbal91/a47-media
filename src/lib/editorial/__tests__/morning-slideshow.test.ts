// @vitest-environment node
/**
 * ENG-1197 — the morning offers a photo slideshow for a carousel story no video fit; a person accepts
 * it; it is made once, when the carousel is approved, within the day's video cap.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  dispatch: vi.fn(async (..._a: unknown[]) => ({ started: ['car-1'], failed: [] as string[] })),
  dispatchPair: vi.fn(async (..._a: unknown[]) => ({ started: ['car-1'], failed: [] as string[] })),
  spend: vi.fn(async () => ({ totalUsd: 0.4 })),
  startReel: vi.fn(async (..._a: unknown[]) => ({ ok: true, started: true, note: 'Making the plan.' })),
  releaseReel: vi.fn(async (..._a: unknown[]) => false),
}))
vi.mock('@/lib/clip-reel/reel-dispatch', () => ({ dispatchSlideshow: m.dispatch, dispatchVideoCarouselFromCandidate: m.dispatchPair }))
vi.mock('@/lib/clip-reel/video-budget', () => ({ videoSpendForDay: m.spend, overVideoBudget: (s: { totalUsd: number }) => s.totalUsd >= 2 }))
vi.mock('../morning-reel-carousel', () => ({ startReelVideoCarousel: m.startReel, releaseReelSlotForVideoCarousel: m.releaseReel }))

import { noteMorningExtraFailed, acceptSlideshowOffer, acceptVideoCarouselOffer, readAcceptedSlideshow, readAcceptedVideoCarousel, slideshowOffersForPlan, slidesFinal, startAcceptedSlideshow, startAcceptedVideoCarousel } from '../morning-slideshow'

interface State {
  item: Record<string, unknown> | null
  hunt: Record<string, unknown> | null
  piece: Record<string, unknown> | null
  writes: Array<Record<string, unknown>>
  casWins: boolean
  latestPlanDate: string
}
/** A carousel with three real photos: enough for a morning slideshow (ENG-1233). */
const COPY3 = { slides: [1, 2, 3].map((n) => ({ position: n, kept_photo_url: `https://img/${n}.jpg`, content: { headline: `Slide ${n}` } })) }
const s: State = { item: null, hunt: null, piece: null, writes: [], casWins: true, latestPlanDate: '2026-10-09' }

function service() {
  return {
    from: (table: string) => {
      const chain: Record<string, unknown> = {}
      let isCas = false
      let update: Record<string, unknown> | null = null
      for (const name of ['select', 'neq', 'or', 'order', 'limit', 'in']) chain[name] = () => chain
      // The compare-and-swap on the row's updated_at.
      chain.eq = (column: string) => { if (column === 'updated_at') isCas = true; return chain }
      chain.is = () => { isCas = true; return chain }
      chain.update = (patch: Record<string, unknown>) => { update = patch; return chain }
      chain.maybeSingle = async () => {
        if (update) {
          s.writes.push(update)
          const won = !(isCas && !s.casWins)
          if (won && table === 'daily_plan_items' && s.item) s.item = { ...s.item, ...update }
          return { data: won ? { id: 'item-1' } : null, error: null }
        }
        if (table === 'daily_plan_items') return { data: s.item, error: null }
        if (table === 'editorial_video_hunts') return { data: s.hunt, error: null }
        if (table === 'daily_plans') return { data: { plan_date: s.latestPlanDate }, error: null }
        return { data: s.piece, error: null }
      }
      chain.then = (resolve: (v: unknown) => unknown) => {
        if (update) {
          s.writes.push(update)
          if (table === 'daily_plan_items' && s.item) s.item = { ...s.item, ...update }
          return resolve({ data: null, error: null })
        }
        return resolve({ data: [{ id: 'item-1', headline: 'Garden reopens' }, { id: 'item-2', headline: 'Metro opens' }], error: null })
      }
      return chain
    },
  } as never
}

beforeEach(() => {
  vi.clearAllMocks()
  s.item = { id: 'item-1', plan_id: 'plan-1', format: 'carousel', material: { facts_available: ['a fact'] }, content_output_id: 'car-1', updated_at: 't0', daily_plans: { client_workspace_id: 'ws-1', routine_id: 'r-1', plan_date: '2026-10-09' } }
  s.hunt = { outcome: { slideshow_offers: [{ item_id: 'item-1', headline: 'Garden reopens' }] } }
  s.piece = { carousel_copy: COPY3, review_status: 'approved', runs: { publisher_id: 'owner-1' } }
  s.writes = []
  s.casWins = true
  s.latestPlanDate = '2026-10-09'
})

describe('the offers', () => {
  it('carousel stories, at most the places left; none when no place is left', async () => {
    expect(await slideshowOffersForPlan(service(), 'plan-1', 2)).toEqual([{ item_id: 'item-1', headline: 'Garden reopens' }, { item_id: 'item-2', headline: 'Metro opens' }])
    expect(await slideshowOffersForPlan(service(), 'plan-1', 0)).toEqual([])
  })
})

describe('accepting', () => {
  it('only a story offered today; kept in material without losing what else is there', async () => {
    s.hunt = { outcome: { slideshow_offers: [] } }
    expect(await acceptSlideshowOffer(service(), { workspaceId: 'ws-1', itemId: 'item-1', actorUserId: 'u-1' })).toMatchObject({ ok: false, status: 409 })
    s.hunt = { outcome: { slideshow_offers: [{ item_id: 'item-1', headline: 'Garden reopens' }] } }
    s.piece = { carousel_copy: COPY3, review_status: 'pending_review', runs: { publisher_id: 'owner-1' } }
    expect(await acceptSlideshowOffer(service(), { workspaceId: 'ws-1', itemId: 'item-1', actorUserId: 'u-1' })).toMatchObject({ ok: true, started: false })
    const written = s.writes[0].material as Record<string, unknown>
    expect(written.facts_available).toEqual(['a fact'])
    expect(readAcceptedSlideshow(written)).toMatchObject({ accepted_by: 'u-1', started_at: null })
    expect(m.dispatch).not.toHaveBeenCalled()
  })

  it('a past day\'s card does not take up an offer', async () => {
    s.latestPlanDate = '2026-10-10'
    expect(await acceptSlideshowOffer(service(), { workspaceId: 'ws-1', itemId: 'item-1', actorUserId: 'u-1' })).toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/today/) })
  })

  it('a carousel already approved: started at once, for its plan item', async () => {
    const out = await acceptSlideshowOffer(service(), { workspaceId: 'ws-1', itemId: 'item-1', actorUserId: 'u-1' })
    expect(out).toMatchObject({ ok: true, started: true })
    expect(m.dispatch).toHaveBeenCalledWith('car-1', 'ws-1', 'owner-1', null, 'item-1')
    // Accepting twice never starts a second one.
    vi.clearAllMocks()
    expect(await acceptSlideshowOffer(service(), { workspaceId: 'ws-1', itemId: 'item-1', actorUserId: 'u-2' })).toMatchObject({ ok: true, started: false })
    expect(m.dispatch).not.toHaveBeenCalled()
  })
})

describe('starting on approval', () => {
  const accepted = { slideshow: { accepted_by: 'u-1', accepted_at: '2026-10-09T06:00:00Z', started_at: null } }

  it('an approved carousel with an accepted slideshow: claimed once, handed off with its plan item', async () => {
    s.item = { ...s.item!, material: { ...accepted, facts_available: ['a fact'] } }
    expect(await startAcceptedSlideshow(service(), 'car-1')).toMatchObject({ started: true })
    expect(m.dispatch).toHaveBeenCalledWith('car-1', 'ws-1', 'owner-1', null, 'item-1')
    const claim = s.writes[0].material as Record<string, unknown>
    expect(claim.facts_available).toEqual(['a fact'])
    expect(readAcceptedSlideshow(claim)?.started_at).toEqual(expect.any(String))
  })

  it("nothing without acceptance, before approval, once started, when another approval won, or over the day's cap", async () => {
    expect(await startAcceptedSlideshow(service(), 'car-1')).toEqual({ started: false, note: null })
    s.item = { ...s.item!, material: accepted }
    s.piece = { carousel_copy: COPY3, review_status: 'pending_review', runs: { publisher_id: 'owner-1' } }
    expect((await startAcceptedSlideshow(service(), 'car-1')).started).toBe(false)
    s.piece = { carousel_copy: COPY3, review_status: 'approved', runs: { publisher_id: 'owner-1' } }
    s.item = { ...s.item!, material: { slideshow: { ...accepted.slideshow, started_at: '2026-10-09T07:00:00Z' } } }
    expect((await startAcceptedSlideshow(service(), 'car-1')).started).toBe(false)
    s.item = { ...s.item!, material: accepted }
    s.casWins = false
    expect((await startAcceptedSlideshow(service(), 'car-1')).started).toBe(false)
    s.casWins = true
    m.spend.mockResolvedValueOnce({ totalUsd: 2.1 })
    expect(await startAcceptedSlideshow(service(), 'car-1')).toMatchObject({ started: false, note: expect.stringMatching(/budget is used up/) })
    expect(m.dispatch).not.toHaveBeenCalled()
  })
})

describe('ENG-1198 — the morning video carousel', () => {
  beforeEach(() => {
    s.hunt = { outcome: { video_carousel_offers: [{ item_id: 'item-1', candidate_id: 'cand-9', account: '@lovindubai', post_url: 'https://www.instagram.com/reel/x/' }] } }
  })

  it('accepted only where offered, with the paired clip; started at once on an approved carousel, for its plan item', async () => {
    s.hunt = { outcome: { video_carousel_offers: [] } }
    expect(await acceptVideoCarouselOffer(service(), { workspaceId: 'ws-1', itemId: 'item-1', actorUserId: 'u-1' })).toMatchObject({ ok: false, status: 409 })
    s.hunt = { outcome: { video_carousel_offers: [{ item_id: 'item-1', candidate_id: 'cand-9', account: '@a', post_url: 'u' }] } }
    expect(await acceptVideoCarouselOffer(service(), { workspaceId: 'ws-1', itemId: 'item-1', actorUserId: 'u-1' })).toMatchObject({ ok: true, started: true })
    expect(readAcceptedVideoCarousel(s.item!.material)).toMatchObject({ accepted_by: 'u-1', candidate_id: 'cand-9' })
    expect((s.item!.material as Record<string, unknown>).facts_available).toEqual(['a fact'])
    expect(m.dispatchPair).toHaveBeenCalledWith('car-1', 'cand-9', 'ws-1', 'owner-1', 'item-1')
  })

  it('never for a rejected carousel, twice, or over the cap', async () => {
    s.item = { ...s.item!, material: { video_carousel: { accepted_by: 'u', accepted_at: 't', candidate_id: 'cand-9', started_at: null } } }
    s.piece = { carousel_copy: COPY3, review_status: 'rejected', runs: { publisher_id: 'owner-1' } }
    expect((await startAcceptedVideoCarousel(service(), 'car-1')).started).toBe(false)
    s.piece = { carousel_copy: COPY3, review_status: 'approved', runs: { publisher_id: 'owner-1' } }
    m.spend.mockResolvedValueOnce({ totalUsd: 2.5 })
    expect(await startAcceptedVideoCarousel(service(), 'car-1')).toMatchObject({ started: false, note: expect.stringMatching(/budget/) })
    expect((await startAcceptedVideoCarousel(service(), 'car-1')).started).toBe(true)
    expect((await startAcceptedVideoCarousel(service(), 'car-1')).started).toBe(false)
    expect(m.dispatchPair).toHaveBeenCalledTimes(1)
  })
})

describe('ENG-1373 — a reel story\'s offer: a video carousel of the reel\'s own clip', () => {
  it('goes to the one-video maker with the offered clip and slides; never the pair path', async () => {
    s.item = { ...s.item!, format: 'clip_reel', headline: 'Rain in Dubai', execution_status: 'held', content_output_id: 'reel-out-1' }
    s.hunt = { outcome: { video_carousel_offers: [{ item_id: 'item-1', candidate_id: 'cand-1', account: '@lovindubai', post_url: 'https://www.instagram.com/reel/abc/', slides: 7 }] } }
    expect(await acceptVideoCarouselOffer(service(), { workspaceId: 'ws-1', itemId: 'item-1', actorUserId: 'u-1' })).toMatchObject({ ok: true, started: true })
    expect(m.startReel).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      workspaceId: 'ws-1',
      actorUserId: 'u-1',
      item: expect.objectContaining({ id: 'item-1', execution_status: 'held' }),
      offer: { candidate_id: 'cand-1', post_url: 'https://www.instagram.com/reel/abc/', account: '@lovindubai', slides: 7 },
    }))
    expect(m.dispatchPair).not.toHaveBeenCalled()
  })

  it('a reel story with no reel offer (none, or a pair-style offer without slides) is refused', async () => {
    s.item = { ...s.item!, format: 'clip_reel' }
    s.hunt = { outcome: { video_carousel_offers: [{ item_id: 'item-1', candidate_id: 'cand-1', account: '@a', post_url: 'u' }] } }
    expect(await acceptVideoCarouselOffer(service(), { workspaceId: 'ws-1', itemId: 'item-1', actorUserId: 'u-1' })).toMatchObject({ ok: false, status: 409 })
    s.hunt = { outcome: { video_carousel_offers: [] } }
    expect(await acceptVideoCarouselOffer(service(), { workspaceId: 'ws-1', itemId: 'item-1', actorUserId: 'u-1' })).toMatchObject({ ok: false, status: 409 })
    expect(m.startReel).not.toHaveBeenCalled()
  })
})

describe('ENG-1215 — the morning video carousel no longer waits for the carousel\'s approval', () => {
  it('a carousel still waiting for review starts its accepted video carousel (one approval covers both)', async () => {
    s.item = { ...s.item!, material: { video_carousel: { accepted_by: 'u', accepted_at: 't', candidate_id: 'cand-9', started_at: null } } }
    s.piece = { review_status: 'pending_review', generated_image_urls: ['a', 'b'], carousel_copy: null, runs: { publisher_id: 'owner-1' } }
    m.dispatchPair.mockClear()
    expect((await startAcceptedVideoCarousel(service(), 'car-1')).started).toBe(true)
    expect(m.dispatchPair).toHaveBeenCalledTimes(1)
  })

  it('review of #1591: a waiting carousel whose slides are not final yet does not start it (no spend, no stale copy)', async () => {
    s.item = { ...s.item!, material: { video_carousel: { accepted_by: 'u', accepted_at: 't', candidate_id: 'cand-9', started_at: null } } }
    m.dispatchPair.mockClear()
    s.piece = { review_status: 'draft', generated_image_urls: [], carousel_copy: null, runs: { publisher_id: 'owner-1' } }
    expect((await startAcceptedVideoCarousel(service(), 'car-1')).started).toBe(false)
    expect(m.dispatchPair).not.toHaveBeenCalled()
    expect(readAcceptedVideoCarousel(s.item!.material)?.started_at).toBeNull()
  })

  it('slidesFinal — PURE: slides, and a slide check finished without a failure', () => {
    expect(slidesFinal({ generated_image_urls: [], carousel_copy: null })).toBe(false)
    expect(slidesFinal({ generated_image_urls: ['a'], carousel_copy: null })).toBe(true)
    // A rendered carousel with no slide check recorded yet is not final.
    expect(slidesFinal({ generated_image_urls: ['a'], carousel_copy: { slides: [{}], render_metadata: { renderer: 'figma' } } })).toBe(false)
  })
})

describe('a morning extra that failed', () => {
  it('the card says why, instead of "being made" for ever', async () => {
    s.item = { ...s.item!, material: { video_carousel: { accepted_by: 'u', accepted_at: 't', candidate_id: 'cand-9', started_at: 't2' } } }
    await noteMorningExtraFailed(service(), 'item-1', 'video_carousel', 'The kept video could not be read back.')
    expect(readAcceptedVideoCarousel(s.item!.material)?.note).toBe('The video carousel could not be made: The kept video could not be read back.')
    // ENG-1215 — tried again on the carousel's next approval.
    expect(readAcceptedVideoCarousel(s.item!.material)?.started_at).toBeNull()
  })
})

describe('ENG-1233 — a morning slideshow needs at least 3 real photos (Andre, 11 Oct)', () => {
  it('an approved carousel with 1 real photo: not made, nothing spent, and the card says why', async () => {
    s.item = { ...s.item!, material: { slideshow: { accepted_by: 'u', accepted_at: 't', started_at: null } } }
    s.piece = { review_status: 'approved', carousel_copy: { slides: [{ position: 6, kept_photo_url: 'https://img/6.jpg', content: { headline: 'Four decades of Phantom' } }] }, runs: { publisher_id: 'owner-1' } }
    const out = await startAcceptedSlideshow(service(), 'car-1')
    expect(out).toEqual({ started: false, note: 'This carousel has only 1 real photo (a slideshow needs at least 3), so no slideshow was made.' })
    expect(m.dispatch).not.toHaveBeenCalled()
    expect(m.spend).not.toHaveBeenCalled()
    expect(readAcceptedSlideshow(s.item!.material)).toMatchObject({ started_at: null, note: out.note })
  })

  it('a carousel already made with too few photos is not offered one', async () => {
    s.piece = { carousel_copy: { slides: [] } }
    // Both stories point at a made carousel with no photos: no offer at all.
    const svc = service() as unknown as { from: (t: string) => Record<string, unknown> }
    const wrapped = { from: (t: string) => {
      const chain = svc.from(t)
      const then = chain.then as (r: (v: unknown) => unknown) => unknown
      chain.then = (resolve: (v: unknown) => unknown) => then((v: unknown) => resolve(t === 'daily_plan_items'
        ? { data: [{ id: 'item-1', headline: 'Phantom', content_output_id: 'car-1' }, { id: 'item-2', headline: 'Metro opens' }], error: null }
        : v))
      return chain
    } } as never
    expect(await slideshowOffersForPlan(wrapped, 'plan-1', 2)).toEqual([{ item_id: 'item-2', headline: 'Metro opens' }])
  })
})
