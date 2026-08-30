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

function isReferenceUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (value.startsWith('/') && !value.startsWith('//')) return true
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

function isValidDraft(value: unknown): value is OnboardingDraft {
  if (!value || typeof value !== 'object') return false
  const draft = value as {
    mode?: unknown
    prompt?: unknown
    script?: unknown
    referenceUrl?: unknown
  }
  if (!isCreatorMode(draft.mode)) return false
  if ('referenceUrl' in draft && draft.referenceUrl !== undefined && !isReferenceUrl(draft.referenceUrl)) return false

  if (draft.mode === 'voice') {
    return typeof draft.script === 'string' && draft.script.length <= maxCharsFor(ILMU_TTS_MODEL)
  }

  const maxPromptChars = draft.mode === 'image'
    ? MAX_PROMPT_LENGTH
    : AI_VIDEO_MODELS['seedance-2-0'].maxPromptChars
  return typeof draft.prompt === 'string' && draft.prompt.length <= maxPromptChars
}

export function saveCreationPrefill(draft: OnboardingDraft): void {
  const storage = getStorage()
  if (!storage) return

  storage.removeItem(CREATOR_ONBOARDING_PREFILL_STORAGE_KEY)
  if (!isValidDraft(draft)) return

  storage.setItem(
    CREATOR_ONBOARDING_PREFILL_STORAGE_KEY,
    JSON.stringify({ draft, expiresAt: Date.now() + PREFILL_TTL_MS } satisfies StoredCreationPrefill),
  )
}

export function consumeCreationPrefill<M extends CreatorMode>(mode: M): Extract<OnboardingDraft, { mode: M }> | null {
  const storage = getStorage()
  if (!storage) return null

  const raw = storage.getItem(CREATOR_ONBOARDING_PREFILL_STORAGE_KEY)
  if (!raw) return null

  try {
    const stored = JSON.parse(raw) as Partial<StoredCreationPrefill>
    if (typeof stored.expiresAt !== 'number' || !Number.isFinite(stored.expiresAt) || stored.expiresAt <= Date.now() || !isValidDraft(stored.draft)) {
      storage.removeItem(CREATOR_ONBOARDING_PREFILL_STORAGE_KEY)
      return null
    }
    if (stored.draft.mode !== mode) return null

    storage.removeItem(CREATOR_ONBOARDING_PREFILL_STORAGE_KEY)
    return stored.draft as Extract<OnboardingDraft, { mode: M }>
  } catch {
    storage.removeItem(CREATOR_ONBOARDING_PREFILL_STORAGE_KEY)
    return null
  }
}
