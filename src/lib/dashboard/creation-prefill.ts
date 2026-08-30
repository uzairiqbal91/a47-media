import { MAX_PROMPT_LENGTH } from '@/lib/ai/ai-image-models'
import { AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'
import { ILMU_TTS_MODEL, maxCharsFor } from '@/lib/ai/ai-voice-models'
import {
  CREATOR_ONBOARDING_PREFILL_STORAGE_KEY,
  isCreatorMode,
  type CreatorMode,
  type OnboardingDraft,
} from '@/lib/onboarding/creator-onboarding'

const PREFILL_TTL_MS = 10 * 60 * 1000

type StoredCreationPrefill = {
  draft: OnboardingDraft
  expiresAt: number
}

function sanitizeVideoOptions(model: keyof typeof AI_VIDEO_MODELS, value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const source = value as Record<string, unknown>
  const definitions = AI_VIDEO_MODELS[model].options as Record<string, { type: string; choices?: readonly unknown[]; min?: number; max?: number; step?: number }>
  const safe: Record<string, unknown> = {}
  for (const [key, definition] of Object.entries(definitions)) {
    const candidate = source[key]
    if (candidate === undefined) continue
    if (definition.type === 'boolean' && typeof candidate === 'boolean') safe[key] = candidate
    else if (definition.choices?.includes(candidate)) safe[key] = candidate
    else if (definition.type === 'range' && typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= (definition.min ?? -Infinity) && candidate <= (definition.max ?? Infinity) && (!definition.step || Number.isInteger((candidate - (definition.min ?? 0)) / definition.step))) safe[key] = candidate
  }
  return safe
}

export function sanitizeVideoCreationPrefill(value: unknown): Extract<OnboardingDraft, { mode: 'video' }> | null {
  if (!value || typeof value !== 'object') return null
  const draft = value as { mode?: unknown; prompt?: unknown; model?: unknown; negativePrompt?: unknown; options?: unknown }
  if (draft.mode !== 'video' || typeof draft.prompt !== 'string') return null
  const model = typeof draft.model === 'string' && draft.model in AI_VIDEO_MODELS ? draft.model as keyof typeof AI_VIDEO_MODELS : null
  const maxPromptChars = model ? AI_VIDEO_MODELS[model].maxPromptChars : AI_VIDEO_MODELS['seedance-2-0'].maxPromptChars
  if (draft.prompt.length > maxPromptChars) return null
  if (!model) return { mode: 'video', prompt: draft.prompt }
  if (draft.negativePrompt !== undefined && (typeof draft.negativePrompt !== 'string' || draft.negativePrompt.length > AI_VIDEO_MODELS[model].maxNegativePromptChars)) return null
  const options = sanitizeVideoOptions(model, draft.options)
  return { mode: 'video', prompt: draft.prompt, model, ...(typeof draft.negativePrompt === 'string' && { negativePrompt: draft.negativePrompt }), ...(Object.keys(options).length > 0 && { options }) }
}

function getStorage(): Storage | null {
  return typeof window === 'undefined' ? null : window.sessionStorage
}

function sanitizeDraft(value: unknown): OnboardingDraft | null {
  if (!value || typeof value !== 'object') return null
  const draft = value as {
    mode?: unknown
    prompt?: unknown
    script?: unknown
    referenceUrl?: unknown
    model?: unknown
    negativePrompt?: unknown
    options?: unknown
  }
  if (!isCreatorMode(draft.mode)) return null

  if (draft.mode === 'voice') {
    return typeof draft.script === 'string' && draft.script.length <= maxCharsFor(ILMU_TTS_MODEL)
      ? { mode: 'voice', script: draft.script }
      : null
  }

  if (draft.mode === 'video') return sanitizeVideoCreationPrefill(draft)
  const maxPromptChars = MAX_PROMPT_LENGTH
  return typeof draft.prompt === 'string' && draft.prompt.length <= maxPromptChars
    ? { mode: 'image', prompt: draft.prompt }
    : null
}

export function saveCreationPrefill(draft: OnboardingDraft): void {
  const storage = getStorage()
  if (!storage) return

  storage.removeItem(CREATOR_ONBOARDING_PREFILL_STORAGE_KEY)
  const safeDraft = sanitizeDraft(draft)
  if (!safeDraft) return

  storage.setItem(
    CREATOR_ONBOARDING_PREFILL_STORAGE_KEY,
    JSON.stringify({ draft: safeDraft, expiresAt: Date.now() + PREFILL_TTL_MS } satisfies StoredCreationPrefill),
  )
}

export function consumeCreationPrefill<M extends CreatorMode>(mode: M): Extract<OnboardingDraft, { mode: M }> | null {
  const storage = getStorage()
  if (!storage) return null

  const raw = storage.getItem(CREATOR_ONBOARDING_PREFILL_STORAGE_KEY)
  if (!raw) return null

  try {
    const stored = JSON.parse(raw) as Partial<StoredCreationPrefill>
    const draft = sanitizeDraft(stored.draft)
    if (typeof stored.expiresAt !== 'number' || !Number.isFinite(stored.expiresAt) || stored.expiresAt <= Date.now() || !draft) {
      storage.removeItem(CREATOR_ONBOARDING_PREFILL_STORAGE_KEY)
      return null
    }
    if (draft.mode !== mode) return null

    storage.removeItem(CREATOR_ONBOARDING_PREFILL_STORAGE_KEY)
    return draft as Extract<OnboardingDraft, { mode: M }>
  } catch {
    storage.removeItem(CREATOR_ONBOARDING_PREFILL_STORAGE_KEY)
    return null
  }
}
