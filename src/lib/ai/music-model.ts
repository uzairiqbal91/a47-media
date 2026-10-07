import { MUSIC_CENTS } from '@/lib/usage/prices'
export type MusicTrackType = 'song' | 'background'
export type MusicLength = 'clip' | 'full'
export type MusicLyricMode = 'generated' | 'provided' | null
export type MusicStatus = 'queued' | 'generating' | 'completed' | 'failed' | 'indeterminate'

export interface MusicGenerationRecord {
  id: string
  status: MusicStatus
  track_type: MusicTrackType
  length: MusicLength
  brief: string
  lyric_mode: MusicLyricMode
  provided_lyrics: string | null
  generated_lyrics: string | null
  model: 'lyria-3-clip-preview' | 'lyria-3.5'
  credits_charged: number
  credits_refunded: boolean
  output_duration_sec: number | null
  created_at: string
  completed_at?: string | null
  error_code?: string | null
}

export interface PublicMusicGeneration {
  id: string
  status: MusicStatus
  submissionUnconfirmed?: boolean
  trackType: MusicTrackType
  length: MusicLength
  brief: string
  lyricMode: MusicLyricMode
  providedLyrics: string | null
  generatedLyrics: string | null
  model: 'lyria-3-clip-preview' | 'lyria-3.5'
  creditsCharged: number
  creditsRefunded: boolean
  outputDurationSeconds: number | null
  outputUrl: string | null
  createdAt: string
  completedAt: string | null
  errorMessage: string | null
}

export function musicModel(length: MusicLength): 'lyria-3-clip-preview' | 'lyria-3.5' {
  switch (length) {
    case 'clip': return 'lyria-3-clip-preview'
    case 'full': return 'lyria-3.5'
    default: throw new RangeError('Unsupported Music length')
  }
}

/** ENG-1142: usage cents, pinned in SQL (`create_music_generation`): clip 10, full 20. */
export function musicCredits(length: MusicLength): number {
  switch (length) {
    case 'clip': return MUSIC_CENTS.clip
    case 'full': return MUSIC_CENTS.full
    default: throw new RangeError('Unsupported Music length')
  }
}

export function serializePublicMusic(row: MusicGenerationRecord, outputUrl: string | null): PublicMusicGeneration {
  const errorMessage = row.status === 'indeterminate'
    ? 'Music generation is still being checked.'
    : row.status === 'failed'
      ? row.error_code === 'content_policy'
        ? 'Blocked by a content rule. Try a small change to the description or lyrics.'
        : 'Music generation failed. Please try again.'
      : null

  return {
    id: row.id,
    status: row.status,
    trackType: row.track_type,
    length: row.length,
    brief: row.brief,
    lyricMode: row.lyric_mode,
    providedLyrics: row.provided_lyrics,
    generatedLyrics: row.generated_lyrics,
    model: row.model,
    creditsCharged: row.credits_charged,
    creditsRefunded: row.credits_refunded,
    outputDurationSeconds: row.output_duration_sec,
    outputUrl: row.status === 'completed' ? outputUrl : null,
    createdAt: row.created_at,
    completedAt: row.completed_at ?? null,
    errorMessage,
  }
}
