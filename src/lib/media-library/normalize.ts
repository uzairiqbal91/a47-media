import { videoStillFromOptions } from '@/lib/ai/video-still'
import { seedanceChargeLine } from '@/lib/ai/seedance-charge-note'
import { canonicalizeLibraryTimestamp } from './query'
import type { MediaLibraryItem, MediaMetadata, MediaType } from './types'
import { getStockVoice, getVoiceModel } from '@/lib/ai/ai-voice-models'
import { VOICE_CLONE_MODEL_BY_ADAPTER } from '@/lib/ai/voice-clones'

const title = (value: unknown, fallback: string) => {
  const text = typeof value === 'string' && value.trim() ? value.trim() : fallback
  return text.length > 78 ? `${text.slice(0, 77)}…` : text
}
const base = (type: MediaType, row: Record<string, unknown>, metadata: MediaMetadata | null, fallback: string, mediaUrl: string | null): MediaLibraryItem => ({
  key: `${type}:${row.id}`, id: String(row.id), type, title: title(metadata?.display_name, fallback),
  createdAt: canonicalizeLibraryTimestamp(String(row.created_at)) ?? String(row.created_at), status: String(row.status), refunded: row.credits_refunded === true,
  isFavorite: metadata?.is_favorite === true, mediaUrl, durationSeconds: typeof row.duration_sec === 'number' ? row.duration_sec : null,
  prompt: typeof row.prompt === 'string' ? row.prompt : typeof row.input_text === 'string' ? row.input_text : null,
  model: typeof row.model === 'string' ? row.model : null,
})
function seedanceDraftRole(value: unknown): 'preview' | 'final' | null {
  return value === 'preview' || value === 'final' ? value : null
}

