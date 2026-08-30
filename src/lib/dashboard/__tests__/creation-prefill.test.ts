import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'
import { MAX_PROMPT_LENGTH } from '@/lib/ai/ai-image-models'
import { ILMU_TTS_MODEL, maxCharsFor } from '@/lib/ai/ai-voice-models'
import {
  consumeCreationPrefill,
  saveCreationPrefill,
} from '../creation-prefill'

describe('creation prefill', () => {
  beforeEach(() => {
    sessionStorage.clear()
    vi.restoreAllMocks()
  })

  it('consumes a matching image draft exactly once', () => {
    saveCreationPrefill({ mode: 'image', prompt: 'A jungle arch', referenceUrl: '/ref.jpg' })

    expect(consumeCreationPrefill('image')).toEqual({
      mode: 'image',
      prompt: 'A jungle arch',
      referenceUrl: '/ref.jpg',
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
    [{ mode: 'image', prompt: 'Valid', referenceUrl: 'http://example.com/ref.jpg' }],
    [{ mode: 'video', prompt: 'Valid', referenceUrl: 'javascript:alert(1)' }],
  ] as const)('does not persist invalid drafts: %o', (draft) => {
    saveCreationPrefill(draft)

    expect(consumeCreationPrefill(draft.mode)).toBeNull()
  })

  it('accepts HTTPS and local asset references only', () => {
    saveCreationPrefill({ mode: 'image', prompt: 'HTTPS', referenceUrl: 'https://cdn.example.com/ref.jpg' })
    expect(consumeCreationPrefill('image')).toMatchObject({ referenceUrl: 'https://cdn.example.com/ref.jpg' })

    saveCreationPrefill({ mode: 'video', prompt: 'Local', referenceUrl: '/references/ref.jpg' })
    expect(consumeCreationPrefill('video')).toMatchObject({ referenceUrl: '/references/ref.jpg' })
  })
})
