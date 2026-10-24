import { soundSceneCents } from '@/lib/usage/prices'
export const AUDIO_SCENE_MODEL = 'seed-audio-1.0' as const
export const AUDIO_SCENE_DURATION = { min: 5, max: 120, presets: [15, 30, 60, 90, 120] } as const
export const AUDIO_SCENE_MAX_PROMPT_CHARS = 3_000
export const AUDIO_SCENE_MAX_REFERENCES = 3
export const AUDIO_SCENE_MAX_REFERENCE_SECONDS = 30
export const AUDIO_SCENE_MAX_REFERENCE_BYTES = 10 * 1024 * 1024

export type AudioStudioMode = 'sound-scene' | 'voiceover' | 'music'
export type AudioSceneSourceMode = 'text' | 'image'
export type AudioSceneStatus = 'queued' | 'generating' | 'completed' | 'failed' | 'indeterminate' | 'cancelled'
export type AudioSceneReferenceKind = 'stock-voice' | 'cloned-voice' | 'upload' | 'voiceover' | 'sound-scene'

export type AudioScenePromptPart =
  | { type: 'text'; text: string }
  | { type: 'reference'; referenceKey: string }
  | { type: 'timing'; startMilliseconds: number; endMilliseconds: number }

export interface AudioSceneReferenceSelection {
  referenceKey: string
  clipStartSeconds: number
  clipDurationSeconds: number
}

export interface AudioSceneOutputConfig {
  speechRate: number
  loudness: number
  pitch: number
  format: 'mp3'
  sampleRate: 44_100
}

export interface AudioSceneGenerationRecord {
  id: string
  status: AudioSceneStatus
  prompt: string
  requested_duration_sec: number
  credits_charged: number
  credits_refunded: boolean
  source_mode: AudioSceneSourceMode
  model: string
  created_at: string
  completed_at: string | null
  output_duration_sec: number | null
  error_code?: string | null
  error_message?: string | null
}

export interface PublicAudioScene {
  id: string
  status: AudioSceneStatus
  prompt: string
  requestedDurationSeconds: number
  outputDurationSeconds: number | null
  creditsCharged: number
  creditsRefunded: boolean
  sourceMode: AudioSceneSourceMode
  model: string
  createdAt: string
  completedAt: string | null
  outputUrl: string | null
  errorMessage: string | null
}

export function calculateAudioSceneCredits(requestedDurationSeconds: number): number {
  if (!Number.isInteger(requestedDurationSeconds) || requestedDurationSeconds < 5 || requestedDurationSeconds > 120) {
    throw new RangeError('Requested duration must be between 5 and 120 seconds.')
  }
  // ENG-1142: 1 cent a second (min 1), pinned in SQL (`create_audio_scene_generation`).
  return soundSceneCents(requestedDurationSeconds)
}

export function parseAudioStudioMode(value: string | null, soundSceneEnabled: boolean, musicEnabled = false): AudioStudioMode {
  if (value === 'voiceover') return 'voiceover'
  if (value === 'sound-scene' && soundSceneEnabled) return 'sound-scene'
  if (value === 'music' && musicEnabled) return 'music'
  return soundSceneEnabled ? 'sound-scene' : 'voiceover'
}

function getSafeAudioSceneErrorMessage(generation: AudioSceneGenerationRecord): string | null {
  if (generation.error_code === 'content_policy') {
    return 'This request could not be completed because of content restrictions.'
  }
  if (generation.error_code === 'invalid_request') {
    return 'This request could not be processed.'
  }
  if (generation.error_code === 'provider_unavailable' || generation.error_code === 'provider_timeout') {
    return 'Audio generation is temporarily unavailable. Please try again.'
  }
  if (generation.status === 'indeterminate') {
    return 'Audio generation is still being checked.'
  }
  if (generation.status === 'failed') {
    return 'Audio generation failed. Please try again.'
  }
  return null
}

export function serializePublicAudioScene(
  generation: AudioSceneGenerationRecord,
  outputUrl: string | null,
): PublicAudioScene {
  return {
    id: generation.id,
    status: generation.status,
    prompt: generation.prompt,
    requestedDurationSeconds: generation.requested_duration_sec,
    outputDurationSeconds: generation.output_duration_sec,
    creditsCharged: generation.credits_charged,
    creditsRefunded: generation.credits_refunded,
    sourceMode: generation.source_mode,
    model: generation.model,
    createdAt: generation.created_at,
    completedAt: generation.completed_at,
    outputUrl,
    errorMessage: getSafeAudioSceneErrorMessage(generation),
  }
}
