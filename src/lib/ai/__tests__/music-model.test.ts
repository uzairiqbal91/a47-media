import { describe, expect, it } from 'vitest'
import { musicCredits, musicModel, serializePublicMusic } from '../music-model'

describe('Music pricing and model selection', () => {
  it.each([
    ['clip', 'lyria-3-clip-preview', 1],
    ['full', 'lyria-3.5', 2],
  ] as const)('maps %s to the server-owned model and credit cost', (length, model, credits) => {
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
