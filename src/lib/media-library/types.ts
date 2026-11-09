export const mediaTypes = ['image', 'video', 'voice'] as const
export type MediaType = (typeof mediaTypes)[number]
export type AudioSourceKind = 'voiceover' | 'sound-scene' | 'music' | 'story-voice' | 'reel-voice'
export type SocialLibraryFilter = 'all' | 'posted' | 'not-posted' | 'drafts'
export type MediaSocialState = { hasDraft: boolean; posts: Array<{ platform: string; status: string; url: string | null }> }
export type MediaSort = 'newest' | 'oldest'
export interface MediaMetadata { display_name: string | null; is_favorite: boolean }
export interface MediaLibraryItem {
  audioSourceKind?: AudioSourceKind
  requestedDurationSeconds?: number | null
  creditsCharged?: number | null
  musicTrackType?: 'song' | 'background'
  musicLength?: 'clip' | 'full'
  musicLyricMode?: 'generated' | 'provided' | null
  submissionUnconfirmed?: boolean
  musicLyrics?: string | null
  musicLyricsLabel?: 'Lyrics' | 'Provided lyrics' | null
  key: string; id: string; type: MediaType; title: string; createdAt: string
  status: string; refunded: boolean; isFavorite: boolean; mediaUrl: string | null
  /** Still from this generation's saved first frame or reference image. */
  posterUrl?: string | null
  durationSeconds: number | null; prompt: string | null; model: string | null
  provider?: string | null; queuePosition?: number | null; errorMessage?: string | null
  /** Copy state for a finished video. Pending still copies. Failed is final. */
  reuploadStatus?: string | null
  modelLabel?: string | null; voiceLabel?: string | null
  negativePrompt?: string | null; videoOptions?: Record<string, unknown> | null
  /** Publisher who owns this video's uploads. Used only while preparing Refine. */
  ownerId?: string
  /** Explicit creator-source capability; avatars and workspace videos are excluded. */
  socialEligible?: boolean
  social?: MediaSocialState
  seedanceDraftRole?: 'preview' | 'final' | null
  /** "Charged $3.36. $8.61 of your hold was returned." once a Seedance 2.5 video settles (ENG-1334). */
  usageChargeLine?: string | null
}
export interface MediaLibraryCursor { v: 1; positions: Partial<Record<MediaType, { createdAt: string; id: string }>>; fingerprint: string }
export interface MediaLibraryFilters { type: MediaType | 'all'; favorite: boolean; query: string; sort: MediaSort; social?: SocialLibraryFilter; limit: number; fingerprint: string }
