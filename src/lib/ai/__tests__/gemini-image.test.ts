import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  callGeminiImageGen,
  GEMINI_NANO_BANANA_FLASH_API_MODEL,
  GEMINI_NANO_BANANA_PRO_API_MODEL,
  MAX_INLINE_REFERENCE_BYTES,
} from '@/lib/ai/gemini-image'
import { NANO_BANANA_PRO_MODEL } from '@/lib/ai/ai-image-models'

const PNG_B64 = 'iVBORw0KGgo='

describe('callGeminiImageGen', () => {
  beforeEach(() => {
    vi.stubEnv('GEMINI_API_KEY', 'test-gemini-key')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('uses the direct Gemini endpoint, API-key header, aspect ratio, and inline references', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ inlineData: { data: PNG_B64, mimeType: 'image/png' } }] } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } }))

    const result = await callGeminiImageGen('preserve this layout', {
      aspectRatio: '4:5',
      referenceImageBase64s: [{ base64: 'reference-bytes', mimeType: 'image/jpeg' }],
      timeoutMs: 12_000,
    })

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_NANO_BANANA_PRO_API_MODEL}:generateContent`)
    expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('test-gemini-key')
    const payload = JSON.parse(String(init?.body))
    expect(payload.generationConfig).toEqual({
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio: '4:5' },
    })
    expect(payload.contents[0].parts).toEqual([
      { text: 'preserve this layout' },
      { inlineData: { data: 'reference-bytes', mimeType: 'image/jpeg' } },
    ])
    expect(result).toEqual({ base64Data: PNG_B64, mimeType: 'image/png' })
  })

  it('uses Flash’s current Google endpoint and response-format contract when selected', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ inlineData: { data: PNG_B64, mimeType: 'image/png' } }] } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } }))

    await callGeminiImageGen('make a fast editorial illustration', {
      model: 'nano-banana-flash',
      aspectRatio: '16:9',
    })

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`https://generativelanguage.googleapis.com/v1/models/${GEMINI_NANO_BANANA_FLASH_API_MODEL}:generateContent`)
    expect(JSON.parse(String(init?.body)).generationConfig).toEqual({
      responseFormat: { image: { aspectRatio: 'ASPECT_RATIO_SIXTEEN_BY_NINE' } },
    })
  })

  it('fails clearly when the direct Gemini credential is absent', async () => {
    vi.stubEnv('GEMINI_API_KEY', '')
    await expect(callGeminiImageGen('make an image')).rejects.toThrow('GEMINI_API_KEY is not configured')
  })

  it('surfaces a safety response as a refusal so the ladder will not provider-shop', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      promptFeedback: { blockReason: 'SAFETY' },
    }), { status: 200, headers: { 'content-type': 'application/json' } }))

    await expect(callGeminiImageGen('blocked prompt')).rejects.toThrow('Gemini refused: Gemini blocked the prompt: SAFETY')
  })

  it('marks a refusal with a word the graphic ladder recognises as a refusal', async () => {
    // Regression: `isModerationRefusal` (generate-graphic-image.ts) matches /refus/, not "declined"
    // or "blocked the". A blockReason of OTHER carries no other matching token, so the old wording
    // let a content verdict fall through to the next provider.
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      promptFeedback: { blockReason: 'OTHER' },
    }), { status: 200, headers: { 'content-type': 'application/json' } }))

    await expect(callGeminiImageGen('blocked prompt')).rejects.toThrow(/refus/i)
  })

  it('does NOT retry a 400 — an invalid request stays invalid', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      error: { message: 'Invalid argument' },
    }), { status: 400, headers: { 'content-type': 'application/json' } }))

    await expect(callGeminiImageGen('bad request', { maxRetries: 3 })).rejects.toThrow('HTTP 400')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does NOT retry a safety refusal — the ladder must not provider-shop a content verdict', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      promptFeedback: { blockReason: 'SAFETY' },
    }), { status: 200, headers: { 'content-type': 'application/json' } }))

    await expect(callGeminiImageGen('blocked prompt', { maxRetries: 3 })).rejects.toThrow(/refus/i)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('DOES retry a 429, and stops at maxRetries', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      error: { message: 'Rate limited' },
    }), { status: 429, headers: { 'content-type': 'application/json' } }))

    await expect(callGeminiImageGen('busy', { maxRetries: 3 })).rejects.toThrow('HTTP 429')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('rejects a reference set too large to inline, before spending a request on it', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    const oversized = 'A'.repeat(MAX_INLINE_REFERENCE_BYTES + 1)

    await expect(callGeminiImageGen('too much', {
      referenceImageBase64s: [{ base64: oversized, mimeType: 'image/png' }],
    })).rejects.toThrow(/above the 15MB we inline into one Gemini request/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('keeps the stored provenance id separate from the Google endpoint id', async () => {
    // They hold the same string today. The point is that they are two constants with two owners:
    // NANO_BANANA_PRO_MODEL is pinned by ai_image_generations_model_check and needs a migration to
    // move; the API id is Google's and may be versioned freely.
    expect(NANO_BANANA_PRO_MODEL).toBe('gemini-3-pro-image')
    expect(GEMINI_NANO_BANANA_PRO_API_MODEL).toBe('gemini-3-pro-image')
  })
})
