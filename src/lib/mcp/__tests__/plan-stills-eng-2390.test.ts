/**
 * ENG-2390: a Reel's stills before its video. plan_ad quotes and makes one 9:16 Flare still per shot
 * through start_image's path; review_stills approves, redoes (quoted first) or stops; start_video refuses
 * a stills plan until it is approved and then opens and ends on still 1.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { planAd, type AdBrief, type AdPlan } from '@/lib/ads/plan-ad'
import { parsePlanStills, type PlanStills, type SavedAdPlan } from '@/lib/ads/saved-ad-plan'
import type { MediaLinkResult } from '@/lib/mcp/b2c-media-links'
import {
  framesPrompt,
  makePlanStills,
  makeStills,
  planStillsConfirmed,
  planStillsQuoteView,
  preparePlanStills,
  reviewStills,
  STILL_HOLD_CENTS,
  STILL_MODEL,
  stillShotsFromPlan,
  stillsForStart,
  STILLS_AT_ONCE,
  STILLS_FRAMES_ONLY,
  stillsQuoteFor,
  STILLS_FRAMES_STEER,
  STILLS_NEED_BRAND,
  STILLS_NEED_PHOTO,
  STILLS_OWN_IMAGES,
  STILLS_NEXT_WAVE_BEFORE_MS,
  STILLS_NOT_APPROVED,
  STILLS_REEL_ONLY,
  STILLS_STOPPED,
  STILLS_UNREADABLE,
} from '@/lib/mcp/plan-stills'
import { startVideoForBrand } from '@/lib/mcp/start-brand-video'

vi.mock('@/lib/mcp/start-media', () => ({ startImage: vi.fn(), startVideo: vi.fn() }))
// ENG-2435 — a still prompt over the image route's limit is rewritten by the small-job model; here a stand-in, no network.
vi.mock('@/lib/ai/condense-prompt', () => ({ shortenPrompt: vi.fn(async (text: string, max: number) => text.slice(0, max)) }))
vi.mock('@/lib/ai/media-request-claim', () => ({ lookupMediaIdempotency: vi.fn(async () => null) }))

const USER = '11111111-1111-4111-8111-111111111111'
const PHOTO = '22222222-2222-4222-8222-222222222222'
const PLAN = '33333333-3333-4333-8333-333333333333'
const BRAND = '44444444-4444-4444-8444-444444444444'
const service = {} as SupabaseClient
const imageId = (shot: number) => `aaaaaaaa-aaaa-4aaa-8aaa-00000000000${shot}`

const REEL: AdBrief = {
  mode: 'reel',
  template: 'presenter',
  product: 'Glow Serum',
  goal: 'awareness',
  durationSec: 15,
  productImage: true,
  productPhotoId: PHOTO,
  shots: [
    { startSec: 0, endSec: 3, action: 'Hand holds the serum bottle up to the window light', camera: 'close-up', onScreen: 'Morning glow', image: 'product' },
    { startSec: 3, endSec: 6, action: 'One drop falls onto the fingertip', camera: 'macro', onScreen: 'One drop' },
    { startSec: 6, endSec: 9, action: 'Fingertip spreads the drop on the cheek', camera: 'medium close-up', onScreen: 'Spread it' },
    { startSec: 9, endSec: 12, action: 'Serum bottle set down on a marble counter', camera: 'tabletop', onScreen: 'Done', image: 'product' },
  ],
}

function reelPlan(brief: AdBrief = REEL): AdPlan {
  const result = planAd(brief)
  if (!result.ok || result.plan.medium !== 'video') throw new Error('plan failed')
  return result.plan
}

function stills(over: Partial<PlanStills> = {}): PlanStills {
  return {
    status: 'waiting',
    round: 1,
    photoId: PHOTO,
    items: [1, 2, 3, 4].map((shot) => ({ shot, startSec: shot, endSec: shot + 1, prompt: `still ${shot}`, imageId: imageId(shot), status: 'made' as const })),
    ...over,
  }
}

function saved(withStills: SavedAdPlan['stills']): SavedAdPlan {
  return { id: PLAN, workspaceId: null, brief: { product: 'Glow Serum' }, plan: reelPlan(), prompts: { plan: 'p', enhanced: null }, stills: withStills }
}

function madeImage(id: string): MediaLinkResult {
  return { text: 'Started.', item: { id, type: 'image', status: 'completed', title: 't' } as never }
}

describe('still prompts from a Reel plan', () => {
  it('gives one still per shot before the loop, without the video-only words', () => {
    const shots = stillShotsFromPlan(reelPlan())
    expect(shots?.map((shot) => [shot.shot, shot.startSec, shot.endSec])).toEqual([[1, 0, 3.5], [2, 3.5, 7], [3, 7, 10.5], [4, 10.5, 14]])
    const first = shots![0].prompt
    expect(first).toContain('vertical 9:16: the frame of shot 1 of 4')
    expect(first).toContain('This frame: Shot 1: Close-up. Hand holds the serum bottle up to the window light.')
    expect(first).toContain('The product (Glow Serum) is the one in the reference photo.')
    for (const shot of shots!) {
      expect(shot.prompt).not.toMatch(/They say|@Image|exactly 15 seconds|Something changes every/)
      expect(shot.prompt).toContain('No captions, subtitles or added text in the picture.')
    }
    expect(shots![1].prompt).toContain('One drop falls onto the fingertip')
  })

  it('reads a template Reel too, and refuses an ad plan', () => {
    const texture = reelPlan({ mode: 'reel', template: 'texture', product: 'Glow Serum', goal: 'awareness', productImage: true, productPhotoId: PHOTO })
    expect(stillShotsFromPlan(texture)).toHaveLength(texture.beats.length - 1)
    const ad = planAd({ template: 'reveal', product: 'Glow Serum', goal: 'sales' })
    if (!ad.ok || ad.plan.medium !== 'video') throw new Error('ad plan failed')
    expect(stillShotsFromPlan(ad.plan)).toBeNull()
  })
})

describe('plan_ad stills quote', () => {
  it('needs a Reel and the brand\'s product photo, and quotes Flare\'s hold per still', () => {
    const plan = reelPlan()
    expect(preparePlanStills(USER, plan, { mode: 'reel' })).toEqual({ ok: false, text: STILLS_NEED_BRAND })
    expect(preparePlanStills(USER, plan, { mode: 'reel' }, BRAND)).toEqual({ ok: false, text: STILLS_NEED_PHOTO })
    expect(preparePlanStills(USER, plan, { mode: 'reel', productPhotoId: PHOTO }, BRAND, { personImage: true })).toEqual({ ok: false, text: STILLS_OWN_IMAGES })
    expect(preparePlanStills(USER, plan, { productPhotoId: PHOTO }, BRAND)).toEqual({ ok: false, text: STILLS_REEL_ONLY })
    const ready = preparePlanStills(USER, plan, { mode: 'reel', productPhotoId: PHOTO }, BRAND)
    if (!ready.ok) throw new Error(ready.text)
    expect(ready.prepared.quote).toMatchObject({ count: 4, holdCents: 4 * STILL_HOLD_CENTS })
    expect(STILL_HOLD_CENTS).toBe(27)
    // The same plan always gives the same reference, so a repeated yes matches.
    const again = preparePlanStills(USER, plan, { mode: 'reel', productPhotoId: PHOTO }, BRAND)
    expect(again.ok && again.prepared.quote.ref).toBe(ready.prepared.quote.ref)
    expect(planStillsConfirmed(ready.prepared, { stillsQuoteRef: ready.prepared.quote.ref, confirmedStillsCents: 108 })).toBe(true)
    expect(planStillsConfirmed(ready.prepared, { stillsQuoteRef: ready.prepared.quote.ref, confirmedStillsCents: 100 })).toBe(false)
    expect(planStillsConfirmed(ready.prepared, { confirmedStillsCents: 108 })).toBe(false)
    const view = planStillsQuoteView(ready.prepared, { confirmedStillsCents: 100 })
    expect(view).toMatchObject({ status: 'quote', count: 4, usageCents: 108, stillsQuoteRef: ready.prepared.quote.ref })
    expect(String(view.note)).toContain('That yes was for another stills quote, so nothing was charged.')
    expect(String(view.note)).toContain('No planId is given until the stills are made')
  })
})

describe('the quote for a yes, given the plans already kept for the brief', () => {
  const ready = preparePlanStills(USER, reelPlan(), { mode: 'reel', productPhotoId: PHOTO }, BRAND)
  if (!ready.ok) throw new Error(ready.text)
  const base = ready.prepared

  it('keeps the brief\'s reference when nothing is kept, or a waiting or approved plan is', () => {
    expect(stillsQuoteFor(base, null).quote.ref).toBe(base.baseRef)
    expect(stillsQuoteFor(base, { id: PLAN, stills: stills({ quoteRef: base.baseRef }) }).quote.ref).toBe(base.baseRef)
    expect(stillsQuoteFor(base, { id: PLAN, stills: stills({ status: 'approved', quoteRef: 'abcdefabcdefabcd' }) }).quote.ref).toBe('abcdefabcdefabcd')
  })

  it('starts over after a stop: a new reference, so new retry keys and new stills', () => {
    const after = stillsQuoteFor(base, { id: PLAN, stills: stills({ status: 'stopped', quoteRef: base.baseRef }) })
    expect(after.quote.ref).not.toBe(base.baseRef)
    expect(after.quote.ref).toMatch(/^[0-9a-f]{16}$/)
    expect(after.baseRef).toBe(base.baseRef)
    expect(after.quote.holdCents).toBe(base.quote.holdCents)
  })
})

describe('making stills', () => {
  it('makes each still through start_image: Flare, 9:16, medium, from the product photo, with its own retry key', async () => {
    const start = vi.fn(async (_publisher: string, input: unknown) => madeImage(imageId(Number(String((input as { idempotencyKey: string }).idempotencyKey).slice(-1)))))
    const ready = preparePlanStills(USER, reelPlan(), { mode: 'reel', productPhotoId: PHOTO }, BRAND)
    if (!ready.ok) throw new Error(ready.text)
    const made = await makePlanStills(USER, ready.prepared, { start })
    expect(start).toHaveBeenCalledTimes(4)
    expect(start.mock.calls[0][1]).toMatchObject({
      model: STILL_MODEL,
      shape: '9:16',
      quality: 'medium',
      count: 1,
      references: [{ id: PHOTO }],
      idempotencyKey: `reel-still-${ready.prepared.quote.ref}-1`,
    })
    expect(made.stills).toMatchObject({ status: 'waiting', round: 1, photoId: PHOTO, quoteRef: ready.prepared.quote.ref, baseRef: ready.prepared.baseRef })
    expect(made.busy).toBe(false)
    expect(made.stills.items.map((still) => [still.shot, still.imageId, still.status])).toEqual([1, 2, 3, 4].map((shot) => [shot, imageId(shot), 'made']))
    expect(made.problems).toEqual([])
  })

  it('keeps a failed still (refunded by the image route) and a refused one (never charged) apart', async () => {
    const shots = [1, 2].map((shot) => ({ shot, startSec: 0, endSec: 1, prompt: `p${shot}` }))
    const start = vi.fn()
      .mockResolvedValueOnce({ text: 'The image failed.', item: { id: imageId(1), type: 'image', status: 'failed', title: 't' } })
      .mockResolvedValueOnce({ text: 'You already have 4 images being generated.', error: true })
    const made = await makeStills(USER, PHOTO, shots, (shot) => `k-${shot}`, { start })
    expect(made.stills.map((still) => [still.imageId, still.status])).toEqual([[imageId(1), 'failed'], [null, 'not_made']])
    expect(made.problems).toEqual([
      'Shot 1: The still failed and its usage comes back.',
      'Shot 2: You already have 4 images being generated.',
    ])
  })

  it('a still an earlier call is still making is busy, not unmade: it was charged there, and nothing is charged here', async () => {
    const start = vi.fn(async () => ({ text: 'This image is already starting.', error: true }))
    const made = await makeStills(USER, PHOTO, [{ shot: 1, startSec: 0, endSec: 1, prompt: 'p' }], () => 'k-1', { start })
    expect(made.busy).toBe(true)
    expect(made.stills[0]).toMatchObject({ status: 'processing', imageId: null })
    expect(made.problems).toEqual([])
  })

  it('counts the second-wave cut-off from the request\'s own start', async () => {
    const shots = [1, 2, 3, 4, 5].map((shot) => ({ shot, startSec: 0, endSec: 1, prompt: `p${shot}` }))
    const start = vi.fn(async () => madeImage(imageId(1)))
    const made = await makeStills(USER, PHOTO, shots, (shot) => `k-${shot}`, { start, now: () => 60_000, startedAt: 60_000 - STILLS_NEXT_WAVE_BEFORE_MS - 1 })
    expect(start).toHaveBeenCalledTimes(STILLS_AT_ONCE)
    expect(made.stills[4].status).toBe('not_made')
  })

  it(`makes ${STILLS_AT_ONCE} at a time, and leaves the rest unmade and unpaid when the first wave ran long`, async () => {
    const shots = [1, 2, 3, 4, 5, 6].map((shot) => ({ shot, startSec: 0, endSec: 1, prompt: `p${shot}` }))
    let clock = 0
    const start = vi.fn(async () => {
      clock = STILLS_NEXT_WAVE_BEFORE_MS + 1
      return madeImage(imageId(1))
    })
    const made = await makeStills(USER, PHOTO, shots, (shot) => `k-${shot}`, { start, now: () => clock })
    expect(start).toHaveBeenCalledTimes(STILLS_AT_ONCE)
    expect(made.stills.slice(STILLS_AT_ONCE).map((still) => still.status)).toEqual(['not_made', 'not_made'])
    expect(made.problems[0]).toBe('Shot 5: not made in time, so nothing was charged for it. Redo it with review_stills.')
  })
})

describe('start_video and a stills plan', () => {
  const video = { prompt: '@Image 1 (Glow Serum) supplies the product. 0-3s: Shot 1. Uses @Image 1. Hold it.' }

  it('renders a plan with no stills as before', () => {
    expect(stillsForStart(saved(null), video)).toEqual({ kind: 'none' })
  })

  it('refuses waiting, stopped and unreadable stills', () => {
    expect(stillsForStart(saved(stills()), video)).toEqual({ kind: 'refuse', text: STILLS_NOT_APPROVED })
    expect(stillsForStart(saved(stills({ status: 'stopped' })), video)).toEqual({ kind: 'refuse', text: STILLS_STOPPED })
    expect(stillsForStart(saved('unreadable'), video)).toEqual({ kind: 'refuse', text: STILLS_UNREADABLE })
  })

  it('opens and ends an approved plan on still 1, and points the prompt at it', () => {
    const out = stillsForStart(saved(stills({ status: 'approved' })), video)
    if (out.kind !== 'render') throw new Error(out.kind)
    expect(out.video.references).toEqual([{ id: imageId(1), role: 'first_frame' }, { id: imageId(1), role: 'last_frame' }])
    expect(out.video.prompt).not.toContain('@Image')
    expect(out.video.prompt).toContain('The product (Glow Serum) is the one in the first frame.')
    expect(out.video.prompt).toContain('ends on that same picture')
  })

  it('takes the frames review_stills gave, and refuses anything else attached', () => {
    const approved = saved(stills({ status: 'approved' }))
    const frames = [{ id: imageId(1), role: 'last_frame' as const }, { id: imageId(1), role: 'first_frame' as const }]
    expect(stillsForStart(approved, { ...video, references: frames }).kind).toBe('render')
    expect(stillsForStart(approved, { ...video, references: [{ id: PHOTO, role: 'reference_image' }] })).toEqual({ kind: 'refuse', text: STILLS_FRAMES_ONLY })
    expect(stillsForStart(approved, { ...video, photoToken: 'x'.repeat(30) })).toEqual({ kind: 'refuse', text: STILLS_FRAMES_ONLY })
    expect(stillsForStart(approved, { ...video, referenceChoice: 2 })).toEqual({ kind: 'refuse', text: STILLS_FRAMES_ONLY })
  })

  it('steers the video with the notes from a redo', () => {
    const noted = stills({ status: 'approved', items: stills().items.map((still) => (still.shot === 3 ? { ...still, note: 'Bigger bottle' } : still)) })
    expect(framesPrompt('p', noted)).toContain('Change from the plan: Shot 3 (3-4s): Bigger bottle')
    expect(framesPrompt('p', noted)).toContain('each shot follows the timeline above')
  })

  it('never takes the prompt past the model\'s limit: notes go first, then the steer', () => {
    const noted = stills({ status: 'approved', items: stills().items.map((still) => ({ ...still, note: 'n'.repeat(200) })) })
    const prompt = 'p'.repeat(4600)
    const out = framesPrompt(prompt, noted, 5000)
    expect(out.length).toBeLessThanOrEqual(5000)
    expect(out).toContain(STILLS_FRAMES_STEER)
    expect(framesPrompt('p'.repeat(4950), noted, 5000)).toBe('p'.repeat(4950))
    const approved = stillsForStart(saved(noted), { prompt, model: 'seedance-2-5' })
    expect(approved.kind === 'render' && approved.video.prompt.length).toBeLessThanOrEqual(5000)
  })

  it('start_video refuses an unapproved plan before any quote or charge, and starts an approved one from its stills', async () => {
    const start = vi.fn(async () => ({ text: 'Video started.', item: { id: imageId(9), type: 'video' as const, status: 'processing', title: 'p' } }))
    const deps = {
      choose: vi.fn(async () => ({ ok: true as const, workspaceId: null, name: null })),
      pick: vi.fn(async () => ({ kind: 'own' as const })),
      start,
      saveCaptions: vi.fn(async () => undefined),
    } as never
    const waiting = await startVideoForBrand(service, USER, { ...video, planId: PLAN, library: true }, { ...(deps as object), loadPlan: vi.fn(async () => saved(stills())) } as never)
    expect(waiting).toEqual({ text: STILLS_NOT_APPROVED, error: true })
    expect(start).not.toHaveBeenCalled()

    const approved = await startVideoForBrand(service, USER, { ...video, planId: PLAN, library: true }, { ...(deps as object), loadPlan: vi.fn(async () => saved(stills({ status: 'approved' }))) } as never)
    expect(start).toHaveBeenCalledTimes(1)
    const sent = (start.mock.calls[0] as unknown[])[1] as { references: unknown; prompt: string; negativePrompt: string }
    expect(sent.references).toEqual([{ id: imageId(1), role: 'first_frame' }, { id: imageId(1), role: 'last_frame' }])
    expect(sent.prompt).not.toContain('@Image')
    expect(sent.negativePrompt).toBeTruthy()
    expect(approved.text).toContain('Stills: the video opens on still 1 and ends on still 1 again')
  })
})

describe('review_stills', () => {
  function run(state: SavedAdPlan['stills'], input: Parameters<typeof reviewStills>[2], over: Partial<NonNullable<Parameters<typeof reviewStills>[3]>> = {}) {
    const update = vi.fn(async () => true)
    const deps = {
      load: vi.fn(async () => saved(state)),
      update,
      readImages: vi.fn(async (ids: string[]) => ids.map((id) => ({ id, status: 'completed', deleted_at: null, storage_path: `${USER}/${id}.png` }))),
      sizeOf: vi.fn(async () => ({ width: 864, height: 1536 })),
      start: vi.fn(async (_publisher: string, input: { idempotencyKey?: string }) => madeImage(imageId(Number(String(input.idempotencyKey).slice(-1))))),
      ...over,
    }
    return { deps, update, result: reviewStills(service, USER, input, deps as never) }
  }

  it('refuses a plan that is not this person\'s, or has no stills', async () => {
    const missing = await reviewStills(service, USER, { planId: PLAN, action: 'approve' }, { load: vi.fn(async () => null) })
    expect(missing.error).toBe(true)
    expect(missing.text).toContain('That plan was not found')
    expect((await run(null, { planId: PLAN, action: 'approve' }).result).text).toContain('This plan has no stills.')
  })

  it('approves only when every still is made, kept and 9:16', async () => {
    const ok = run(stills(), { planId: PLAN, action: 'approve' })
    const result = await ok.result
    expect(result.error).toBeUndefined()
    expect(ok.update).toHaveBeenCalledWith(service, USER, PLAN, 1, expect.objectContaining({ status: 'approved', round: 1 }))
    expect(result.text).toContain(`"id":"${imageId(1)}","role":"first_frame"`)

    const wrongShape = run(stills(), { planId: PLAN, action: 'approve' }, { sizeOf: vi.fn(async () => ({ width: 1024, height: 1536 })) })
    const shape = await wrongShape.result
    expect(shape.error).toBe(true)
    expect(shape.text).toContain('Shot 1: the still is 1024×1536, not 9:16')
    expect(wrongShape.update).not.toHaveBeenCalled()

    const unread = run(stills(), { planId: PLAN, action: 'approve' }, { sizeOf: vi.fn(async () => null) })
    expect((await unread.result).text).toContain('could not be read just now')

    // Only still 1 goes into the video, so a failed later still is named and does not block.
    const failed = run(stills(), { planId: PLAN, action: 'approve' }, {
      readImages: vi.fn(async (ids: string[]) => ids.map((id, index) => ({ id, status: index === 1 ? 'failed' : 'completed', deleted_at: null, storage_path: 'x' }))),
    })
    const passed = await failed.result
    expect(passed.error).toBeUndefined()
    expect(passed.text).toContain('Shot 2: the still failed, so the video follows its words alone.')
    const firstFailed = run(stills(), { planId: PLAN, action: 'approve' }, {
      readImages: vi.fn(async (ids: string[]) => ids.map((id, index) => ({ id, status: index === 0 ? 'failed' : 'completed', deleted_at: null, storage_path: 'x' }))),
    })
    expect((await firstFailed.result).text).toContain("Shot 1: the still failed. It is the video's first and last frame, so redo it.")
    const stillMaking = run(stills(), { planId: PLAN, action: 'approve' }, {
      readImages: vi.fn(async (ids: string[]) => ids.map((id, index) => ({ id, status: index === 2 ? 'processing' : 'completed', deleted_at: null, storage_path: 'x' }))),
    })
    expect((await stillMaking.result).text).toContain('Shot 3: still being made.')
  })

  it('an approved record shows its checked stills as made', async () => {
    const processing = stills({ items: stills().items.map((still) => ({ ...still, status: 'processing' as const })) })
    const ok = run(processing, { planId: PLAN, action: 'approve' })
    await ok.result
    const written = (ok.update.mock.calls[0] as unknown[])[4] as PlanStills
    expect(written.items.map((still) => still.status)).toEqual(['made', 'made', 'made', 'made'])
  })

  it('stops a plan for good: only the stills were charged', async () => {
    const stop = run(stills(), { planId: PLAN, action: 'stop' })
    expect((await stop.result).text).toContain('Stopped. No video will be made from this plan, and only the stills were charged.')
    expect(stop.update).toHaveBeenCalledWith(service, USER, PLAN, 1, expect.objectContaining({ status: 'stopped' }))
    const after = run(stills({ status: 'stopped' }), { planId: PLAN, action: 'approve' })
    expect((await after.result).error).toBe(true)
  })

  it('quotes a redo first, then makes only the chosen stills with the note', async () => {
    const quote = run(stills(), { planId: PLAN, action: 'redo', shots: [3, 1], note: 'Bigger bottle' })
    const quoted = await quote.result
    expect(quote.deps.start).not.toHaveBeenCalled()
    expect(quote.update).not.toHaveBeenCalled()
    expect(quoted.text).toContain(`confirmedUsageCents: ${2 * STILL_HOLD_CENTS}`)
    const ref = /stillsQuoteRef: ([0-9a-f]{16})/.exec(quoted.text)?.[1]
    expect(ref).toBeTruthy()

    const yes = run(stills(), { planId: PLAN, action: 'redo', shots: [3, 1], note: 'Bigger bottle', stillsQuoteRef: ref, confirmedUsageCents: 2 * STILL_HOLD_CENTS })
    const done = await yes.result
    expect(done.error).toBeUndefined()
    expect(yes.deps.start).toHaveBeenCalledTimes(2)
    const firstCall = (yes.deps.start as ReturnType<typeof vi.fn>).mock.calls[0][1] as { prompt: string; idempotencyKey: string }
    expect(firstCall.prompt).toBe('still 1 Change from the last try: Bigger bottle')
    expect(firstCall.idempotencyKey).toBe(`reel-still-${ref}-1`)
    const next = (yes.update.mock.calls[0] as unknown[])[4] as PlanStills
    expect(next.round).toBe(2)
    expect(next.items.map((still) => still.note ?? null)).toEqual(['Bigger bottle', null, 'Bigger bottle', null])
  })

  it('a redo with no new note keeps each still\'s last note, and a busy redo saves nothing', async () => {
    const noted = stills({ items: stills().items.map((still) => (still.shot === 2 ? { ...still, prompt: 'still 2 Change from the last try: brighter', note: 'brighter' } : still)) })
    const quote = await run(noted, { planId: PLAN, action: 'redo', shots: [2] }).result
    const ref = /stillsQuoteRef: ([0-9a-f]{16})/.exec(quote.text)?.[1]
    const yes = run(noted, { planId: PLAN, action: 'redo', shots: [2], stillsQuoteRef: ref, confirmedUsageCents: STILL_HOLD_CENTS })
    await yes.result
    const next = (yes.update.mock.calls[0] as unknown[])[4] as PlanStills
    expect(next.items[1]).toMatchObject({ note: 'brighter', prompt: 'still 2 Change from the last try: brighter' })

    const quoteOne = await run(stills(), { planId: PLAN, action: 'redo', shots: [1] }).result
    const refOne = /stillsQuoteRef: ([0-9a-f]{16})/.exec(quoteOne.text)?.[1]
    const busyYes = run(stills(), { planId: PLAN, action: 'redo', shots: [1], stillsQuoteRef: refOne, confirmedUsageCents: STILL_HOLD_CENTS }, {
      start: vi.fn(async () => ({ text: 'This image is already starting.', error: true })),
    })
    const busyResult = await busyYes.result
    expect(busyResult.text).toContain('still being made by an earlier call')
    expect(busyYes.update).not.toHaveBeenCalled()
  })

  it('a redo that makes nothing new keeps the plan\'s stills, and a failed redo keeps the still before', async () => {
    const quote = await run(stills(), { planId: PLAN, action: 'redo', shots: [1, 2] }).result
    const ref = /stillsQuoteRef: ([0-9a-f]{16})/.exec(quote.text)?.[1]
    const refused = run(stills(), { planId: PLAN, action: 'redo', shots: [1, 2], stillsQuoteRef: ref, confirmedUsageCents: 2 * STILL_HOLD_CENTS }, {
      start: vi.fn(async () => ({ text: 'Not enough usage.', error: true })),
    })
    const none = await refused.result
    expect(none.error).toBe(true)
    expect(none.text).toContain('No new stills were made, so the plan keeps the ones it had.')
    expect(refused.update).not.toHaveBeenCalled()

    const mixed = run(stills(), { planId: PLAN, action: 'redo', shots: [1, 2], stillsQuoteRef: ref, confirmedUsageCents: 2 * STILL_HOLD_CENTS }, {
      start: vi.fn()
        .mockResolvedValueOnce({ text: 'The image failed.', item: { id: imageId(8), type: 'image', status: 'failed', title: 't' } })
        .mockResolvedValueOnce(madeImage(imageId(9))),
    })
    await mixed.result
    const next = (mixed.update.mock.calls[0] as unknown[])[4] as PlanStills
    expect(next.items.map((still) => still.imageId)).toEqual([imageId(1), imageId(9), imageId(3), imageId(4)])
  })

  it('a wrong yes on a redo gets a fresh quote and no charge; an unknown shot is refused', async () => {
    const wrong = run(stills(), { planId: PLAN, action: 'redo', stillsQuoteRef: '0123456789abcdef', confirmedUsageCents: 27 })
    expect((await wrong.result).text).toContain('That yes was for another quote, so nothing was charged.')
    expect(wrong.deps.start).not.toHaveBeenCalled()
    const unknown = await run(stills(), { planId: PLAN, action: 'redo', shots: [9] }).result
    expect(unknown.error).toBe(true)
    expect(unknown.text).toContain('there is no shot 9')
  })

  it('approved stills cannot be redone; approving again is free', async () => {
    const redo = run(stills({ status: 'approved' }), { planId: PLAN, action: 'redo' })
    expect((await redo.result).error).toBe(true)
    expect(redo.deps.start).not.toHaveBeenCalled()
    expect((await run(stills({ status: 'approved' }), { planId: PLAN, action: 'approve' }).result).text).toContain('Already approved. No new charge.')
  })

  it('a review that lost the race saves nothing', async () => {
    const lost = run(stills(), { planId: PLAN, action: 'approve' }, { update: vi.fn(async () => false) })
    expect((await lost.result).text).toContain('could not be saved just now')
  })
})

describe('stored stills', () => {
  it('reads what plan_ad keeps and fails closed on anything else', () => {
    expect(parsePlanStills(undefined)).toBeNull()
    expect(parsePlanStills(JSON.parse(JSON.stringify(stills())))).toEqual(stills())
    expect(parsePlanStills({ ...stills(), status: 'maybe' })).toBe('unreadable')
    expect(parsePlanStills({ ...stills(), items: [] })).toBe('unreadable')
    expect(parsePlanStills({ ...stills(), items: [{ shot: 1 }] })).toBe('unreadable')
  })
})