export const normalizeImage = (row: Record<string, unknown>, metadata: MediaMetadata | null): MediaLibraryItem => ({
  ...base('image', row, metadata, String(row.prompt ?? 'Untitled image'), typeof row.image_url === 'string' ? row.image_url : null),
  posterUrl: typeof row.thumbnail_url === 'string' ? row.thumbnail_url : null,
})
export const normalizeVideo = (row: Record<string, unknown>, metadata: MediaMetadata | null): MediaLibraryItem => ({
  ...base('video', row, metadata, String(row.prompt ?? 'Untitled video'), typeof row.video_url === 'string' ? row.video_url : null),
  provider: typeof row.provider === 'string' ? row.provider : null,
  queuePosition: typeof row.queue_position === 'number' ? row.queue_position : null,
  errorMessage: typeof row.error_message === 'string' ? row.error_message : null,
  reuploadStatus: typeof row.reupload_status === 'string' ? row.reupload_status : null,
  negativePrompt: typeof row.negative_prompt === 'string' ? row.negative_prompt : null,
  videoOptions: row.options && typeof row.options === 'object' && !Array.isArray(row.options) ? row.options as Record<string, unknown> : null,
  posterUrl: videoStillFromOptions(row.options),
  ...(typeof row.publisher_id === 'string' && row.publisher_id ? { ownerId: row.publisher_id } : {}),
  seedanceDraftRole: seedanceDraftRole(row.seedance_draft_role),
  usageChargeLine: typeof row.credit_cost === 'number' ? seedanceChargeLine({
    model: String(row.model ?? ''),
    status: row.status as 'completed',
    credit_cost: row.credit_cost,
    usage_reconciliation_status: typeof row.usage_reconciliation_status === 'string'
      ? row.usage_reconciliation_status as 'applied'
      : null,
    options: row.options && typeof row.options === 'object' && !Array.isArray(row.options) ? row.options as Record<string, unknown> : {},
  }) : null,
  socialEligible: row.client_workspace_id === null && row.status === 'completed' && typeof row.publisher_id === 'string' && seedanceDraftRole(row.seedance_draft_role) !== 'preview',
  ...(Array.isArray(row.creator_video_social_posts) ? { social: {
    hasDraft: Array.isArray(row.creator_video_social_drafts) ? row.creator_video_social_drafts.length > 0 : Boolean(row.creator_video_social_drafts),
    posts: row.creator_video_social_posts as Array<{ platform: string; status: string; url: string | null }>,
  } } : {}),
})
export const normalizeVoice = (row: Record<string, unknown>, metadata: MediaMetadata | null, signedUrl: string | null) => {
  const item = base('voice', row, metadata, String(row.input_text ?? 'Untitled voiceover'), signedUrl)
  const modelId = typeof row.model === 'string' ? row.model : ''
  const voiceId = typeof row.voice_id === 'string' ? row.voice_id : ''
  const configuredModel = getVoiceModel(modelId)
  const isCloneModel = Object.values(VOICE_CLONE_MODEL_BY_ADAPTER).includes(modelId as (typeof VOICE_CLONE_MODEL_BY_ADAPTER)[keyof typeof VOICE_CLONE_MODEL_BY_ADAPTER])
  const savedVoiceLabel = typeof row.voice_label === 'string' && row.voice_label.trim() ? row.voice_label.trim() : null

  return {
    ...item,
    audioSourceKind: 'voiceover' as const,
    errorMessage: typeof row.error_message === 'string' ? row.error_message : null,
    modelLabel: configuredModel?.name ?? (isCloneModel ? 'Qwen Voice Clone' : 'Voice model'),
    provider: configuredModel?.provider ?? (isCloneModel ? 'qwen' : null),
    voiceLabel: savedVoiceLabel ?? getStockVoice(modelId, voiceId)?.label ?? 'Legacy voice',
  }
}
export const normalizeSoundScene = (row: Record<string, unknown>, metadata: MediaMetadata | null, signedUrl: string | null): MediaLibraryItem => ({
  ...base('voice', row, metadata, String(row.prompt ?? 'Untitled sound scene'), signedUrl),
  key: `voice:sound-scene:${row.id}`,
  audioSourceKind: 'sound-scene',
  provider: 'byteplus',
  modelLabel: 'Seed Audio 1.0',
  durationSeconds: typeof row.output_duration_sec === 'number' ? row.output_duration_sec : null,
  requestedDurationSeconds: typeof row.requested_duration_sec === 'number' ? row.requested_duration_sec : null,
  creditsCharged: typeof row.credits_charged === 'number' ? row.credits_charged : null,
})
export const normalizeMusic = (row: Record<string, unknown>, metadata: MediaMetadata | null, signedUrl: string | null): MediaLibraryItem => {
  const generated = typeof row.generated_lyrics === 'string' && row.generated_lyrics.trim() ? row.generated_lyrics : null
  const provided = typeof row.provided_lyrics === 'string' && row.provided_lyrics.trim() ? row.provided_lyrics : null
  return {
    ...base('voice', row, metadata, String(row.brief ?? 'Untitled music'), signedUrl),
    key: `voice:music:${row.id}`,
    audioSourceKind: 'music',
    provider: 'google',
    modelLabel: row.model === 'lyria-3.5' ? 'Lyria 3.5' : 'Lyria 3 Clip',
    prompt: typeof row.brief === 'string' ? row.brief : null,
    durationSeconds: typeof row.output_duration_sec === 'number' ? row.output_duration_sec : null,
    creditsCharged: typeof row.credits_charged === 'number' ? row.credits_charged : null,
    musicTrackType: row.track_type === 'song' ? 'song' : 'background',
    musicLength: row.length === 'full' ? 'full' : 'clip',
    musicLyricMode: row.lyric_mode === 'provided' ? 'provided' : row.lyric_mode === 'generated' ? 'generated' : null,
    musicLyrics: generated ?? provided,
    musicLyricsLabel: generated ? 'Lyrics' : provided ? 'Provided lyrics' : null,
  }
}
export const mergeMediaItems = (items: MediaLibraryItem[], sort: 'newest' | 'oldest' = 'newest') => [...items].sort((a, b) => {
  const date = a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
  return sort === 'newest' ? -date : date
})
