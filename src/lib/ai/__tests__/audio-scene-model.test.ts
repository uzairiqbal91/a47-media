import { describe, expect, it } from 'vitest'
import {
  AUDIO_SCENE_DURATION,
  AUDIO_SCENE_MAX_PROMPT_CHARS,
  AUDIO_SCENE_MAX_REFERENCE_BYTES,
  AUDIO_SCENE_MAX_REFERENCE_SECONDS,
  AUDIO_SCENE_MAX_REFERENCES,
  calculateAudioSceneCredits,
  parseAudioStudioMode,
  serializePublicAudioScene,
  type AudioScenePromptPart,
} from '../audio-scene-model'

describe('audio scene limits', () => {
  it('exposes the supported generation and reference limits', () => {
    expect(AUDIO_SCENE_DURATION).toEqual({ min: 5, max: 120, presets: [15, 30, 60, 90, 120] })
    expect(AUDIO_SCENE_MAX_PROMPT_CHARS).toBe(3_000)
    expect(AUDIO_SCENE_MAX_REFERENCES).toBe(3)
    expect(AUDIO_SCENE_MAX_REFERENCE_SECONDS).toBe(30)
    expect(AUDIO_SCENE_MAX_REFERENCE_BYTES).toBe(10 * 1024 * 1024)
  })
})

describe('audio scene prompt parts', () => {
  it('accepts text, reference, and timing instructions', () => {
    const promptParts: AudioScenePromptPart[] = [
      { type: 'text', text: 'Rainy cafe' },
      { type: 'reference', referenceKey: 'voice:1' },
      { type: 'timing', startMilliseconds: 5_000, endMilliseconds: 7_500 },
    ]

    expect(promptParts).toHaveLength(3)
  })
})

describe('calculateAudioSceneCredits', () => {
  // ENG-1142: 1 cent of usage a second (pinned in SQL `create_audio_scene_generation`).
  it.each([[5, 5], [30, 30], [31, 31], [60, 60], [61, 61], [90, 90], [91, 91], [120, 120]])(
    'charges %i seconds as %i cents',
    (seconds, credits) => expect(calculateAudioSceneCredits(seconds)).toBe(credits),
  )

  it.each([0, 4, 5.5, NaN, 121])('rejects unsupported duration %s', seconds => {
    expect(() => calculateAudioSceneCredits(seconds)).toThrow('between 5 and 120 seconds')
  })
})

describe('parseAudioStudioMode', () => {
  it('defaults enabled users to Sound Scene', () => {
    expect(parseAudioStudioMode(null, true)).toBe('sound-scene')
  })

  it('preserves an explicit Voiceover link', () => {
    expect(parseAudioStudioMode('voiceover', true)).toBe('voiceover')
  })

  it('opens Music only for enabled users without changing the default', () => {
    expect(parseAudioStudioMode(null, true, true)).toBe('sound-scene')
    expect(parseAudioStudioMode('music', true, true)).toBe('music')
    expect(parseAudioStudioMode('music', true, false)).toBe('sound-scene')
    expect(parseAudioStudioMode('music', false, true)).toBe('music')
  })
})

it('never serializes storage coordinates or workflow ids', () => {
  expect(serializePublicAudioScene({
    id: 'generation-1',
    status: 'completed',
    prompt: 'Rainy cafe',
    requested_duration_sec: 30,
    credits_charged: 1,
    credits_refunded: false,
    source_mode: 'text',
    model: 'seed-audio-1.0',
    created_at: '2026-09-15T00:00:00.000Z',
    completed_at: '2026-09-15T00:00:10.000Z',
    output_duration_sec: 29.8,
    storage_path: 'private/path.mp3',
    provider_payload: { request: 'private' },
    workflow_run_id: 'run-1',
    input_signed_url: 'https://private.example/input.mp3',
  } as never, 'signed-url')).toEqual({
    id: 'generation-1',
    status: 'completed',
    prompt: 'Rainy cafe',
    requestedDurationSeconds: 30,
    outputDurationSeconds: 29.8,
    creditsCharged: 1,
    creditsRefunded: false,
    sourceMode: 'text',
    model: 'seed-audio-1.0',
    createdAt: '2026-09-15T00:00:00.000Z',
    completedAt: '2026-09-15T00:00:10.000Z',
    outputUrl: 'signed-url',
    errorMessage: null,
  })
})

it('replaces provider error details with safe public text', () => {
  const providerError = 'Seed Audio rejected sk-live-provider-secret at private/audio-scenes/input.mp3'

  const generation = serializePublicAudioScene({
    id: 'generation-2',
    status: 'failed',
    prompt: 'Rainy cafe',
    requested_duration_sec: 30,
    credits_charged: 1,
    credits_refunded: false,
    source_mode: 'text',
    model: 'seed-audio-1.0',
    created_at: '2026-09-15T00:00:00.000Z',
    completed_at: '2026-09-15T00:00:10.000Z',
    output_duration_sec: null,
    error_message: providerError,
  }, null)

  expect(generation.errorMessage).toBe('Audio generation failed. Please try again.')
  expect(JSON.stringify(generation)).not.toContain('sk-live-provider-secret')
  expect(JSON.stringify(generation)).not.toContain('private/audio-scenes/input.mp3')
})
