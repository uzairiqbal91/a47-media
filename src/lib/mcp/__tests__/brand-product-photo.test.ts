/**
 * ENG-2259 — a plan_ad → start_video ad sends the brand's product photo as @Image 1, and an ad with no
 * product photo is told so in the quote, before any charge. No price change.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { AD_NEVER_PROMPT } from '@/lib/ads/ad-never-list'
import { planAd, type AdBrief } from '@/lib/ads/plan-ad'
import {
  findBrandProductPhoto,
  NO_PRODUCT_PHOTO,
  planWithBrandProductPhoto,
  PRODUCT_PHOTO_ATTACHED,
  referenceImageIds,
  withPlanProductPhoto,
} from '@/lib/mcp/brand-product-photo'
import { startVideoForBrand } from '@/lib/mcp/start-brand-video'
import type { McpVideoStartInput } from '@/lib/mcp/video-catalog'
import { prepareMcpVideoQuote } from '@/lib/mcp/video-quote'

vi.mock('@/lib/mcp/start-media', () => ({ startVideo: vi.fn() }))

const USER = '11111111-1111-4111-8111-111111111111'
const BRAND = '22222222-2222-4222-8222-222222222222'
const PHOTO = '66666666-6666-4666-8666-666666666666'
const OLDER = '77777777-7777-4777-8777-777777777777'
const PERSON = '88888888-8888-4888-8888-888888888888'
const PLAN = '55555555-5555-4555-8555-555555555555'
const VIDEO = '44444444-4444-4444-8444-444444444444'
const upload = (id: string) => `https://x.supabase.co/storage/v1/object/public/ai_videos/${USER}/uploads/mcp-ref-${id}.jpg`

const brief: AdBrief = { template: 'reveal', product: 'Everflask', goal: 'sales' }

describe('referenceImageIds', () => {
  it('reads the library ids of the reference images, in order, and skips frames and other links', () => {
    expect(referenceImageIds({
      references: [
        { type: 'image', role: 'first_frame', url: upload(PERSON) },
        { type: 'image', role: 'reference_image', url: upload(PHOTO) },
        { type: 'image', role: 'reference_image', url: 'https://elsewhere.example/a.jpg' },
      ],
    })).toEqual([PHOTO])
    expect(referenceImageIds({ referenceImageUrls: [upload(OLDER)] })).toEqual([OLDER])
    expect(referenceImageIds(null)).toEqual([])
  })
})

function fakeService(videos: unknown[], photos: string[]) {
  const calls: Record<string, unknown[][]> = {}
  const chain = (table: string, result: unknown) => {
    const q: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'in', 'is', 'order', 'limit']) {
      q[m] = (...args: unknown[]) => {
        ;(calls[`${table}.${m}`] ??= []).push(args)
        return q
      }
    }
    q.then = (resolve: (v: unknown) => void) => resolve({ data: result, error: null })
    return q
  }
  const service = {
    from: (table: string) => chain(table, table === 'ai_video_generations' ? videos : photos.map((id) => ({ id }))),
  } as unknown as SupabaseClient
  return { service, calls }
}

describe('findBrandProductPhoto', () => {
  it('returns the product photo on the newest of this person\'s videos for the brand', async () => {
    const { service, calls } = fakeService(
      [
        { id: 'captioned', options: {} },
        { id: 'a', options: { references: [{ type: 'image', role: 'reference_image', url: upload(PHOTO) }] } },
        { id: 'b', options: { references: [{ type: 'image', role: 'reference_image', url: upload(OLDER) }] } },
      ],
      [OLDER, PHOTO],
    )
    expect(await findBrandProductPhoto(service, USER, BRAND)).toBe(PHOTO)
    expect(calls['ai_video_generations.eq']).toEqual([['publisher_id', USER], ['client_workspace_id', BRAND]])
    expect(calls['ai_image_generations.eq']).toEqual(
      expect.arrayContaining([['publisher_id', USER], ['source', 'mcp-product-photo'], ['status', 'completed']]),
    )
  })

  it('skips a reference that is not a saved product photo, and finds none on a brand without make_ad', async () => {
    const withPerson = fakeService(
      [{ id: 'a', options: { references: [{ type: 'image', role: 'reference_image', url: upload(PERSON) }] } }],
      [],
    )
    expect(await findBrandProductPhoto(withPerson.service, USER, BRAND)).toBeNull()
    const none = fakeService([], [])
    expect(await findBrandProductPhoto(none.service, USER, BRAND)).toBeNull()
  })

  it('a failed read is no photo, never an error', async () => {
    const service = { from: () => { throw new Error('down') } } as unknown as SupabaseClient
    expect(await findBrandProductPhoto(service, USER, BRAND)).toBeNull()
  })
})

describe('planWithBrandProductPhoto', () => {
  it('plans the brand\'s product photo as @Image 1 and keeps its id for start_video', async () => {
    const find = vi.fn(async () => PHOTO)
    const out = await planWithBrandProductPhoto({ brief, result: planAd(brief), workspaceId: BRAND, plan: planAd, find })
    expect(find).toHaveBeenCalledWith(BRAND)
    expect(out.brief).toMatchObject({ productImage: true, productPhotoId: PHOTO })
    expect(out.note).toBe(PRODUCT_PHOTO_ATTACHED)
    expect(out.result.ok && out.result.plan.prompt).toContain('@Image 1 (Everflask) supplies the product.')
  })

  it('says so when the brand has no product photo, and the prompt names no image', async () => {
    const out = await planWithBrandProductPhoto({ brief, result: planAd(brief), workspaceId: BRAND, plan: planAd, find: async () => null })
    expect(out.note).toBe(NO_PRODUCT_PHOTO)
    expect(out.brief.productPhotoId).toBeUndefined()
    expect(out.result.ok && out.result.plan.prompt).not.toContain('@Image')
  })

  it('without a brand, nothing is looked up and the plan says it has no product photo', async () => {
    const find = vi.fn(async () => PHOTO)
    const out = await planWithBrandProductPhoto({ brief, result: planAd(brief), workspaceId: undefined, plan: planAd, find })
    expect(find).not.toHaveBeenCalled()
    expect(out.note).toBe(NO_PRODUCT_PHOTO)
  })

  it('a brief that names its own images, or the image template, is left as it is', async () => {
    const find = vi.fn(async () => PHOTO)
    const own = { ...brief, productImage: true }
    const kept = await planWithBrandProductPhoto({ brief: own, result: planAd(own), workspaceId: BRAND, plan: planAd, find })
    expect(kept.note).toBeNull()
    expect(kept.brief).toBe(own)
    const image = { ...brief, template: 'image' }
    const still = await planWithBrandProductPhoto({ brief: image, result: planAd(image), workspaceId: BRAND, plan: planAd, find })
    expect(still.note).toBeNull()
    expect(find).not.toHaveBeenCalled()
  })
})

describe('withPlanProductPhoto', () => {
  const ask = (video: McpVideoStartInput) => video

  it('adds the plan\'s product photo as the only reference_image when nothing was attached', () => {
    const out = withPlanProductPhoto(ask({ prompt: 'p' }), { productImage: true, productPhotoId: PHOTO })
    expect(out.video.references).toEqual([{ id: PHOTO, role: 'reference_image' }])
    expect(out.line).toBe(PRODUCT_PHOTO_ATTACHED)
  })

  it('leaves what the person attached, and says nothing', () => {
    const references = [{ id: OLDER, role: 'reference_image' as const }]
    expect(withPlanProductPhoto({ prompt: 'p', references }, { productPhotoId: PHOTO })).toEqual({
      video: { prompt: 'p', references },
      line: null,
    })
    expect(withPlanProductPhoto({ prompt: 'p', referenceChoice: 2 }, { productPhotoId: PHOTO }).line).toBeNull()
  })

  it('a plan with no product photo says so', () => {
    expect(withPlanProductPhoto(ask({ prompt: 'p' }), { product: 'Everflask' })).toEqual({ video: { prompt: 'p' }, line: NO_PRODUCT_PHOTO })
  })
})

describe('start_video with a plan (startVideoForBrand)', () => {
  const savedPlan = (planBrief: Record<string, unknown>) => ({
    id: PLAN,
    workspaceId: BRAND,
    brief: planBrief,
    plan: { medium: 'video', prompt: 'p', beats: [], captionStyle: 'headline', hookCaptionStyle: 'headline', captionAnchor: 'upper' },
    prompts: { plan: 'p', enhanced: null },
  }) as never
  const deps = (planBrief: Record<string, unknown>, start: ReturnType<typeof vi.fn>) => ({
    choose: vi.fn(async () => ({ ok: true as const, workspaceId: BRAND, name: 'Everflask' })),
    pick: vi.fn(async () => ({ kind: 'own' as const })),
    file: vi.fn(async () => undefined),
    filedBrand: vi.fn(async () => null),
    start,
    loadPlan: vi.fn(async () => savedPlan(planBrief)),
    saveCaptions: vi.fn(async () => undefined),
  }) as never

  it('the quote sends the product photo as @Image 1 and says so, before any charge', async () => {
    const start = vi.fn(async () => ({ text: 'This would use $1.20. Say yes to start it. confirmedUsageCents: 120.' }))
    const result = await startVideoForBrand(
      {} as SupabaseClient,
      USER,
      { prompt: 'p', workspaceId: BRAND, planId: PLAN },
      deps({ product: 'Everflask', productImage: true, productPhotoId: PHOTO }, start),
    )
    expect(start).toHaveBeenCalledWith(USER, {
      prompt: 'p',
      references: [{ id: PHOTO, role: 'reference_image' }],
      negativePrompt: AD_NEVER_PROMPT,
    })
    expect(result.text).toContain(PRODUCT_PHOTO_ATTACHED)
    expect(result.text).toContain('confirmedUsageCents: 120')
  })

  it('a quote for a plan with no product photo says so, and the request adds only the never list', async () => {
    const start = vi.fn(async () => ({ text: 'This would use $1.20. Say yes to start it. confirmedUsageCents: 120.' }))
    const result = await startVideoForBrand(
      {} as SupabaseClient,
      USER,
      { prompt: 'p', workspaceId: BRAND, planId: PLAN },
      deps({ product: 'Everflask' }, start),
    )
    expect(start).toHaveBeenCalledWith(USER, { prompt: 'p', negativePrompt: AD_NEVER_PROMPT })
    expect(result.text).toContain(NO_PRODUCT_PHOTO)
  })

  it('the started video carries the same product photo', async () => {
    const start = vi.fn(async () => ({ text: 'Video started.', item: { id: VIDEO, type: 'video' as const, status: 'processing', title: 'p' } }))
    await startVideoForBrand(
      {} as SupabaseClient,
      USER,
      { prompt: 'p', workspaceId: BRAND, planId: PLAN, confirmedUsageCents: 120 },
      deps({ productImage: true, productPhotoId: PHOTO }, start),
    )
    expect(start).toHaveBeenCalledWith(USER, {
      prompt: 'p',
      confirmedUsageCents: 120,
      references: [{ id: PHOTO, role: 'reference_image' }],
      negativePrompt: AD_NEVER_PROMPT,
    })
  })
})

describe('no price change', () => {
  it('a Seedance 2.5 ad quotes the same with or without the product photo', () => {
    const ask = { prompt: 'An ad', model: 'seedance-2-5', duration: 15, ratio: '9:16', resolution: '720p', generateAudio: true }
    const without = prepareMcpVideoQuote(ask, {})
    const withPhoto = prepareMcpVideoQuote(
      { ...ask, references: [{ id: PHOTO, role: 'reference_image' }] },
      { references: [{ type: 'image', role: 'reference_image', url: upload(PHOTO) }] },
    )
    expect(without.ok && withPhoto.ok).toBe(true)
    if (without.ok && withPhoto.ok) expect(withPhoto.usageCents).toBe(without.usageCents)
  })
})
