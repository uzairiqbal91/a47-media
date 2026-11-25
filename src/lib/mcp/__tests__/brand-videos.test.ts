/**
 * ENG-2136: chat videos for a brand — start_video's brand choice, filing after the start, moving videos
 * already in the library, and the photo card carrying the brand (or saving only).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import {
  BOTH_BRAND_AND_LIBRARY,
  cardTitle,
  chooseVideoBrand,
  fileVideosUnderBrand,
  videoBrandLockedText,
  type BrandVideoDeps,
} from '@/lib/mcp/brand-videos'
import { startVideoForBrand } from '@/lib/mcp/start-brand-video'
import { AD_NEVER_PROMPT } from '@/lib/ads/ad-never-list'
import { AUTO_CHECK_QUEUED_ONE_NOTE } from '@/lib/ads/auto-check-ad'
import { continueDroppedPhoto } from '@/lib/mcp/chat-photo-continue'
import { generateArgs, readOpening } from '@/lib/mcp/gallery/upload/picker-plan'
import type { AdBrandWorkspace } from '@/lib/mcp/ad-brand-workspace'
import type { BrandPick } from '@/lib/mcp/pick-brand'

vi.mock('@/lib/mcp/start-media', () => ({ startVideo: vi.fn() }))

const USER = '11111111-1111-4111-8111-111111111111'
const BRAND = '22222222-2222-4222-8222-222222222222'
const OTHER = '33333333-3333-4333-8333-333333333333'
const VIDEO = '44444444-4444-4444-8444-444444444444'
const service = {} as SupabaseClient

function deps(over: { choose?: AdBrandWorkspace; pick?: BrandPick } & Partial<BrandVideoDeps> = {}) {
  const choose = vi.fn(async () => over.choose ?? { ok: true as const, workspaceId: BRAND, name: 'Everflask' })
  const pick = vi.fn(async () => over.pick ?? { kind: 'own' as const })
  const file = over.file ?? vi.fn(async () => undefined)
  return { choose, pick, file } as unknown as Required<BrandVideoDeps> & {
    choose: ReturnType<typeof vi.fn>
    pick: ReturnType<typeof vi.fn>
    file: ReturnType<typeof vi.fn>
  }
}

describe('chooseVideoBrand', () => {
  it('uses a named brand the caller may use', async () => {
    const d = deps()
    expect(await chooseVideoBrand(service, USER, { workspaceId: BRAND }, d)).toEqual({ ok: true, workspaceId: BRAND, name: 'Everflask' })
    expect(d.choose).toHaveBeenCalledWith(service, USER, BRAND)
    expect(d.pick).not.toHaveBeenCalled()
  })

  it('refuses a locked brand with video wording, and a brand plus library', async () => {
    const d = deps({ choose: { ok: false, text: 'ads text', isError: false, reason: 'locked', name: 'Everflask' } })
    expect(await chooseVideoBrand(service, USER, { workspaceId: BRAND }, d)).toEqual({ ok: false, text: videoBrandLockedText('Everflask'), isError: false })
    expect(await chooseVideoBrand(service, USER, { workspaceId: BRAND, library: true }, d)).toEqual({ ok: false, text: BOTH_BRAND_AND_LIBRARY, isError: false })
  })

  it('their own personal workspace, once retired, means the library', async () => {
    const d = deps({ choose: { ok: false, text: 'call add_brand', isError: false, reason: 'ask' } })
    expect(await chooseVideoBrand(service, USER, { workspaceId: BRAND }, d)).toEqual({ ok: true, workspaceId: null, name: null })
  })

  it('library: true keeps the video in the library without reading brands', async () => {
    const d = deps()
    expect(await chooseVideoBrand(service, USER, { library: true }, d)).toEqual({ ok: true, workspaceId: null, name: null })
    expect(d.pick).not.toHaveBeenCalled()
  })

  it('with none named: own brand and no brand stay in the library; one brand is used; several ask', async () => {
    expect(await chooseVideoBrand(service, USER, {}, deps({ pick: { kind: 'own' } }))).toMatchObject({ ok: true, workspaceId: null })
    expect(await chooseVideoBrand(service, USER, {}, deps({ pick: { kind: 'ask', text: 'add a brand' } }))).toMatchObject({ ok: true, workspaceId: null })
    expect(await chooseVideoBrand(service, USER, {}, deps({ pick: { kind: 'brand', workspaceId: BRAND, name: 'Everflask' } })))
      .toEqual({ ok: true, workspaceId: BRAND, name: 'Everflask' })
    const asked = await chooseVideoBrand(service, USER, {}, deps({ pick: { kind: 'ask', text: 'Which brand is this for?', several: true } }))
    expect(asked).toMatchObject({ ok: false, isError: false })
    expect(asked.ok ? '' : asked.text).toContain('library: true')
  })

  it('an only brand that is not set up keeps the video in the library and says so', async () => {
    const d = deps({
      pick: { kind: 'brand', workspaceId: BRAND, name: 'Everflask' },
      choose: { ok: false, text: 'x', isError: false, reason: 'locked', name: 'Everflask' },
    })
    expect(await chooseVideoBrand(service, USER, {}, d)).toEqual({
      ok: true, workspaceId: null, name: null, note: 'Everflask is not set up yet, so this video stays in your library.',
    })
  })
})

describe('startVideoForBrand', () => {
  const started = { text: 'Video started.', item: { id: VIDEO, type: 'video' as const, status: 'processing', title: 'p' } }

  const PLAN = '55555555-5555-4555-8555-555555555555'
  const savedPlan = {
    id: PLAN,
    workspaceId: BRAND,
    brief: { product: 'Everflask', offer: '2 for 1 this week' },
    plan: {
      medium: 'video',
      prompt: 'p',
      beats: [
        { startSec: 0, endSec: 3, job: 'hook', onScreen: 'Cold for 24 hours' },
        { startSec: 12, endSec: 15, job: 'cta', onScreen: 'Shop now' },
      ],
      captionStyle: 'headline',
      hookCaptionStyle: 'word-by-word',
      captionAnchor: 'upper',
    },
    prompts: { plan: 'p', enhanced: null },
  } as never

  it('ENG-2007 part 2: a planId that is not this person\'s plan is refused before any start', async () => {
    const start = vi.fn()
    const loadPlan = vi.fn(async () => null)
    const result = await startVideoForBrand(service, USER, { prompt: 'A bottle', workspaceId: BRAND, planId: PLAN }, { ...deps(), start, loadPlan })
    expect(loadPlan).toHaveBeenCalledWith(service, USER, PLAN)
    expect(start).not.toHaveBeenCalled()
    expect(result.error).toBe(true)
    expect(result.text).toContain('That plan was not found')
  })

  it('ENG-2007 part 2: starts without planId, then saves the plan\'s captions, end card and plan id', async () => {
    const start = vi.fn(async () => started)
    const saveCaptions = vi.fn(async () => undefined)
    const result = await startVideoForBrand(
      service,
      USER,
      { prompt: 'A bottle', workspaceId: BRAND, planId: PLAN },
      { ...deps(), start, filedBrand: vi.fn(async () => null), loadPlan: vi.fn(async () => savedPlan), saveCaptions },
    )
    expect(start).toHaveBeenCalledWith(USER, { prompt: 'A bottle', negativePrompt: AD_NEVER_PROMPT })
    expect(saveCaptions).toHaveBeenCalledWith(
      service,
      USER,
      VIDEO,
      [
        { role: 'hook', startSec: 0, endSec: 3, text: 'Cold for 24 hours' },
        { role: 'cta', startSec: 12, endSec: 15, text: 'Shop now' },
      ],
      { captionStyle: 'headline', hookCaptionStyle: 'word-by-word', placement: 'upper' },
      { endCard: { product: 'Everflask', offer: '2 for 1 this week' }, adPlanId: PLAN },
    )
    expect(result.text).toMatch(/^Brand: Everflask\./)
  })

  it('ENG-2268: a video from an ad plan carries the never list, with the caller\'s own negatives after it', async () => {
    const start = vi.fn(async () => started)
    await startVideoForBrand(
      service,
      USER,
      { prompt: 'A bottle', workspaceId: BRAND, planId: PLAN, negativePrompt: 'flicker, a red cap' },
      { ...deps(), start, filedBrand: vi.fn(async () => null), loadPlan: vi.fn(async () => savedPlan), saveCaptions: vi.fn(async () => undefined) },
    )
    expect(start).toHaveBeenCalledWith(USER, { prompt: 'A bottle', negativePrompt: `${AD_NEVER_PROMPT}, a red cap` })
  })

  it('ENG-2268: a video without an ad plan is sent as asked, with no never list added', async () => {
    const start = vi.fn(async () => started)
    await startVideoForBrand(service, USER, { prompt: 'A bottle', workspaceId: BRAND }, { ...deps(), start, filedBrand: vi.fn(async () => null) })
    expect(start).toHaveBeenCalledWith(USER, { prompt: 'A bottle' })
  })

  it('ENG-2007 part 2: a Reel plan is saved with no end card', async () => {
    const saveCaptions = vi.fn(async () => undefined)
    const reelPlan = { ...(savedPlan as object), plan: { ...(savedPlan as { plan: object }).plan, mode: 'reel' } } as never
    await startVideoForBrand(
      service,
      USER,
      { prompt: 'A bottle', workspaceId: BRAND, planId: PLAN },
      { ...deps(), start: vi.fn(async () => started), filedBrand: vi.fn(async () => null), loadPlan: vi.fn(async () => reelPlan), saveCaptions },
    )
    expect((saveCaptions.mock.calls[0] as unknown[])[5]).toEqual({ endCard: undefined, adPlanId: PLAN, noEndCard: true })
  })

  it('ENG-2007 part 2: a quote saves no captions, and a failed caption save is said', async () => {
    const saveCaptions = vi.fn(async () => undefined)
    const loadPlan = vi.fn(async () => savedPlan)
    const quote = vi.fn(async () => ({ text: 'This would use $1.20. confirmedUsageCents: 120' }))
    await startVideoForBrand(service, USER, { prompt: 'A bottle', workspaceId: BRAND, planId: PLAN }, { ...deps(), start: quote, loadPlan, saveCaptions })
    expect(saveCaptions).not.toHaveBeenCalled()

    const failing = vi.fn(async () => { throw new Error('boom') })
    const result = await startVideoForBrand(
      service,
      USER,
      { prompt: 'A bottle', library: true, planId: PLAN },
      { ...deps(), start: vi.fn(async () => started), loadPlan, saveCaptions: failing },
    )
    expect(result.error).toBeUndefined()
    expect(result.text).toContain('could not be saved on this video')
  })

  it('ENG-2007 part 2: a plan made for one brand is refused for another brand before any start', async () => {
    const start = vi.fn()
    const saveCaptions = vi.fn()
    const result = await startVideoForBrand(
      service,
      USER,
      { prompt: 'A bottle', workspaceId: OTHER, planId: PLAN },
      {
        ...deps({ choose: { ok: true, workspaceId: OTHER, name: 'Other brand' } as AdBrandWorkspace }),
        start,
        loadPlan: vi.fn(async () => savedPlan),
        saveCaptions,
      },
    )
    expect(start).not.toHaveBeenCalled()
    expect(saveCaptions).not.toHaveBeenCalled()
    expect(result.error).toBe(true)
    expect(result.text).toContain('made for another brand')
  })

  describe('ENG-2349: the automatic check on a plan_ad → start_video ad', () => {
    const planned = { prompt: 'A bottle', workspaceId: BRAND, planId: PLAN, confirmedUsageCents: 1200, idempotencyKey: 'retry-key-1' }
    const run = (input: Parameters<typeof startVideoForBrand>[2], over: Record<string, unknown> = {}) => {
      const queueCheck = vi.fn(async () => true)
      const promise = startVideoForBrand(service, USER, input, {
        ...deps(),
        start: vi.fn(async () => started),
        filedBrand: vi.fn(async () => null),
        loadPlan: vi.fn(async () => savedPlan),
        saveCaptions: vi.fn(async () => undefined),
        checkMode: 'check',
        queueCheck,
        ...over,
      })
      return { promise, queueCheck }
    }

    it('a planId and a brand queue one check, with the exact start input and the plan\'s captions, and the reply says so', async () => {
      const { promise, queueCheck } = run(planned)
      const result = await promise
      expect(queueCheck).toHaveBeenCalledTimes(1)
      expect(queueCheck).toHaveBeenCalledWith(service, {
        generationId: VIDEO,
        publisherId: USER,
        // The charge and the retry key never go into a remake's input.
        startInput: { prompt: 'A bottle', negativePrompt: AD_NEVER_PROMPT },
        beats: [
          { role: 'hook', startSec: 0, endSec: 3, text: 'Cold for 24 hours' },
          { role: 'cta', startSec: 12, endSec: 15, text: 'Shop now' },
        ],
      })
      expect(result.text).toMatch(/^Brand: Everflask\./)
      expect(result.text).toContain(AUTO_CHECK_QUEUED_ONE_NOTE)
    })

    it('no planId queues nothing and promises nothing', async () => {
      const { promise, queueCheck } = run({ prompt: 'A bottle', workspaceId: BRAND })
      const result = await promise
      expect(queueCheck).not.toHaveBeenCalled()
      expect(result.text).not.toContain('checked automatically')
    })

    it('a planned video kept in the person\'s own library (no brand) queues nothing', async () => {
      const { promise, queueCheck } = run({ prompt: 'A bottle', library: true, planId: PLAN })
      const result = await promise
      expect(queueCheck).not.toHaveBeenCalled()
      expect(result.text).not.toContain('checked automatically')
    })

    it('the off switch queues nothing', async () => {
      const { promise, queueCheck } = run(planned, { checkMode: 'off' })
      expect((await promise).text).not.toContain('checked automatically')
      expect(queueCheck).not.toHaveBeenCalled()
    })

    it('a Reel plan, a quote, a failed filing and a video filed under another brand queue nothing', async () => {
      const reelPlan = { ...(savedPlan as object), plan: { ...(savedPlan as { plan: object }).plan, mode: 'reel' } } as never
      const reel = run(planned, { loadPlan: vi.fn(async () => reelPlan) })
      await reel.promise
      expect(reel.queueCheck).not.toHaveBeenCalled()

      const quote = run(planned, { start: vi.fn(async () => ({ text: 'This would use $12.00. confirmedUsageCents: 1200' })) })
      await quote.promise
      expect(quote.queueCheck).not.toHaveBeenCalled()

      const unfiled = run(planned, { file: vi.fn(async () => { throw new Error('down') }) })
      expect((await unfiled.promise).text).toContain('could not be filed')
      expect(unfiled.queueCheck).not.toHaveBeenCalled()

      const elsewhere = run(planned, { filedBrand: vi.fn(async () => OTHER) })
      await elsewhere.promise
      expect(elsewhere.queueCheck).not.toHaveBeenCalled()
    })

    it('a row that could not be written promises nothing, and the video still stands', async () => {
      const { promise } = run(planned, { queueCheck: vi.fn(async () => false) })
      const result = await promise
      expect(result.error).toBeUndefined()
      expect(result.item?.id).toBe(VIDEO)
      expect(result.text).not.toContain('checked automatically')
    })
  })

  it('asks before any start when there are several brands', async () => {
    const start = vi.fn()
    const d = deps({ pick: { kind: 'ask', text: 'Which brand is this for?', several: true } })
    const result = await startVideoForBrand(service, USER, { prompt: 'A bottle' }, { ...d, start, filedBrand: vi.fn(async () => null) })
    expect(start).not.toHaveBeenCalled()
    expect(result.error).toBeUndefined()
    expect(result.text).toContain('Which brand')
  })

  it('starts without the brand fields, files the video under the brand, and names it', async () => {
    const start = vi.fn(async () => started)
    const d = deps()
    const result = await startVideoForBrand(service, USER, { prompt: 'A  bottle\non a desk', workspaceId: BRAND }, { ...d, start, filedBrand: vi.fn(async () => null) })
    expect(start).toHaveBeenCalledWith(USER, { prompt: 'A  bottle\non a desk' })
    expect(d.file).toHaveBeenCalledWith(service, { publisherId: USER, generationId: VIDEO, workspaceId: BRAND, title: 'A bottle on a desk' })
    expect(result.text).toMatch(/^Brand: Everflask\. It shows on Everflask's Ads page/)
    expect(result.item).toEqual(started.item)
  })

  it('names the brand on a quote and files nothing', async () => {
    const start = vi.fn(async () => ({ text: 'This would use $1.20. confirmedUsageCents: 120' }))
    const d = deps()
    const result = await startVideoForBrand(service, USER, { prompt: 'A bottle', workspaceId: BRAND, model: 'seedance' }, { ...d, start, filedBrand: vi.fn(async () => null) })
    expect(d.file).not.toHaveBeenCalled()
    expect(result.text.startsWith('Brand: Everflask.\nThis would use')).toBe(true)
  })

  it('a video that could not be filed is reported, never a failure', async () => {
    const start = vi.fn(async () => started)
    const d = deps({ file: vi.fn(async () => { throw new Error('boom') }) })
    const result = await startVideoForBrand(service, USER, { prompt: 'A bottle', workspaceId: BRAND }, { ...d, start, filedBrand: vi.fn(async () => null) })
    expect(result.error).toBeUndefined()
    expect(result.text).toContain('could not be filed under it just now')
  })

  it('a replayed video already filed under another brand stays there', async () => {
    const start = vi.fn(async () => started)
    const d = deps()
    const result = await startVideoForBrand(service, USER, { prompt: 'A bottle', workspaceId: BRAND }, { ...d, start, filedBrand: vi.fn(async () => OTHER) })
    expect(d.file).not.toHaveBeenCalled()
    expect(result.text).toMatch(/^This video is already filed under another brand/)
  })

  it('a replayed video already in this brand is filed again (its card opens if missing)', async () => {
    const start = vi.fn(async () => started)
    const d = deps()
    await startVideoForBrand(service, USER, { prompt: 'A bottle', workspaceId: BRAND }, { ...d, start, filedBrand: vi.fn(async () => BRAND) })
    expect(d.file).toHaveBeenCalledTimes(1)
  })

  it('a video for the library is started exactly as before', async () => {
    const start = vi.fn(async () => started)
    const d = deps()
    expect(await startVideoForBrand(service, USER, { prompt: 'A bottle', library: true }, { ...d, start, filedBrand: vi.fn(async () => null) })).toEqual(started)
    expect(d.file).not.toHaveBeenCalled()
  })
})

function videoService(rows: unknown[], error: unknown = null) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    in: vi.fn(async () => ({ data: rows, error })),
  }
  return { client: { from: vi.fn(() => query) } as unknown as SupabaseClient, query }
}

describe('fileVideosUnderBrand', () => {
  const workspace = { id: BRAND, name: 'Everflask', onboarding_status: 'onboarded' }

  it('moves the caller\'s own videos and reports the others', async () => {
    const mine = { id: VIDEO, status: 'completed', prompt: 'POV Reel', client_workspace_id: null }
    const elsewhere = { id: OTHER, status: 'completed', prompt: 'x', client_workspace_id: '55555555-5555-4555-8555-555555555555' }
    const { client, query } = videoService([mine, elsewhere])
    const file = vi.fn(async () => undefined)
    const missing = '66666666-6666-4666-8666-666666666666'
    const result = await fileVideosUnderBrand(client, { userId: USER, workspace, ids: [VIDEO, OTHER, missing] }, { file })
    expect(query.eq).toHaveBeenCalledWith('publisher_id', USER)
    expect(file).toHaveBeenCalledTimes(1)
    expect(file).toHaveBeenCalledWith(client, { publisherId: USER, generationId: VIDEO, workspaceId: BRAND, title: 'POV Reel' })
    expect(result.ok).toBe(true)
    expect(result.text).toContain('Moved 1 video into Everflask.')
    expect(result.text).toContain(`${OTHER} is already filed under another brand`)
    expect(result.text).toContain(`${missing} is not a video in your library.`)
  })

  it('refuses a personal workspace', async () => {
    const { client } = videoService([])
    const file = vi.fn()
    const result = await fileVideosUnderBrand(client, { userId: USER, workspace: { ...workspace, is_personal: true }, ids: [VIDEO] }, { file })
    expect(result.ok).toBe(false)
    expect(result.text).toContain('personal workspace, not a brand')
    expect(file).not.toHaveBeenCalled()
  })

  it('refuses a brand that is not set up, and changes nothing when none could move', async () => {
    const { client } = videoService([])
    const locked = await fileVideosUnderBrand(client, { userId: USER, workspace: { ...workspace, onboarding_status: 'onboarding' }, ids: [VIDEO] })
    expect(locked.ok).toBe(false)
    expect(locked.text).toContain('not set up yet')
    const none = await fileVideosUnderBrand(client, { userId: USER, workspace, ids: [VIDEO] }, { file: vi.fn() })
    expect(none).toMatchObject({ ok: false })
    expect(none.text).toMatch(/Nothing was changed\.$/)
  })
})

describe('photo card', () => {
  it('reads the brand and the save kind from the opening', () => {
    expect(readOpening({ prompt: 'p', kind: 'video', token: 't', workspaceId: BRAND })?.brand).toEqual({ workspaceId: BRAND })
    expect(readOpening({ prompt: 'p', kind: 'video', token: 't', library: true })?.brand).toEqual({ library: true })
    expect(readOpening({ prompt: '', kind: 'save', token: 't' })).toMatchObject({ mode: 'drop', kind: 'save' })
    expect(readOpening({ prompt: 'p', kind: 'save', mode: 'pick' })).toBeNull()
  })

  it('a video and (ENG-2202) an image start carry the brand; a save does not', () => {
    const base = { prompt: 'p', cents: 120, imageId: 'img', photoToken: 'tok', dropped: false, brand: { workspaceId: BRAND } }
    expect(generateArgs({ ...base, kind: 'video' })).toMatchObject({ workspaceId: BRAND, confirmedUsageCents: 120 })
    expect(generateArgs({ ...base, kind: 'image' })).toEqual({ workspaceId: BRAND, prompt: 'p', references: [{ id: 'img' }] })
    expect(generateArgs({ ...base, kind: 'save' })).toBeNull()
  })

  it('a dropped photo keeps the brand on the priced retry', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce({ text: 'confirmedUsageCents: 90', item: null })
      .mockResolvedValueOnce({ text: 'Video started.', item: { id: VIDEO, type: 'video', status: 'processing' } })
    await continueDroppedPhoto({ kind: 'video', prompt: 'p', token: 'tok', brand: { workspaceId: BRAND } }, call)
    expect(call).toHaveBeenNthCalledWith(1, 'start_video', { workspaceId: BRAND, prompt: 'p', photoToken: 'tok' })
    expect(call).toHaveBeenNthCalledWith(2, 'start_video', { workspaceId: BRAND, prompt: 'p', photoToken: 'tok', confirmedUsageCents: 90 })
  })
})

describe('cardTitle', () => {
  it('keeps one short line', () => {
    expect(cardTitle('a'.repeat(200))).toHaveLength(80)
  })
})
