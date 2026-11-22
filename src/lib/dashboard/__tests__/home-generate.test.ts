import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  HOME_VIDEO_MODEL,
  HOME_VOICE_DURATION_SECONDS,
  generateHomeImage,
  generateHomeVideo,
  generateHomeVoice,
  HOME_OUT_OF_USAGE,
  HomeGenerateError,
  homeVideoChoice,
} from '@/lib/dashboard/home-generate'
import { freeVideoChoice } from '@/lib/usage/free-first-video'
import { getDefaultOptions } from '@/lib/ai/ai-video-models'

const fetchMock = vi.fn()
vi.stubGlobal('fetch', fetchMock)

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

afterEach(() => {
  fetchMock.mockReset()
})

describe('home generate APIs', () => {
  it('configures Image Auto then generates one image without a studio hop', async () => {
    const plan = {
      version: 1,
      inputFingerprint: 'a'.repeat(64),
      model: 'nano-banana-flash',
      aspectRatio: '1:1',
      quality: '',
      size: '1:1',
      imageCount: 1,
      reasonCode: 'fast_single_image',
      reason: 'Best for fast, cost-efficient single-image creation.',
      warnings: [],
      estimatedCredits: 1,
      source: 'ai',
      intent: 'new_image',
    }
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ plan }))
      .mockResolvedValueOnce(jsonResponse({ images: [{ id: 'image-1', status: 'completed' }] }))

    await expect(generateHomeImage('  A red fox in mist  ')).resolves.toMatchObject({
      mode: 'image',
      prompt: 'A red fox in mist',
      id: 'image-1',
      libraryHref: '/dashboard/library',
      studioHref: '/dashboard/ai-images',
      studioLabel: 'Open in Image',
    })
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/ai-images/configure')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      prompt: 'A red fox in mist',
      referenceImages: [],
      imageCount: 1,
    })
    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/ai-images')
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
      prompt: 'A red fox in mist',
      count: 1,
      model: 'nano-banana-flash',
      autoPlan: plan,
    })
  })

  it('submits Seedance 2.5 video defaults', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ ids: ['video-1'] }, 202))

    await expect(generateHomeVideo('A night train through rain')).resolves.toMatchObject({
      mode: 'video',
      id: 'video-1',
      studioHref: '/dashboard/ai-videos',
    })
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/ai-videos')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      prompt: 'A night train through rain',
      model: HOME_VIDEO_MODEL,
      options: getDefaultOptions(HOME_VIDEO_MODEL),
      idempotencyKey: expect.any(String),
    })
    expect(getDefaultOptions(HOME_VIDEO_MODEL)).toMatchObject({
      duration: 5,
      resolution: '480p',
      generateAudio: true,
      ratio: 'adaptive',
      quantity: 1,
    })
  })

  it('submits Seed Audio for 15 seconds', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ generation: { id: 'scene-1' } }, 202))

    await expect(generateHomeVoice('Rain on a tin roof')).resolves.toMatchObject({
      mode: 'voice',
      id: 'scene-1',
      studioHref: '/dashboard/ai-audio?mode=sound-scene',
    })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      sourceMode: 'text',
      promptParts: [{ type: 'text', text: 'Rain on a tin roof' }],
      requestedDurationSeconds: HOME_VOICE_DURATION_SECONDS,
      references: [],
      imageAssetId: null,
    })
  })

  it('surfaces Seed Audio being off as a voice error', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'Not found' }, 404))
    await expect(generateHomeVoice('Rain')).rejects.toThrow('Seed Audio is not on for this environment.')
  })

  it('submits a free user\'s fitting MiniMax clip (ENG-2249)', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ ids: ['v1'] }, 202))
    const free = freeVideoChoice({ plan: 'free', weeklyLimitCents: 100, usedCents: 0, resetsAt: null, extraCents: 0, isStaff: false })
    await generateHomeVideo('a cat on a boat', homeVideoChoice(free))
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body))
    expect(body.model).toBe('minimax-h3-max')
    expect(body.options).toMatchObject({ duration: 5 })
  })

  it('turns a 402 into plain words with a usage code, not "Insufficient credits" (ENG-2249)', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'Insufficient credits' }, 402))
    const error = await generateHomeVideo('a cat on a boat').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(HomeGenerateError)
    expect((error as HomeGenerateError).message).toBe(HOME_OUT_OF_USAGE)
    expect((error as HomeGenerateError).code).toBe('usage')
  })
})
