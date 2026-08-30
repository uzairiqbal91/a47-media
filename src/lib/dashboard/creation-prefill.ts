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
  }
  if (!isCreatorMode(draft.mode)) return null

  if (draft.mode === 'voice') {
    return typeof draft.script === 'string' && draft.script.length <= maxCharsFor(ILMU_TTS_MODEL)
      ? { mode: 'voice', script: draft.script }
      : null
  }

  const maxPromptChars = draft.mode === 'image'
    ? MAX_PROMPT_LENGTH
    : AI_VIDEO_MODELS['seedance-2-0'].maxPromptChars
  return typeof draft.prompt === 'string' && draft.prompt.length <= maxPromptChars
    ? { mode: draft.mode, prompt: draft.prompt }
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
