/**
 * ENG-2260 — product match: the product on screen against its product photo, in the same single call.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { OpenRouterCompletion } from '@/lib/ai/openrouter'
import { adCheckData, formatAdCheck } from '@/lib/mcp/check-ad'

import {
  AD_REVIEW_PROMPT_HASH,
  AD_REVIEW_SYSTEM,
  PRODUCT_MATCH_NO_PHOTO,
  PRODUCT_MATCH_RULE,
  REEL_REVIEW_PROMPT_HASH,
  REEL_REVIEW_SYSTEM,
  productMatchCheck,
  reviewAdVideo,
  reviewReelVideo,
  type AdReviewBrand,
} from '../ad-review'
import {
  AD_CHECK_IDS,
  AD_CHECK_LABELS,
  AD_CHECK_VERSION,
  PRODUCT_MATCH_FAILS,
  REEL_CHECK_IDS,
  adCheckIdsFor,
} from '../ad-review-checks'
import {
  loadProductPhotos,
  ownedVideoBucketPath,
  productPhotoPaths,
  sourceGenerationIdOf,
} from '../ad-review-product'
import { parseAiCheck } from '../ad-review-view'
import { failingChecks } from '../auto-check-ad'
import { AD_QUESTION_V8_HASH, AD_QUESTION_V9_HASH, adQuestionV8, adQuestionV9, fingerprint } from './ad-question-history'

const SUPABASE = 'https://proj.supabase.co'
const ME = 'a69e93c4-894f-4cb3-8c49-24660d58f41e'
const OTHER = 'b69e93c4-894f-4cb3-8c49-24660d58f41e'
const GEN = '11111111-1111-4111-8111-111111111111'
const SOURCE = '22222222-2222-4222-8222-222222222222'
const url = (path: string) => `${SUPABASE}/storage/v1/object/public/ai_videos/${path}`

const brand: AdReviewBrand = {
  name: 'Stride (test)',
  hasSavedLook: true,
  colors: { background: '#f4f1ea', foreground: '#1b1b1b', accent: '#5c7a5a', surface: null },
  fonts: { heading: null, body: null },
  lookName: null,
  tone: null,
}

const base = {
  brand: { pass: true, reason: 'Colours match.' },
  hook: { pass: true, reason: 'Bold claim in the first second.' },
  offer: { pass: true, reason: 'Shows "Free returns for 30 days".' },
  cta: { pass: true, reason: 'Ends on "Shop now".' },
  captions: { pass: true, reason: 'Text on screen throughout.' },
  payoff: { pass: true, reason: 'The shoe is worn on a walk.', at: '0:06' },
  audio: { verdict: 'pass', reason: 'Clear voice.' },
  visual: { pass: true, reason: 'Hands and shoe stay solid.', issues: [] },
  caption_match: { verdict: 'pass', reason: 'Every caption matches.' },
}

const misspelled = {
  verdict: 'fail' as const,
  reason: 'The label is misspelled.',
  at: '0:05',
  issues: [{ at: '0:05', what: 'In shot 2 the tongue label reads STRADE, the photo says Stride.' }],
}

const photo = { base64: 'cGhvdG8=', mimeType: 'image/jpeg' }

function completion(content: string): OpenRouterCompletion {
  return { content, finishReason: 'stop', model: 'google/gemini-4-argon', usage: null, costUsd: 0.012, requestId: 'req' } as OpenRouterCompletion
}

let dir: string
let video: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ad-product-match-'))
  video = join(dir, 'ad.mp4')
  await writeFile(video, Buffer.from('not really a video'))
})
afterAll(async () => rm(dir, { recursive: true, force: true }))

async function review(productMatch: unknown, photos = [photo]) {
  const callModel = vi.fn().mockResolvedValue(completion(JSON.stringify({ ...base, product_match: productMatch })))
  const result = await reviewAdVideo({
    videoPath: video,
    brand,
    platform: 'tiktok',
    callModel,
    probeFile: async () => ({ durationSeconds: 12, isVideo: true, hasAudio: true }),
    motionSheets: async () => null,
    productPhotos: photos,
  })
  return { result, callModel }
}

describe('product match check list (ENG-2260)', () => {
  it('is new in version 9, so older stored results keep their checks and meaning', () => {
    expect(AD_CHECK_VERSION).toBeGreaterThanOrEqual(9)
    expect(adCheckIdsFor(9)).toContain('product_match')
    expect(adCheckIdsFor(AD_CHECK_VERSION)).toEqual(AD_CHECK_IDS)
    expect(adCheckIdsFor(8)).not.toContain('product_match')
    expect(adCheckIdsFor(8)).toHaveLength(10)
    const ten = Object.fromEntries(adCheckIdsFor(8).map((id) => [id, { pass: true, reason: 'ok' }]))
    expect(parseAiCheck({ v: 8, checks: ten, overall: 'pass' })).toMatchObject({ overall: 'pass', passed: 10 })
    // A stored version 8 result never gains a product match row, so it can never fail on one.
    expect(parseAiCheck({ v: 8, checks: ten, overall: 'pass' })?.checks.map((c) => c.id)).not.toContain('product_match')
  })

  it('is an ad check only: Reel mode keeps its own checks', () => {
    expect(REEL_CHECK_IDS).not.toContain('product_match')
    expect(adCheckIdsFor(9, 'reel')).toEqual(REEL_CHECK_IDS)
    expect(AD_CHECK_LABELS.product_match).toBe('Product match')
  })

  it('fails the ad (Ken, ENG-2015: product match fails)', () => {
    expect(PRODUCT_MATCH_FAILS).toBe(true)
  })
})

describe('product match question', () => {
  it('is asked in the ad question, as a tenth thing', () => {
    expect(AD_REVIEW_SYSTEM).toContain(PRODUCT_MATCH_RULE)
    expect(adQuestionV9()).toContain('Judge ten things.')
    expect(AD_REVIEW_SYSTEM).toContain('"product_match":{"verdict":"fail"')
    expect(PRODUCT_MATCH_RULE).toContain('A photo that shows no product (a person, a face, a room) is not a product photo')
  })

  it('pins the new fingerprint, and leaves every other ad question word for word', () => {
    // Version 9's question, once the checks added after it are taken out (ENG-2261).
    expect(fingerprint(adQuestionV9())).toBe(AD_QUESTION_V9_HASH)
    expect(AD_REVIEW_PROMPT_HASH).not.toBe(AD_QUESTION_V8_HASH)
    expect(fingerprint(adQuestionV8())).toBe(AD_QUESTION_V8_HASH)
  })

  it('leaves the Reel question word for word', () => {
    expect(REEL_REVIEW_SYSTEM).not.toContain('product_match')
    // Staging's Reel question, including the ENG-2263 visual rule. Product match does not change it.
    expect(REEL_REVIEW_PROMPT_HASH).toBe('4aa1917a550c')
  })
})

describe('productMatchCheck', () => {
  it('is skipped with no product photo, whatever the model said', () => {
    expect(productMatchCheck(misspelled, 0)).toEqual(PRODUCT_MATCH_NO_PHOTO)
    expect(productMatchCheck(undefined, 0)).toEqual(PRODUCT_MATCH_NO_PHOTO)
  })

  it('is skipped when the model skips or gives no answer', () => {
    expect(productMatchCheck({ verdict: 'skip', reason: 'The product never appears clearly.' }, 1)).toEqual({
      pass: true,
      status: 'skipped',
      reason: 'The product never appears clearly.',
    })
    expect(productMatchCheck(undefined, 1)).toMatchObject({ pass: true, status: 'skipped' })
  })

  it('passes with the second it was compared at', () => {
    expect(productMatchCheck({ verdict: 'pass', reason: 'Label and colour match the photo.', at: '0:03' }, 1)).toEqual({
      pass: true,
      reason: 'Label and colour match the photo.',
      at: '0:03',
    })
  })

  it('fails with each difference and its second', () => {
    expect(productMatchCheck(misspelled, 1)).toEqual({
      pass: false,
      reason: 'In shot 2 the tongue label reads STRADE, the photo says Stride.',
      at: '0:05',
      issues: [{ at: '0:05', what: 'In shot 2 the tongue label reads STRADE, the photo says Stride' }],
    })
    const two = productMatchCheck({
      ...misspelled,
      issues: [...misspelled.issues, { at: '0:09', what: 'The sole is black, the photo shows white.' }],
    }, 1)
    expect(two.reason).toBe('In shot 2 the tongue label reads STRADE, the photo says Stride at 0:05; The sole is black, the photo shows white at 0:09.')
  })

  it('warns instead when its switch is off', () => {
    expect(productMatchCheck(misspelled, 1, false)).toMatchObject({
      pass: true,
      status: 'warn',
      whyNotFail: 'Product match is set to warn, not fail.',
    })
  })
})

describe('reviewAdVideo with a product photo', () => {
  it('sends the photo after the motion sheets, labelled, and says so in the user message', async () => {
    const { result, callModel } = await review({ verdict: 'pass', reason: 'Label matches.' })
    expect(callModel).toHaveBeenCalledOnce()
    const [, , userText, options] = callModel.mock.calls[0]
    expect(userText).toContain('PRODUCT PHOTOS: 1 picture(s) above')
    expect(options.extraParts).toEqual([
      { type: 'text', text: 'PRODUCT PHOTO 1 of 1: the real product.' },
      { type: 'image', base64: photo.base64, mimeType: photo.mimeType },
    ])
    expect(result.checks.product_match).toEqual({ pass: true, reason: 'Label matches.' })
    expect(result.productPhotos).toBe(1)
    // On-plan (ENG-2261) is skipped here: no plan was given.
    expect(result.reason).toBe('All 11 checks passed.')
  })

  it('fails the ad on a wrong label, naming the second', async () => {
    const { result } = await review(misspelled)
    expect(result.overall).toBe('fail')
    expect(result.reason).toBe('Failed product match: In shot 2 the tongue label reads STRADE, the photo says Stride.')
    expect(result.checks.product_match.at).toBe('0:05')
    expect(failingChecks(result)).toEqual(['product_match'])
  })

  it('with no photo, skips the check and tells the model so', async () => {
    const { result, callModel } = await review(misspelled, [])
    const [, , userText, options] = callModel.mock.calls[0]
    expect(userText).toContain('PRODUCT PHOTOS: none were given. Answer product_match with "skip".')
    expect(options.extraParts).toBeUndefined()
    expect(result.checks.product_match).toEqual(PRODUCT_MATCH_NO_PHOTO)
    expect(result.overall).toBe('pass')
    expect(result.productPhotos).toBeUndefined()
  })

  it('keeps the other answers when the product match answer is missing or odd', async () => {
    const { result } = await review({ verdict: 'maybe' })
    expect(result.checks.product_match).toMatchObject({ pass: true, status: 'skipped' })
    expect(result.checks.hook.pass).toBe(true)
    expect(result.overall).toBe('pass')
  })

  it('says a skipped product match in the check_ad reply', async () => {
    const { result } = await review(misspelled, [])
    expect(formatAdCheck(result, 1)).toContain(PRODUCT_MATCH_NO_PHOTO.reason)
    expect(adCheckData(result, 1).checks).toContainEqual({
      check: 'product match',
      status: 'skipped',
      reason: PRODUCT_MATCH_NO_PHOTO.reason,
    })
  })

  it('never sends product photos with a Reel', async () => {
    const callModel = vi.fn().mockResolvedValue(completion('{}'))
    await reviewReelVideo({
      videoPath: video,
      brand,
      platform: 'reels',
      callModel,
      probeFile: async () => ({ durationSeconds: 16, isVideo: true, hasAudio: true }),
      motionSheets: async () => null,
      productPhotos: [photo],
    })
    const [, , userText, options] = callModel.mock.calls[0]
    expect(userText).not.toContain('PRODUCT PHOTO')
    expect(options.extraParts).toBeUndefined()
  })
})

describe('productPhotoPaths', () => {
  it('reads reference images in this publisher\'s own storage only', () => {
    const options = {
      references: [
        { role: 'reference_image', type: 'image', url: url(`${ME}/uploads/mcp-ref-a.png`) },
        { role: 'reference_image', type: 'image', url: url(`${OTHER}/uploads/theirs.png`) },
        { role: 'reference_image', type: 'image', url: 'asset://virtual-human-1' },
        { role: 'reference_image', type: 'image', url: `https://evil.example/storage/v1/object/public/ai_videos/${ME}/x.png` },
        { role: 'first_frame', type: 'image', url: url(`${ME}/uploads/first.png`) },
        { role: 'reference_video', type: 'video', url: url(`${ME}/uploads/clip.mp4`) },
        { role: 'reference_image', type: 'image', url: url(`${ME}/../${OTHER}/x.png`) },
        { role: 'reference_image', type: 'image', url: url(`${ME}%2f..%2f${OTHER}/x.png`) },
      ],
    }
    expect(productPhotoPaths(ME, options, SUPABASE)).toEqual([`${ME}/uploads/mcp-ref-a.png`])
  })

  it('reads referenceImageUrls too, without repeats, two at most', () => {
    const options = {
      references: [{ role: 'reference_image', url: url(`${ME}/uploads/a.png`) }],
      referenceImageUrls: [url(`${ME}/uploads/a.png`), url(`${ME}/uploads/b.png`), url(`${ME}/uploads/c.png`)],
    }
    expect(productPhotoPaths(ME, options, SUPABASE)).toEqual([`${ME}/uploads/a.png`, `${ME}/uploads/b.png`])
  })

  it('reads nothing from odd options', () => {
    expect(productPhotoPaths(ME, null, SUPABASE)).toEqual([])
    expect(productPhotoPaths(ME, { references: 'x' }, SUPABASE)).toEqual([])
    expect(ownedVideoBucketPath(ME, url(`${ME}/a.png`), undefined)).toBeNull()
  })

  it('finds a captioned copy\'s source generation', () => {
    expect(sourceGenerationIdOf({ adCaptions: { sourceGenerationId: SOURCE } })).toBe(SOURCE)
    expect(sourceGenerationIdOf({ adCaptions: { sourceGenerationId: 'not-a-uuid' } })).toBeNull()
    expect(sourceGenerationIdOf({})).toBeNull()
  })
})

describe('loadProductPhotos', () => {
  async function png(): Promise<Blob> {
    const bytes = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#ff0000' } }).png().toBuffer()
    return new Blob([new Uint8Array(bytes)])
  }

  /** A client with generation rows (id → { publisher_id, options }) and stored files (path → Blob). */
  function fakeClient(rows: Record<string, { publisher_id: string; options: unknown }>, files: Record<string, Blob>) {
    const reads: Array<{ id: string; publisher: string }> = []
    const client = {
      from: () => {
        const filters: Record<string, string> = {}
        const query = {
          select: () => query,
          eq: (column: string, value: string) => {
            filters[column] = value
            return query
          },
          maybeSingle: async () => {
            reads.push({ id: filters.id, publisher: filters.publisher_id })
            const row = rows[filters.id]
            return { data: row && row.publisher_id === filters.publisher_id ? { options: row.options } : null, error: null }
          },
        }
        return query
      },
      storage: {
        from: () => ({
          download: async (path: string) => (files[path] ? { data: files[path], error: null } : { data: null, error: { message: 'missing' } }),
        }),
      },
    } as unknown as SupabaseClient
    return { client, reads }
  }

  const prior = process.env.NEXT_PUBLIC_SUPABASE_URL
  beforeAll(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE
  })
  afterAll(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = prior
  })

  it('follows a captioned copy to its source, for the same publisher only, and shrinks the photo to a JPEG', async () => {
    const { client, reads } = fakeClient({
      [GEN]: { publisher_id: ME, options: { adCaptions: { sourceGenerationId: SOURCE } } },
      [SOURCE]: { publisher_id: ME, options: { references: [{ role: 'reference_image', url: url(`${ME}/uploads/p.png`) }] } },
    }, { [`${ME}/uploads/p.png`]: await png() })
    const loaded = await loadProductPhotos(client, ME, GEN)
    expect(reads).toEqual([{ id: GEN, publisher: ME }, { id: SOURCE, publisher: ME }])
    expect(loaded.paths).toEqual([`${ME}/uploads/p.png`])
    expect(loaded.photos).toHaveLength(1)
    expect(loaded.photos[0].mimeType).toBe('image/jpeg')
  })

  it('reads nothing from a source generation of another publisher', async () => {
    const { client } = fakeClient({
      [GEN]: { publisher_id: ME, options: { adCaptions: { sourceGenerationId: SOURCE } } },
      [SOURCE]: { publisher_id: OTHER, options: { references: [{ role: 'reference_image', url: url(`${OTHER}/uploads/p.png`) }] } },
    }, { [`${OTHER}/uploads/p.png`]: await png() })
    expect(await loadProductPhotos(client, ME, GEN)).toEqual({ photos: [], paths: [] })
  })

  it('gives no photos when the file is missing or not an image', async () => {
    const options = { references: [{ role: 'reference_image', url: url(`${ME}/uploads/p.png`) }] }
    const missing = fakeClient({ [GEN]: { publisher_id: ME, options } }, {})
    expect((await loadProductPhotos(missing.client, ME, GEN)).photos).toEqual([])
    const text = fakeClient({ [GEN]: { publisher_id: ME, options } }, { [`${ME}/uploads/p.png`]: new Blob(['hello']) })
    expect((await loadProductPhotos(text.client, ME, GEN)).photos).toEqual([])
  })

  it('gives no photos after its timeout, so the paid check is never held up', async () => {
    const client = {
      from: () => {
        const query = { select: () => query, eq: () => query, maybeSingle: () => new Promise(() => undefined) }
        return query
      },
    } as unknown as SupabaseClient
    expect(await loadProductPhotos(client, ME, GEN, 20)).toEqual({ photos: [], paths: [] })
  })
})
