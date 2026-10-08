import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'
import { MAX_PROMPT_LENGTH } from '@/lib/ai/ai-image-models'
import { ILMU_TTS_MODEL, maxCharsFor } from '@/lib/ai/ai-voice-models'
import type { SoundSceneOnboardingDraft } from '@/lib/onboarding/creator-onboarding'
import {
  animateImageToVideoPrefill,
  consumeCreationPrefill,
  importInspirationReference,
  requestAnimateMotionPrompt,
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

  it('preserves a safe Music draft with provided lyrics for Make another', () => {
    const draft = { mode: 'music' as const, brief: 'Warm indie pop', trackType: 'song' as const,
      length: 'full' as const, lyricMode: 'provided' as const, providedLyrics: '[Verse]\nNew light' }
    saveCreationPrefill(draft)
    expect(consumeCreationPrefill('music')).toEqual(draft)
    expect(consumeCreationPrefill('music')).toBeNull()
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

  it('preserves a Supabase public storage reference URL for showcase items', () => {
    const referenceUrl = 'https://tizwxetsanhgrwuzldim.supabase.co/storage/v1/object/public/ai-generated-images/showcase/test-ref.png'
    saveCreationPrefill({ mode: 'video', prompt: 'A valid prompt', referenceUrl })

    expect(consumeCreationPrefill('video')).toEqual({
      mode: 'video',
      prompt: 'A valid prompt',
      referenceUrl,
    })
  })

  it('imports an allowlisted inspiration image through the studio upload endpoint', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(new Blob(['image']), { status: 200, headers: { 'content-type': 'image/webp' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ url: 'https://project.supabase.co/storage/v1/object/public/ai_images/user-1/inspiration.webp' }), { status: 200 }))
    vi.stubGlobal('fetch', fetch)

    await expect(importInspirationReference('/inspiration/images/monumental-gateway.webp', '/api/v1/ai-images/upload-reference')).resolves.toBe(
      'https://project.supabase.co/storage/v1/object/public/ai_images/user-1/inspiration.webp',
    )
    expect(fetch).toHaveBeenNthCalledWith(1, '/inspiration/images/monumental-gateway.webp')
    expect(fetch).toHaveBeenNthCalledWith(2, '/api/v1/ai-images/upload-reference', expect.objectContaining({ method: 'POST' }))
  })

  it('hands Animate in Video an empty prompt plus the source image', () => {
    const sourceImageId = '44444444-4444-4444-8444-444444444444'
    saveCreationPrefill(animateImageToVideoPrefill(sourceImageId))

    expect(consumeCreationPrefill('video')).toEqual({
      mode: 'video',
      prompt: '',
      sourceImageId,
    })
  })

  it('asks enhance-prompt for a motion starter and returns only the rewritten text', async () => {
    const firstFrameUrl = 'https://project.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/source.webp'
    const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({
      enhancedPrompt: 'Slow push in. Fabric lifts in the wind.',
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetch)

    await expect(requestAnimateMotionPrompt(firstFrameUrl)).resolves.toBe('Slow push in. Fabric lifts in the wind.')
    expect(fetch).toHaveBeenCalledWith('/api/v1/ai-videos/enhance-prompt', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        prompt: '',
        model: 'seedance-2-5',
        animateFromImage: true,
        firstFrameUrl,
        references: [{ type: 'image', role: 'first_frame', url: firstFrameUrl }],
      }),
    }))
  })

  it('returns null when the motion starter cannot be written', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Failed' }), { status: 500 })))
    await expect(requestAnimateMotionPrompt('https://project.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/source.webp')).resolves.toBeNull()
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

  it('keeps photos and videos from the original run when they are that publisher’s uploads', () => {
    const previous = process.env.NEXT_PUBLIC_SUPABASE_URL
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
    const ownerId = 'a69e93c4-894f-4cb3-8c49-24660d58f41e'
    const own = (file: string) => `https://project.supabase.co/storage/v1/object/public/ai_videos/${ownerId}/uploads/${file}`
    try {
      saveCreationPrefill({
        mode: 'video',
        prompt: 'A low pass under the Sepang roof',
        model: 'seedance-2-0',
        options: {
          ratio: 'adaptive',
          duration: 6,
          firstFrameUrl: own('frame.jpg'),
          lastFrameUrl: 'https://cdn.example/provider.png',
          referenceUrls: [own('gemini.jpg'), 'https://unsafe.example/gemini.png'],
          references: [
            { type: 'image', role: 'reference_image', url: own('car.jpg'), fileName: 'car.jpg', previewPath: `${ownerId}/uploads/face.png` },
            { type: 'video', role: 'reference_video', url: own('clip.mp4'), fileName: 'clip.mp4', durationSec: 6 },
            { type: 'image', role: 'reference_image', url: 'https://unsafe.example/ref.png' },
            { type: 'video', role: 'reference_image', url: own('wrong-type.mp4') },
            { type: 'image', role: 'style', url: own('style.jpg') },
            { type: 'image', role: 'reference_image', url: 'asset://portrait-1', previewPath: `${ownerId}/uploads/original.jpg`, fileName: 'original.jpg' },
          ],
        },
      } as any, ownerId)

      expect(consumeCreationPrefill('video')).toEqual({
        mode: 'video',
        prompt: 'A low pass under the Sepang roof',
        model: 'seedance-2-0',
        options: {
          ratio: 'adaptive',
          duration: 6,
          firstFrameUrl: own('frame.jpg'),
          referenceUrls: [own('gemini.jpg')],
          references: [
            { type: 'image', role: 'reference_image', url: own('car.jpg'), fileName: 'car.jpg' },
            { type: 'video', role: 'reference_video', url: own('clip.mp4'), fileName: 'clip.mp4', durationSec: 6 },
            { type: 'image', role: 'reference_image', url: own('original.jpg'), fileName: 'original.jpg' },
          ],
        },
      })
    } finally {
      process.env.NEXT_PUBLIC_SUPABASE_URL = previous
    }
  })

  it('drops the original uploads when the publisher id is missing or belongs to someone else', () => {
    const previous = process.env.NEXT_PUBLIC_SUPABASE_URL
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
    const ownerId = 'a69e93c4-894f-4cb3-8c49-24660d58f41e'
    const url = `https://project.supabase.co/storage/v1/object/public/ai_videos/${ownerId}/uploads/car.jpg`
    const options = { references: [{ type: 'image', role: 'reference_image', url, fileName: 'car.jpg' }] }
    try {
      saveCreationPrefill({ mode: 'video', prompt: 'Orbit', model: 'seedance-2-0', options } as any)
      expect(consumeCreationPrefill('video')).toEqual({ mode: 'video', prompt: 'Orbit', model: 'seedance-2-0' })

      saveCreationPrefill({ mode: 'video', prompt: 'Orbit', model: 'seedance-2-0', options } as any, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
      expect(consumeCreationPrefill('video')).toEqual({ mode: 'video', prompt: 'Orbit', model: 'seedance-2-0' })
    } finally {
      process.env.NEXT_PUBLIC_SUPABASE_URL = previous
    }
  })

  it('preserves owned videoUrl and imageUrls for Genjutsu motion transfer refinement', () => {
    const previous = process.env.NEXT_PUBLIC_SUPABASE_URL
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
    const ownerId = 'a69e93c4-894f-4cb3-8c49-24660d58f41e'
    const own = (file: string) => `https://project.supabase.co/storage/v1/object/public/ai_videos/${ownerId}/uploads/${file}`
    try {
      saveCreationPrefill({
        mode: 'video',
        prompt: 'Replace dancer',
        model: 'genjutsu-motion-transfer',
        options: {
          resolution: '1080p',
          videoUrl: own('dance.mp4'),
          imageUrls: [own('character.jpg')],
          sourceDurationSec: 10,
        },
      } as any, ownerId)

      expect(consumeCreationPrefill('video')).toEqual({
        mode: 'video',
        prompt: 'Replace dancer',
        model: 'genjutsu-motion-transfer',
        options: {
          resolution: '1080p',
          videoUrl: own('dance.mp4'),
          imageUrls: [own('character.jpg')],
          sourceDurationSec: 10,
        },
      })
    } finally {
      process.env.NEXT_PUBLIC_SUPABASE_URL = previous
    }
  })
})
