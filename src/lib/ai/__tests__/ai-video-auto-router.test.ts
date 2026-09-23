import { afterEach, describe, expect, it, vi } from 'vitest'
import { randomBytes } from 'node:crypto'
import sharp from 'sharp'

const visionDetailedMock = vi.fn()

vi.mock('@/lib/ai/openrouter', () => ({
  IMAGE_AUTO_ROUTER_MODEL: 'google/gemini-3.1-flash-lite',
  callOpenRouterVisionDetailed: (...args: unknown[]) => visionDetailedMock(...args),
}))

import { routeAutoVideoPlan } from '@/lib/ai/ai-video-auto-router'

const availability = { byteplus: true, google: true, dashscope: true, kling: true }
const inputs = {
  prompt: 'A quiet tracking shot through a rainy city',
  references: [{
    id: '00000000-0000-4000-8000-000000000000',
    type: 'image' as const,
    url: 'https://project.supabase.co/storage/v1/object/public/ai_videos/private-user/uploads/source-photo.png',
  }],
}
const media = [{
  base64: 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVR4nGPgUbLAihiGlgQA7E8Zgd1Xzw0AAAAASUVORK5CYII=',
  mimeType: 'image/png' as const,
}]

function imageInputs(count: number) {
  return {
    ...inputs,
    references: Array.from({ length: count }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      type: 'image' as const,
      url: `https://project.supabase.co/storage/v1/object/public/ai_videos/private-user/uploads/source-${index}.png`,
    })),
  }
}

async function noisyPngBase64(): Promise<string> {
  const pixels = randomBytes(320 * 320 * 3)
  return (await sharp(pixels, { raw: { width: 320, height: 320, channels: 3 } }).png().toBuffer()).toString('base64')
}

const completion = (content: unknown) => ({
  content,
  finishReason: 'stop',
  model: 'PRIVATE_RESPONSE_MODEL_CANARY',
  usage: { promptTokens: 20, completionTokens: 15, totalTokens: 35 },
})

