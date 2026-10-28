import type {
  AudioScenePromptPart,
  AudioSceneReferenceSelection,
} from '@/lib/ai/audio-scene-model'

/**
 * What "use this inspiration" hands a studio: the prompt and settings to prefill.
 * It lived in InspirationVariationSheet, the old look's inspiration card, until ENG-1716 removed it.
 */
export type InspirationVariation = {
  mode: 'image' | 'video'
  prompt: string
  shape: string
  count: number
  referenceUrl?: string
  model?: string
  options?: Record<string, unknown>
} | {
  mode: 'sound-scene'
  prompt: string
  durationSeconds: number
  promptParts: AudioScenePromptPart[]
  references: AudioSceneReferenceSelection[]
  referenceLabels: Record<string, string>
}
