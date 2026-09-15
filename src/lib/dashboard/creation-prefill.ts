import { MAX_PROMPT_LENGTH } from '@/lib/ai/ai-image-models'
import { AUDIO_SCENE_MAX_PROMPT_CHARS } from '@/lib/ai/audio-scene-model'
import { AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'
import { ILMU_TTS_MODEL, maxCharsFor } from '@/lib/ai/ai-voice-models'
import {
  CREATOR_ONBOARDING_PREFILL_STORAGE_KEY,
  isCreatorMode,
  type OnboardingDraft,
} from '@/lib/onboarding/creator-onboarding'
import { inspirationCatalog } from '@/lib/dashboard/inspiration-catalog'

const PREFILL_TTL_MS = 10 * 60 * 1000

type StoredCreationPrefill = {
  draft: OnboardingDraft
  expiresAt: number
}

const INSPIRATION_REFERENCE_URLS = new Set(
  inspirationCatalog.map((item) => item.type === 'video' ? item.posterSrc : item.previewSrc).filter((url): url is string => Boolean(url)),
)

function isInspirationReferenceUrl(value: unknown): value is string {
  return typeof value === 'string' && INSPIRATION_REFERENCE_URLS.has(value)
}

function isSourceImageId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

export async function importInspirationReference(referenceUrl: string, uploadEndpoint: string): Promise<string> {
  if (!isInspirationReferenceUrl(referenceUrl)) throw new Error('Invalid inspiration reference')

  const assetResponse = await fetch(referenceUrl)
  if (!assetResponse.ok) throw new Error('Unable to load inspiration reference')

  const asset = await assetResponse.blob()
  if (!asset.type.startsWith('image/')) throw new Error('Inspiration reference must be an image')

  const upload = new FormData()
  upload.append('file', new File([asset], 'inspiration-reference.webp', { type: asset.type }))
  const uploadResponse = await fetch(uploadEndpoint, { method: 'POST', body: upload })
  const uploaded = await uploadResponse.json().catch(() => null) as { url?: unknown } | null
  if (!uploadResponse.ok || !uploaded || typeof uploaded.url !== 'string') throw new Error('Unable to import inspiration reference')
  return uploaded.url
}

export async function importCreationReference(sourceImageId: string, uploadEndpoint: string): Promise<string> {
  if (!isSourceImageId(sourceImageId)) throw new Error('Invalid source image')
  const response = await fetch(uploadEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sourceImageId }),
  })
  const body = await response.json().catch(() => null) as { url?: unknown } | null
  if (!response.ok || !body || typeof body.url !== 'string') throw new Error('Unable to import source image')
  return body.url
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
  const draft = value as { mode?: unknown; prompt?: unknown; referenceUrl?: unknown; sourceImageId?: unknown; model?: unknown; negativePrompt?: unknown; options?: unknown }
  if (draft.mode !== 'video' || typeof draft.prompt !== 'string') return null
  const model = typeof draft.model === 'string' && draft.model in AI_VIDEO_MODELS ? draft.model as keyof typeof AI_VIDEO_MODELS : null
  const maxPromptChars = model ? AI_VIDEO_MODELS[model].maxPromptChars : AI_VIDEO_MODELS['seedance-2-0'].maxPromptChars
  if (draft.prompt.length > maxPromptChars) return null
  if (!model) return { mode: 'video', prompt: draft.prompt, ...(isInspirationReferenceUrl(draft.referenceUrl) && { referenceUrl: draft.referenceUrl }), ...(isSourceImageId(draft.sourceImageId) && { sourceImageId: draft.sourceImageId }) }
  if (draft.negativePrompt !== undefined && (typeof draft.negativePrompt !== 'string' || draft.negativePrompt.length > AI_VIDEO_MODELS[model].maxNegativePromptChars)) return null
  const options = sanitizeVideoOptions(model, draft.options)
  return { mode: 'video', prompt: draft.prompt, model, ...(isInspirationReferenceUrl(draft.referenceUrl) && { referenceUrl: draft.referenceUrl }), ...(isSourceImageId(draft.sourceImageId) && { sourceImageId: draft.sourceImageId }), ...(typeof draft.negativePrompt === 'string' && { negativePrompt: draft.negativePrompt }), ...(Object.keys(options).length > 0 && { options }) }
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
    sourceImageId?: unknown
    model?: unknown
    negativePrompt?: unknown
    options?: unknown
  }
  if (draft.mode === 'sound-scene') {
    return typeof draft.prompt === 'string' && draft.prompt.length <= AUDIO_SCENE_MAX_PROMPT_CHARS
      ? { mode: 'sound-scene', prompt: draft.prompt }
      : null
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
    ? { mode: 'image', prompt: draft.prompt, ...(isInspirationReferenceUrl(draft.referenceUrl) && { referenceUrl: draft.referenceUrl }), ...(isSourceImageId(draft.sourceImageId) && { sourceImageId: draft.sourceImageId }) }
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

export function consumeCreationPrefill<M extends OnboardingDraft['mode']>(mode: M): Extract<OnboardingDraft, { mode: M }> | null {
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