afterEach(() => {
  visionDetailedMock.mockReset()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('routeAutoVideoPlan', () => {
  it('uses the deterministic plan without calling OpenRouter when vendors are mocked (ENG-725)', async () => {
    vi.stubEnv('PREVIEW_FORCE_VENDOR_MOCK', 'true')

    const plan = await routeAutoVideoPlan(inputs, availability, media)

    expect(visionDetailedMock).not.toHaveBeenCalled()
    expect(plan.source).not.toBe('ai')
  })

  it('includes advisory durations without reference URLs, filenames, or audio bytes', async () => {
    visionDetailedMock.mockResolvedValue(completion(JSON.stringify({
      model: 'seedance-2-0', operation: 'reference_guided', referenceUses: [
        { referenceIndex: 0, use: 'visual_reference' }, { referenceIndex: 1, use: 'audio_reference' },
      ],
    })))
    const audioInput = { ...inputs, references: [inputs.references[0], {
      ...inputs.references[0], id: '00000000-0000-4000-8000-000000000001', type: 'audio' as const,
      url: 'https://project.supabase.co/storage/v1/object/public/ai_videos/private-user/uploads/private-audio.mp3', durationSec: 5.25,
    }] }
    await routeAutoVideoPlan(audioInput, availability, media)
    const context = JSON.parse(visionDetailedMock.mock.calls[0][2])
    expect(context.references).toEqual([{ index: 0, type: 'image' }, { index: 1, type: 'audio', advisoryDurationSec: 5.25 }])
    expect(JSON.stringify(context)).not.toMatch(/https:|private-user|source-photo|private-audio/)
  })

  it('uses one bounded call and returns the server-normalized offered selection', async () => {
    visionDetailedMock.mockResolvedValue(completion(JSON.stringify({
      model: 'seedance-2-0',
      operation: 'reference_guided',
      referenceUses: [{ referenceIndex: 0, use: 'visual_reference' }],
    })))

    const untrustedMedia = [
      ...media,
      { base64: 'audio-byte-canary', mimeType: 'audio/mpeg', filename: 'private-audio.wav', userId: 'private-user' },
      { base64: 'a'.repeat(512_001), mimeType: 'image/jpeg', filename: 'oversized-frame.png' },
    ] as unknown as typeof media
    const plan = await routeAutoVideoPlan(inputs, availability, untrustedMedia)

    expect(plan).toMatchObject({
      model: 'seedance-2-0',
      operation: 'reference_guided',
      referenceUses: [{ referenceIndex: 0, use: 'visual_reference' }],
      source: 'ai',
    })
    expect(visionDetailedMock).toHaveBeenCalledTimes(1)
    const [systemPrompt, sentMedia, userText, options] = visionDetailedMock.mock.calls[0]
    expect(systemPrompt).not.toContain(inputs.prompt)
    expect(sentMedia).toEqual([expect.objectContaining({ mimeType: 'image/jpeg', base64: expect.any(String) })])
    expect(sentMedia[0].base64).not.toBe(media[0].base64)
    expect((await sharp(Buffer.from(sentMedia[0].base64, 'base64')).metadata()).format).toBe('jpeg')
    expect(options).toMatchObject({
      model: 'google/gemini-3.1-flash-lite',
      temperature: 0,
      maxTokens: 256,
      timeout: 8_000,
      maxRetries: 1,
      reasoning: { effort: 'low', exclude: true },
      provider: { require_parameters: true },
      responseFormat: {
        type: 'json_schema',
        json_schema: {
          name: 'auto_video_candidate',
          strict: true,
          schema: {
            type: 'object',
            required: ['model', 'operation', 'referenceUses'],
            additionalProperties: false,
            properties: {
              referenceUses: {
                type: 'array',
                maxItems: 12,
                items: {
                  type: 'object',
                  required: ['referenceIndex', 'use'],
                  additionalProperties: false,
                },
              },
            },
          },
        },
      },
    })

    const contract = JSON.parse(userText)
    expect(contract.capabilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ model: 'seedance-2-0', operations: expect.arrayContaining(['reference_guided']) }),
    ]))
    const sent = JSON.stringify([systemPrompt, sentMedia, userText])
    for (const secret of [
      inputs.references[0].url,
      'source-photo.png',
      'private-user',
      'audio-byte-canary',
      'private-audio.wav',
      'oversized-frame.png',
    ]) expect(sent).not.toContain(secret)
  })

  it('drops audio bytes that are spoofed as an image thumbnail', async () => {
    visionDetailedMock.mockResolvedValue(completion(JSON.stringify({
      model: 'seedance-2-0', operation: 'reference_guided', referenceUses: [{ referenceIndex: 0, use: 'visual_reference' }],
    })))
    const spoofedAudio = Buffer.from('audio-byte-canary').toString('base64')

    await routeAutoVideoPlan(inputs, availability, [{ base64: spoofedAudio, mimeType: 'image/jpeg' }])

    expect(visionDetailedMock).toHaveBeenCalledTimes(1)
    expect(visionDetailedMock.mock.calls[0][1]).toEqual([])
  })

  it('drops image bytes when their declared MIME does not match the raster format', async () => {
    visionDetailedMock.mockResolvedValue(completion(JSON.stringify({
      model: 'seedance-2-0', operation: 'reference_guided', referenceUses: [{ referenceIndex: 0, use: 'visual_reference' }],
    })))

    await routeAutoVideoPlan(inputs, availability, [{ base64: media[0].base64, mimeType: 'image/jpeg' }])

    expect(visionDetailedMock).toHaveBeenCalledTimes(1)
    expect(visionDetailedMock.mock.calls[0][1]).toEqual([])
  })

  it('caps router thumbnails to the supplied visual-reference count', async () => {
    visionDetailedMock.mockResolvedValue(completion(JSON.stringify({
      model: 'seedance-2-0', operation: 'reference_guided', referenceUses: [{ referenceIndex: 0, use: 'visual_reference' }],
    })))

    await routeAutoVideoPlan(inputs, availability, [...media, ...media])

    expect(visionDetailedMock).toHaveBeenCalledTimes(1)
    expect(visionDetailedMock.mock.calls[0][1]).toHaveLength(1)
  })

  it('caps aggregate router-thumbnail input before sending it', async () => {
    const first = await noisyPngBase64()
    const second = await noisyPngBase64()
    expect(first.length).toBeLessThan(512_000)
    expect(first.length + second.length).toBeGreaterThan(512_000)
    visionDetailedMock.mockResolvedValue(completion(JSON.stringify({
      model: 'seedance-2-0', operation: 'reference_guided', referenceUses: [
        { referenceIndex: 0, use: 'visual_reference' }, { referenceIndex: 1, use: 'visual_reference' },
      ],
    })))

    await routeAutoVideoPlan(imageInputs(2), availability, [
      { base64: first, mimeType: 'image/png' }, { base64: second, mimeType: 'image/png' },
    ])

    expect(visionDetailedMock).toHaveBeenCalledTimes(1)
    expect(visionDetailedMock.mock.calls[0][1]).toHaveLength(1)
  })

  it.each([
    ['an unoffered model', () => completion(JSON.stringify({ model: 'invented-video-model', operation: 'reference_guided', referenceUses: [{ referenceIndex: 0, use: 'visual_reference' }] }))],
    ['a bad assignment', () => completion(JSON.stringify({ model: 'seedance-2-0', operation: 'reference_guided', referenceUses: [{ referenceIndex: 0, use: 'audio_reference' }] }))],
    ['unknown fields', () => completion(JSON.stringify({ model: 'seedance-2-0', operation: 'reference_guided', referenceUses: [{ referenceIndex: 0, use: 'visual_reference' }], rationale: 'PRIVATE_ROUTER_RESPONSE_CANARY' }))],
    ['malformed JSON', () => completion('{nope')],
    ['an empty response', () => completion('')],
    ['a timeout', () => Promise.reject(new Error('timeout PRIVATE_ROUTER_RESPONSE_CANARY'))],
    ['a transport failure', () => Promise.reject(new Error('network PRIVATE_ROUTER_RESPONSE_CANARY'))],
  ])('uses one warned deterministic plan after %s', async (_caseName, arrange) => {
    visionDetailedMock.mockImplementationOnce(arrange)

    const plan = await routeAutoVideoPlan(inputs, availability, media)

    expect(plan).toMatchObject({ source: 'deterministic', model: 'seedance-2-5', operation: 'reference_guided' })
    expect(plan.warnings).toContain('Automatic recommendation fallback was used.')
    expect(visionDetailedMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['schema_mismatch', {
      model: 'seedance-2-0', operation: 'reference_guided',
      referenceUses: [{ referenceIndex: 0, use: 'visual_reference' }], rationale: 'PRIVATE_ROUTER_RESPONSE_CANARY',
    }],
    ['reference_assignment', {
      model: 'seedance-2-0', operation: 'reference_guided',
      referenceUses: [{ referenceIndex: 0, use: 'audio_reference' }],
    }],
  ])('logs the safe %s rejection stage without provider output', async (invalidCandidateReason, candidate) => {
    const logSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    visionDetailedMock.mockResolvedValueOnce(completion(JSON.stringify(candidate)))

    await routeAutoVideoPlan(inputs, availability, media)

    expect(logSpy).toHaveBeenCalledWith('[ai-video-auto-router]', expect.objectContaining({
      outcome: 'invalid_candidate', invalidCandidateReason,
    }))
    expect(logSpy.mock.calls.flat().map(value => JSON.stringify(value)).join(' ')).not.toContain('PRIVATE_ROUTER_RESPONSE_CANARY')
  })

  it.each(['content_filter', 'error', null])('falls back when the completion finish reason is %s', async (finishReason) => {
    visionDetailedMock.mockResolvedValue({
      ...completion(JSON.stringify({
        model: 'seedance-2-0', operation: 'reference_guided', referenceUses: [{ referenceIndex: 0, use: 'visual_reference' }],
      })),
      finishReason,
    })

    const plan = await routeAutoVideoPlan(inputs, availability, media)

    expect(plan).toMatchObject({ source: 'deterministic', model: 'seedance-2-5' })
    expect(plan.warnings).toContain('Automatic recommendation fallback was used.')
    expect(visionDetailedMock).toHaveBeenCalledTimes(1)
  })

  it('keeps response data and sensitive input out of logs', async () => {
    const logSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    visionDetailedMock.mockResolvedValueOnce(completion(JSON.stringify({
      model: 'seedance-2-0', operation: 'reference_guided', referenceUses: [{ referenceIndex: 0, use: 'visual_reference' }],
    })))
    visionDetailedMock.mockResolvedValue(completion(JSON.stringify({
      model: 'invented-video-model', operation: 'reference_guided', referenceUses: [{ referenceIndex: 0, use: 'visual_reference' }],
    })))

    await routeAutoVideoPlan(inputs, availability, media)
    await routeAutoVideoPlan(inputs, availability, media)

    expect(logSpy).toHaveBeenCalledWith('[ai-video-auto-router]', expect.objectContaining({ outcome: 'accepted', selectedModel: 'seedance-2-0' }))
    expect(logSpy).toHaveBeenCalledWith('[ai-video-auto-router]', expect.objectContaining({
      outcome: 'invalid_candidate', invalidCandidateReason: 'unoffered_model',
      promptTokens: 20, completionTokens: 15, totalTokens: 35,
    }))
    const logged = logSpy.mock.calls.flat().map(value => JSON.stringify(value)).join(' ')
    for (const secret of [
      inputs.prompt, inputs.references[0].url, 'source-photo.png', 'private-user', 'invented-video-model', 'PRIVATE_RESPONSE_MODEL_CANARY',
    ]) expect(logged).not.toContain(secret)
  })
})
