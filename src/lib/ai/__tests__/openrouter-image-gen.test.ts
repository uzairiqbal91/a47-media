import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  callOpenRouterImageGen,
  GPT_IMAGE_2_OPENROUTER_MODEL,
  NANO_BANANA_PRO_MODEL,
} from '@/lib/ai/openrouter'

type FetchCall = [RequestInfo | URL, RequestInit?]

function callsOf(fetchMock: ReturnType<typeof vi.fn>): FetchCall[] {
  return fetchMock.mock.calls as unknown as FetchCall[]
}

function firstPayload(fetchMock: ReturnType<typeof vi.fn>): Record<string, unknown> {
  return JSON.parse(callsOf(fetchMock)[0][1]?.body as string)
}

describe('callOpenRouterImageGen', () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'test-key'
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.OPENROUTER_API_KEY
  })

  it('uses the dedicated Images API contract for the real GPT Image 2 model', async () => {
    const fetchMock = vi.fn(async () => Response.json({
      data: [{ b64_json: 'QUJD', media_type: 'image/png' }],
      usage: { cost: 0.04 },
    }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await callOpenRouterImageGen('preserve this carousel layout', {
      model: GPT_IMAGE_2_OPENROUTER_MODEL,
      aspectRatio: '4:5',
      resolution: '1K',
      quality: 'medium',
      referenceImageBase64s: [{ base64: 'UkVG', mimeType: 'image/jpeg' }],
      maxRetries: 1,
    })

    expect(result).toEqual({ base64Data: 'QUJD', mimeType: 'image/png' })
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(callsOf(fetchMock)[0][0]).toBe('https://openrouter.ai/api/v1/images')

    const payload = firstPayload(fetchMock)
    expect(payload).toEqual({
      model: 'openai/gpt-image-2',
      prompt: 'preserve this carousel layout',
      n: 1,
      resolution: '1K',
      // GPT Image 2 does not accept 4:5. The provider adapter requests the nearest supported ratio;
      // the carousel renderer performs the final exact 1080x1350 normalization.
      aspect_ratio: '3:4',
      quality: 'medium',
      output_format: 'png',
      input_references: [{
        type: 'image_url',
        image_url: { url: 'data:image/jpeg;base64,UkVG' },
      }],
    })
    expect(payload).not.toHaveProperty('messages')
    expect(payload).not.toHaveProperty('modalities')
    expect(payload).not.toHaveProperty('image_config')
  })

  it('passes supported GPT Image aspect ratios through unchanged', async () => {
    const fetchMock = vi.fn(async () => Response.json({
      data: [{ b64_json: 'QUJD', media_type: 'image/png' }],
    }))
    vi.stubGlobal('fetch', fetchMock)

    await callOpenRouterImageGen('make a portrait', {
      model: GPT_IMAGE_2_OPENROUTER_MODEL,
      aspectRatio: '2:3',
      maxRetries: 1,
    })

    expect(firstPayload(fetchMock)).toHaveProperty('aspect_ratio', '2:3')
  })

  it('keeps Gemini image models on the existing chat-completions contract', async () => {
    const fetchMock = vi.fn(async () => Response.json({
      choices: [{
        message: {
          content: '',
          images: [{ image_url: { url: 'data:image/webp;base64,V0VCUA==' } }],
        },
      }],
    }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await callOpenRouterImageGen('make an image', {
      model: NANO_BANANA_PRO_MODEL,
      aspectRatio: '4:5',
      referenceImageBase64s: [{ base64: 'UkVG', mimeType: 'image/png' }],
      maxRetries: 1,
    })

    expect(result.base64Data).toBe('V0VCUA==')
    expect(result.mimeType).toBe('image/webp')
    expect(callsOf(fetchMock)[0][0]).toBe('https://openrouter.ai/api/v1/chat/completions')

    const payload = firstPayload(fetchMock)
    expect(payload.model).toBe(NANO_BANANA_PRO_MODEL)
    expect(payload).toHaveProperty('messages')
    expect(payload).toHaveProperty('modalities', ['image', 'text'])
    expect(payload).toHaveProperty('image_config', { aspect_ratio: '4:5' })
    expect(payload).not.toHaveProperty('input_references')
  })
})
