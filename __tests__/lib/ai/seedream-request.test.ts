/**
 * Request-shape tests for `generateSingleImage` after the Seedream 5.0 Pro
 * addition (U1). Pro (`dola-seedream-5-0-pro-260628`) hard-errors on the
 * batch/stream params and has no `negative_prompt` — the negative rides
 * inline as a trailing `Avoid:` line. Non-Pro bodies must stay byte-identical
 * to the pre-Pro shape.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import { generateSingleImage } from '@/lib/ai/seedream'
import {
  SEEDREAM_5_5_MODEL,
  SEEDREAM_PRO_MODEL,
  imageCreditsPerImage,
  imageModelDisplay,
  isImageModelId,
  maxReferenceImagesFor,
  persistImageModel,
} from '@/lib/ai/ai-image-models'

function successResponse() {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      data: [{ url: 'https://cdn.volces.com/generated/image.png' }],
    }),
  } as unknown as Response
}

function sentBody(): Record<string, unknown> {
  const [, init] = vi.mocked(fetch).mock.calls[0]
  return JSON.parse((init as RequestInit).body as string)
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(successResponse()))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('generateSingleImage — Seedream 5.0 Pro request shape', () => {
  it('sends the Pro model with no batch/stream params, size 2K, output_format png', async () => {
    await generateSingleImage('a mug', '2K', false, undefined, undefined, SEEDREAM_PRO_MODEL)

    const body = sentBody()
    expect(body.model).toBe('dola-seedream-5-0-pro-260628')
    expect(body).not.toHaveProperty('sequential_image_generation')
    expect(body).not.toHaveProperty('stream')
    expect(body.size).toBe('2K')
    expect(body.output_format).toBe('png')
  })

  it('folds a negative prompt into a trailing Avoid: line and omits negative_prompt (AE2)', async () => {
    await generateSingleImage(
      'a mug',
      '2K',
      false,
      'no text, no watermark',
      undefined,
      SEEDREAM_PRO_MODEL,
    )

    const body = sentBody()
    expect(body).not.toHaveProperty('negative_prompt')
    expect(body.prompt).toMatch(/Avoid: no text, no watermark$/)
  })

  it('leaves the prompt unchanged when no negative prompt is given', async () => {
    await generateSingleImage('a mug', '2K', false, undefined, undefined, SEEDREAM_PRO_MODEL)

    expect(sentBody().prompt).toBe('a mug')
  })

  it('passes reference URLs through intact', async () => {
    const refs = [
      'https://example.supabase.co/a.png',
      'https://example.supabase.co/b.png',
      'https://example.supabase.co/c.png',
    ]
    await generateSingleImage('a mug', '2K', false, undefined, refs, SEEDREAM_PRO_MODEL)

    expect(sentBody().image).toEqual(refs)
  })

  it('defensively caps Pro reference URLs at 10', async () => {
    const refs = Array.from({ length: 12 }, (_, i) => `https://example.supabase.co/${i}.png`)
    await generateSingleImage('a mug', '2K', false, undefined, refs, SEEDREAM_PRO_MODEL)

    expect((sentBody().image as string[]).length).toBe(10)
  })
})

describe('generateSingleImage — Seedream 5.5 request shape (ENG-2140)', () => {
  it('sends the 5.5 model in the Pro shape: no batch/stream/negative_prompt, png output', async () => {
    await generateSingleImage('a mug', '2K', false, 'no text', undefined, SEEDREAM_5_5_MODEL)

    const body = sentBody()
    expect(body.model).toBe('dola-seedream-5-5-261028')
    expect(body).not.toHaveProperty('sequential_image_generation')
    expect(body).not.toHaveProperty('stream')
    expect(body).not.toHaveProperty('negative_prompt')
    expect(body.prompt).toMatch(/Avoid: no text$/)
    expect(body.size).toBe('2K')
    expect(body.output_format).toBe('png')
  })

  it('caps 5.5 reference URLs at 10', async () => {
    const refs = Array.from({ length: 12 }, (_, i) => `https://example.supabase.co/${i}.png`)
    await generateSingleImage('a mug', '2K', false, undefined, refs, SEEDREAM_5_5_MODEL)

    expect((sentBody().image as string[]).length).toBe(10)
  })
})

describe('Seedream 5.5 model configuration (ENG-2140)', () => {
  it('is choosable, stored as its BytePlus id, and labelled Seedream 5.5', () => {
    expect(isImageModelId('seedream-5-5')).toBe(true)
    expect(persistImageModel('seedream-5-5')).toBe('dola-seedream-5-5-261028')
    expect(imageModelDisplay('dola-seedream-5-5-261028')).toEqual({ label: 'Seedream 5.5', provider: 'BytePlus' })
  })

  it('allows 10 references and costs less than Seedream 5.0 Pro', () => {
    expect(maxReferenceImagesFor('seedream-5-5')).toBe(10)
    expect(imageCreditsPerImage('seedream-5-5', null)).toBeLessThan(imageCreditsPerImage('seedream-pro', null))
  })
})

describe('generateSingleImage — default (Lite) regression', () => {
  it('keeps the pre-Pro body shape: batch/stream params and negative_prompt present', async () => {
    await generateSingleImage(
      'a mug',
      '2K',
      false,
      'no text',
      ['https://example.supabase.co/a.png'],
    )

    const body = sentBody()
    expect(body.model).toBe('seedream-5-0-260128')
    expect(body.sequential_image_generation).toBe('disabled')
    expect(body.stream).toBe(false)
    expect(body.negative_prompt).toBe('no text')
    expect(body.output_format).toBe('png')
    expect(body.image).toEqual(['https://example.supabase.co/a.png'])
    expect(body.prompt).toBe('a mug')
  })
})

describe('maxReferenceImagesFor', () => {
  it('returns 14 / 10 / 10 for seedream / seedream-pro / gpt-image-2', () => {
    expect(maxReferenceImagesFor('seedream')).toBe(14)
    expect(maxReferenceImagesFor('seedream-pro')).toBe(10)
    expect(maxReferenceImagesFor('gpt-image-2')).toBe(10)
  })
})
