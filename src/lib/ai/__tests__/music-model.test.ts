import { describe, expect, it } from 'vitest'
import { musicCredits, musicModel, serializePublicMusic } from '../music-model'

describe('Music pricing and model selection', () => {
  it.each([
    // ENG-1142: usage cents, pinned in SQL `create_music_generation`.
    ['clip', 'lyria-3-clip-preview', 10],
    ['full', 'lyria-3.5', 20],
  ] as const)('maps %s to the server-owned model and usage cost', (length, model, credits) => {
    expect(musicModel(length)).toBe(model)
    expect(musicCredits(length)).toBe(credits)
  })

  it('rejects a length outside the paid product choices', () => {
    expect(() => musicModel('other' as never)).toThrow()
    expect(() => musicCredits('other' as never)).toThrow()
  })
})

it('publishes safe status and lyrics without internal storage or Google fields', () => {
  const result = serializePublicMusic({
    id: 'id-1', status: 'completed', track_type: 'song', length: 'full', brief: 'Warm indie pop',
    lyric_mode: 'generated', provided_lyrics: null, generated_lyrics: 'Sing through the night',
    model: 'lyria-3.5', credits_charged: 2, credits_refunded: false,
    output_duration_sec: 120, created_at: '2026-09-24T00:00:00Z',
    output_path: 'secret/path.mp3', interaction_id: 'private-google-id',
  } as never, 'https://signed.example/music.mp3')

  expect(result).toMatchObject({
    id: 'id-1', status: 'completed', generatedLyrics: 'Sing through the night',
    creditsCharged: 2, outputUrl: 'https://signed.example/music.mp3',
  })
  expect(JSON.stringify(result)).not.toContain('secret/path.mp3')
  expect(JSON.stringify(result)).not.toContain('private-google-id')
})

it('keeps a content-rule failure light and uses one line for every other failure', () => {
  const failed = (error_code: string) => serializePublicMusic({
    id: 'id-1', status: 'failed', track_type: 'song', length: 'clip', brief: 'Piano',
    lyric_mode: 'generated', provided_lyrics: null, generated_lyrics: null,
    model: 'lyria-3-clip-preview', credits_charged: 1, credits_refunded: true,
    output_duration_sec: null, created_at: '2026-09-24T00:00:00Z', error_code,
  }, null)
  expect(failed('content_policy').errorMessage).toBe('Blocked by a content rule. Try a small change to the description or lyrics.')
  for (const code of ['invalid_request', 'generation_failed', 'provider_not_configured', 'unknown']) {
    expect(failed(code).errorMessage).toBe('Music generation failed. Please try again.')
    expect(failed(code).errorMessage).not.toContain(code)
  }
})
