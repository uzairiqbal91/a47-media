import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'
import { MAX_PROMPT_LENGTH } from '@/lib/ai/ai-image-models'
import { ILMU_TTS_MODEL, maxCharsFor } from '@/lib/ai/ai-voice-models'
import type { SoundSceneOnboardingDraft } from '@/lib/onboarding/creator-onboarding'
import {
  consumeCreationPrefill,
  importInspirationReference,
  saveCreationPrefill,
} from '../creation-prefill'

describe('creation prefill', () => {
  beforeEach(() => {
    sessionStorage.clear()
    vi.restoreAllMocks()
  })

  it('consumes a matching image prompt with an approved inspiration reference exactly once', () => {
    saveCreationPrefill({ mode: 'image', prompt: 'A jungle arch', referenceUrl: '/inspiration/images/monumental-gateway.webp' })

    expect(consumeCreationPrefill('image')).toEqual({
      mode: 'image',
      prompt: 'A jungle arch',
      referenceUrl: '/inspiration/images/monumental-gateway.webp',
    })
    expect(consumeCreationPrefill('image')).toBeNull()
  })

  it('does not consume a draft in the wrong studio', () => {
    saveCreationPrefill({ mode: 'video', prompt: 'A slow orbit around Earth' })

    expect(consumeCreationPrefill('image')).toBeNull()
    expect(consumeCreationPrefill('video')).toEqual({
      mode: 'video',
      prompt: 'A slow orbit around Earth',
    })
  })

  it('preserves a validated structured sound-scene draft', () => {
    const draft: SoundSceneOnboardingDraft = {
      mode: 'sound-scene',
      prompt: 'Rain. [2.0s:12.0s]Narrator speaks.',
      durationSeconds: 45,
      promptParts: [
        { type: 'text', text: 'Rain. ' },
        { type: 'timing', startMilliseconds: 2_000, endMilliseconds: 12_000 },
        { type: 'reference', referenceKey: 'stock-voice:ilmu-male-1' },
      ],
      references: [{ referenceKey: 'stock-voice:ilmu-male-1', clipStartSeconds: 0, clipDurationSeconds: 3 }],
      referenceLabels: { 'stock-voice:ilmu-male-1': 'Malaysian Male' },
    }

    saveCreationPrefill(draft)

    expect(consumeCreationPrefill('sound-scene')).toEqual(draft)
  })

  it('normalizes structured sound-scene UUID references and their labels together', () => {
    const referenceKey = 'upload:ABCDEF12-3456-4789-ABCD-ABCDEF123456'
    saveCreationPrefill({
      mode: 'sound-scene',
      prompt: '@Upload',
      durationSeconds: 30,
      promptParts: [{ type: 'reference', referenceKey }],
      references: [{ referenceKey, clipStartSeconds: 0, clipDurationSeconds: 3 }],
      referenceLabels: { [referenceKey]: 'Upload' },
    })

    const normalizedKey = referenceKey.toLowerCase()
    expect(consumeCreationPrefill('sound-scene')).toEqual({
      mode: 'sound-scene',
      prompt: '@Upload',
      durationSeconds: 30,
      promptParts: [{ type: 'reference', referenceKey: normalizedKey }],
      references: [{ referenceKey: normalizedKey, clipStartSeconds: 0, clipDurationSeconds: 3 }],
      referenceLabels: { [normalizedKey]: 'Upload' },
    })
  })

  it('clears drafts after ten minutes', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000)
    saveCreationPrefill({ mode: 'voice', script: 'A brief voiceover.' })
    vi.spyOn(Date, 'now').mockReturnValue(1_000 + 10 * 60 * 1000 + 1)

    expect(consumeCreationPrefill('voice')).toBeNull()
  })

  it.each([
    [{ mode: 'image', prompt: 'x'.repeat(MAX_PROMPT_LENGTH + 1) }],
    [{ mode: 'video', prompt: 'x'.repeat(AI_VIDEO_MODELS['seedance-2-0'].maxPromptChars + 1) }],
    [{ mode: 'voice', script: 'x'.repeat(maxCharsFor(ILMU_TTS_MODEL) + 1) }],
  ] as const)('does not persist invalid drafts: %o', (draft) => {
    saveCreationPrefill(draft)

    expect(consumeCreationPrefill(draft.mode)).toBeNull()
  })

  it.each([
    ['an arbitrary HTTPS URL', 'https://cdn.example.com/ref.jpg'],
    ['a root-relative URL', '/references/ref.jpg'],
    ['a backslash URL parsing bypass', '/\\\\cdn.example.test/ref.jpg'],
  ])('omits %s instead of prefilling an API-rejected reference', (_label, referenceUrl) => {
    saveCreationPrefill({ mode: 'video', prompt: 'A valid prompt', referenceUrl })

    expect(consumeCreationPrefill('video')).toEqual({ mode: 'video', prompt: 'A valid prompt' })
  })

  it('imports an allowlisted inspiration image through the studio upload endpoint', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(new Blob(['image']), { status: 200, headers: { 'content-type': 'image/webp' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ url: 'https://project.supabase.co/storage/v1/object/public/ai_images/user-1/inspiration.webp' }), { status: 200 }))
    vi.stubGlobal('fetch', fetch)

    await expect(importInspirationReference('/inspiration/images/monumental-gateway.webp', '/api/ai-images/upload-reference')).resolves.toBe(
      'https://project.supabase.co/storage/v1/object/public/ai_images/user-1/inspiration.webp',
    )
    expect(fetch).toHaveBeenNthCalledWith(1, '/inspiration/images/monumental-gateway.webp')
    expect(fetch).toHaveBeenNthCalledWith(2, '/api/ai-images/upload-reference', expect.objectContaining({ method: 'POST' }))
  })

  it('keeps an original video model, supported settings, and negative prompt while stripping media URLs', () => {
    saveCreationPrefill({
      mode: 'video', prompt: 'A slow orbit around Earth', model: 'seedance-2-0', negativePrompt: 'text overlays',
      options: { ratio: '9:16', duration: 8, resolution: '1080p', quantity: 2, generateAudio: true, firstFrameUrl: 'https://unsafe.example/frame.png', references: [{ url: 'https://unsafe.example/ref.png' }], unknown: 'drop me' },
    } as any)

    expect(consumeCreationPrefill('video')).toEqual({
      mode: 'video', prompt: 'A slow orbit around Earth', model: 'seedance-2-0', negativePrompt: 'text overlays',
      options: { ratio: '9:16', duration: 8, resolution: '1080p', quantity: 2, generateAudio: true },
    })
  })
})
