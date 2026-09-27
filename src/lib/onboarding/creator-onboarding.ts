import type { AudioScenePromptPart, AudioSceneReferenceSelection } from '@/lib/ai/audio-scene-model'

export type CreatorMode = 'image' | 'video' | 'voice'

export type SoundSceneOnboardingDraft = {
  mode: 'sound-scene'
  prompt: string
  durationSeconds?: number
  promptParts?: AudioScenePromptPart[]
  references?: AudioSceneReferenceSelection[]
  referenceLabels?: Record<string, string>
}

export type OnboardingDraft =
  | SoundSceneOnboardingDraft
  | { mode: 'music'; brief: string; trackType: 'song' | 'background'; length: 'clip' | 'full'; lyricMode: 'generated' | 'provided' | null; providedLyrics: string | null }
  | { mode: 'image'; prompt: string; referenceUrl?: string; sourceImageId?: string }
  | { mode: 'video'; prompt: string; referenceUrl?: string; sourceImageId?: string; model?: string; negativePrompt?: string; options?: Record<string, unknown> }
  | { mode: 'voice'; script: string }

export const CREATOR_ONBOARDING_PREFILL_STORAGE_KEY = 'a47.creator-creation-prefill'

export function isCreatorMode(value: unknown): value is CreatorMode {
  return value === 'image' || value === 'video' || value === 'voice'
}

export async function completeCreatorOnboarding(mode: CreatorMode | null): Promise<void> {
  const response = await fetch('/api/onboarding/complete', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode }),
  })

  if (!response.ok) {
    throw new Error('Unable to complete onboarding')
  }
}
