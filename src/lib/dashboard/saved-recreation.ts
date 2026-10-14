import type { ImageModelId, ImageSize, GptImage2Quality } from '@/lib/ai/ai-image-models'
import type { AudioSceneOutputConfig, AudioScenePromptPart, AudioSceneReferenceSelection, AudioSceneSourceMode } from '@/lib/ai/audio-scene-model'
import type { PublicMusicGeneration } from '@/lib/ai/music-model'
import type { OnboardingDraft } from '@/lib/onboarding/creator-onboarding'
import type { MediaLibraryItem } from '@/lib/media-library/types'

export interface ImageRecreation {
  kind: 'image'
  id: string
  prompt: string
  negativePrompt: string
  model: ImageModelId
  size: ImageSize
  quality: GptImage2Quality | null
  references: string[]
  count: number
}
export interface VideoRecreation {
  kind: 'video'
  id: string
  ownerId: string
  draft: Extract<OnboardingDraft, { mode: 'video' }>
}
export interface VoiceRecreation {
  kind: 'voiceover'
  id: string
  script: string
  model: string
  voiceId: string
}
export interface SoundSceneRecreation {
  kind: 'sound-scene'
  id: string
  prompt: string
  sourceMode: AudioSceneSourceMode
  durationSeconds: number
  promptParts: AudioScenePromptPart[]
  references: AudioSceneReferenceSelection[]
  referenceLabels: Record<string, string>
  config: AudioSceneOutputConfig
  imageAsset: { id: string; displayName: string; previewUrl: string } | null
}
export type MusicRecreation = Pick<PublicMusicGeneration, 'id' | 'brief' | 'trackType' | 'length' | 'lyricMode' | 'providedLyrics'> & { kind: 'music' }
export type SavedRecreation = ImageRecreation | VideoRecreation | VoiceRecreation | SoundSceneRecreation | MusicRecreation

export function savedRecreationUrl(kind: SavedRecreation['kind'], id: string): string {
  const suffix = `recreate=${encodeURIComponent(id)}`
  return kind === 'image' ? `/dashboard/ai-images?${suffix}`
    : kind === 'video' ? `/dashboard/ai-videos?${suffix}`
      : `/dashboard/ai-audio?mode=${kind}&${suffix}`
}

/** AI Avatar videos, story narration and reel voiceovers have no studio to recreate them in (ENG-1309). */
export function canRecreateLibraryItem(item: Pick<MediaLibraryItem, 'type' | 'model' | 'audioSourceKind'>): boolean {
  if (item.type === 'video') return item.model !== 'AI Avatar'
  if (item.type === 'voice') return !item.audioSourceKind || ['voiceover', 'sound-scene', 'music'].includes(item.audioSourceKind)
  return true
}
