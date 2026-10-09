import { MAX_PROMPT_LENGTH } from '@/lib/ai/ai-image-models'
import { isOwnSupabaseUpload } from '@/lib/ai/upload-url-guard'
import {
  AUDIO_SCENE_DURATION,
  AUDIO_SCENE_MAX_PROMPT_CHARS,
  AUDIO_SCENE_MAX_REFERENCES,
  AUDIO_SCENE_MAX_REFERENCE_SECONDS,
  type AudioScenePromptPart,
  type AudioSceneReferenceSelection,
} from '@/lib/ai/audio-scene-model'
import { AI_VIDEO_MODELS, DEFAULT_VIDEO_MODEL_ID } from '@/lib/ai/ai-video-models'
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
  /** Used only to re-check upload ownership. Never copied onto the draft. */
  ownerId?: string
}

const INSPIRATION_REFERENCE_URLS = new Set(
  inspirationCatalog.flatMap((item) => item.type === 'image'
    ? [item.previewSrc]
    : item.type === 'video'
      ? [item.posterSrc]
      : []),
)

function isAllowedShowcaseStorageReference(value: string): boolean {
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false
    const expectedOrigin = process.env.NEXT_PUBLIC_SUPABASE_URL
      ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin
      : null
    const isSupabaseOrigin = (expectedOrigin && parsed.origin === expectedOrigin) || parsed.hostname.endsWith('.supabase.co')
    if (!isSupabaseOrigin) return false
    return parsed.pathname.startsWith('/storage/v1/object/public/') || parsed.pathname.startsWith('/storage/v1/object/sign/')
  } catch {
    return false
  }
}

function isInspirationReferenceUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (INSPIRATION_REFERENCE_URLS.has(value)) return true
  return isAllowedShowcaseStorageReference(value)
}

function isSourceImageId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

const AUDIO_REFERENCE_KEY = /^(?:stock-voice:[a-zA-Z0-9-]+|(?:cloned-voice|upload|voiceover|sound-scene):[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/

function sanitizeSoundSceneDraft(draft: Record<string, unknown>): Extract<OnboardingDraft, { mode: 'sound-scene' }> | null {
  if (typeof draft.prompt !== 'string' || draft.prompt.length > AUDIO_SCENE_MAX_PROMPT_CHARS) return null
  const hasStructuredFields = ['durationSeconds', 'promptParts', 'references', 'referenceLabels'].some((key) => draft[key] !== undefined)
  if (!hasStructuredFields) return { mode: 'sound-scene', prompt: draft.prompt }
  if (!Number.isInteger(draft.durationSeconds) || Number(draft.durationSeconds) < AUDIO_SCENE_DURATION.min || Number(draft.durationSeconds) > AUDIO_SCENE_DURATION.max
    || !Array.isArray(draft.promptParts) || !Array.isArray(draft.references) || !draft.referenceLabels || typeof draft.referenceLabels !== 'object' || Array.isArray(draft.referenceLabels)) return null

  const durationSeconds = Number(draft.durationSeconds)
  const promptParts: AudioScenePromptPart[] = []
  for (const candidate of draft.promptParts) {
    if (!candidate || typeof candidate !== 'object') return null
    const part = candidate as Record<string, unknown>
    if (part.type === 'text' && typeof part.text === 'string' && part.text.length <= AUDIO_SCENE_MAX_PROMPT_CHARS) promptParts.push({ type: 'text', text: part.text })
    else if (part.type === 'reference' && typeof part.referenceKey === 'string' && AUDIO_REFERENCE_KEY.test(part.referenceKey)) promptParts.push({ type: 'reference', referenceKey: part.referenceKey.toLowerCase() })
    else if (part.type === 'timing' && Number.isInteger(part.startMilliseconds) && Number.isInteger(part.endMilliseconds)
      && Number(part.startMilliseconds) >= 0 && Number(part.startMilliseconds) < Number(part.endMilliseconds)
      && Number(part.endMilliseconds) <= durationSeconds * 1000 && Number(part.startMilliseconds) % 100 === 0 && Number(part.endMilliseconds) % 100 === 0) {
      promptParts.push({ type: 'timing', startMilliseconds: Number(part.startMilliseconds), endMilliseconds: Number(part.endMilliseconds) })
    } else return null
  }
  if (!promptParts.length || promptParts.length > AUDIO_SCENE_MAX_PROMPT_CHARS) return null

  const keys = [...new Set(promptParts.flatMap((part) => part.type === 'reference' ? [part.referenceKey] : []))]
  if (keys.length > AUDIO_SCENE_MAX_REFERENCES || draft.references.length !== keys.length) return null
  const references: AudioSceneReferenceSelection[] = []
  for (const candidate of draft.references) {
    if (!candidate || typeof candidate !== 'object') return null
    const reference = candidate as Record<string, unknown>
    if (typeof reference.referenceKey !== 'string' || !AUDIO_REFERENCE_KEY.test(reference.referenceKey)
      || !Number.isFinite(reference.clipStartSeconds) || Number(reference.clipStartSeconds) < 0
      || !Number.isFinite(reference.clipDurationSeconds) || Number(reference.clipDurationSeconds) <= 0 || Number(reference.clipDurationSeconds) > AUDIO_SCENE_MAX_REFERENCE_SECONDS) return null
    references.push({ referenceKey: reference.referenceKey.toLowerCase(), clipStartSeconds: Number(reference.clipStartSeconds), clipDurationSeconds: Number(reference.clipDurationSeconds) })
  }
  if (new Set(references.map((reference) => reference.referenceKey)).size !== references.length
    || keys.some((key) => !references.some((reference) => reference.referenceKey === key))) return null

  const sourceLabelEntries = Object.entries(draft.referenceLabels as Record<string, unknown>)
  if (sourceLabelEntries.length !== keys.length) return null
  const sourceLabels = Object.fromEntries(sourceLabelEntries.map(([key, label]) => [key.toLowerCase(), label]))
  const referenceLabels: Record<string, string> = {}
  if (Object.keys(sourceLabels).length !== keys.length) return null
  for (const key of keys) {
    const label = sourceLabels[key]
    if (typeof label !== 'string' || !label.trim() || label.length > 255) return null
    referenceLabels[key] = label
  }
  const providerLength = promptParts.map((part) => part.type === 'text' ? part.text : part.type === 'reference' ? '@Audio1' : `[${(part.startMilliseconds / 1000).toFixed(1)}s:${(part.endMilliseconds / 1000).toFixed(1)}s]`).join('').length + `\nTarget duration: ${durationSeconds} seconds.`.length
  if (providerLength > AUDIO_SCENE_MAX_PROMPT_CHARS) return null
  return { mode: 'sound-scene', prompt: draft.prompt, durationSeconds, promptParts, references, referenceLabels }
}

export async function importInspirationReference(referenceUrl: string, uploadEndpoint: string): Promise<string> {
  if (!isInspirationReferenceUrl(referenceUrl)) throw new Error('Invalid inspiration reference')

  const assetResponse = await fetch(referenceUrl)
  if (!assetResponse.ok) throw new Error('Unable to load inspiration reference')

  const asset = await assetResponse.blob()
  if (!asset.type.startsWith('image/')) throw new Error('Inspiration reference must be an image')

  const upload = new FormData()
  const extension = asset.type === 'image/png' ? 'png' : asset.type === 'image/jpeg' ? 'jpg' : 'webp'
  upload.append('file', new File([asset], `inspiration-reference.${extension}`, { type: asset.type }))
  const uploadResponse = await fetch(uploadEndpoint, { method: 'POST', body: upload })
  const uploaded = await uploadResponse.json().catch(() => null) as { url?: unknown } | null
  if (!uploadResponse.ok || !uploaded || typeof uploaded.url !== 'string') throw new Error('Unable to import inspiration reference')
  return uploaded.url
}

export function animateImageToVideoPrefill(sourceImageId: string): Extract<OnboardingDraft, { mode: 'video' }> {
  return { mode: 'video', prompt: '', sourceImageId }
}

export async function requestAnimateMotionPrompt(firstFrameUrl: string, model = DEFAULT_VIDEO_MODEL_ID): Promise<string | null> {
  const response = await fetch('/api/v1/ai-videos/enhance-prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: '',
      model,
      animateFromImage: true,
      firstFrameUrl,
      references: [{ type: 'image', role: 'first_frame', url: firstFrameUrl }],
    }),
  })
  const body = await response.json().catch(() => null) as { enhancedPrompt?: unknown } | null
  if (!response.ok || !body || typeof body.enhancedPrompt !== 'string') return null
  const enhanced = body.enhancedPrompt.trim()
  return enhanced || null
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

const SEEDANCE_REFERENCE_ROLES = new Set(['first_frame', 'last_frame', 'reference_image', 'reference_video', 'reference_audio'])
const WAN_MEDIA_TYPES = new Set(['first_frame', 'last_frame', 'driving_audio', 'first_clip', 'reference_image', 'reference_video', 'image', 'video'])
const OWNED_URL_OPTION_KEYS = [
  'firstFrameUrl',
  'lastFrameUrl',
  'referenceImageUrl',
  'imgUrl',
  'audioUrl',
  'editVideoUrl',
  'motionVideoUrl',
  'motionImageUrl',
  'videoUrl',
  'sourceVideoUrl',
] as const
const MAX_PREFILL_MEDIA = 12
const MAX_PREFILL_NAME = 255

function ownedUpload(url: unknown, ownerId: string | undefined): url is string {
  return typeof ownerId === 'string' && ownerId.length > 0 && typeof url === 'string' && isOwnSupabaseUpload(url, ownerId)
}

/** The original upload, when the stored link was replaced by a face-scan asset id. */
function ownedPreviewUrl(previewPath: unknown, ownerId: string | undefined): string | undefined {
  if (typeof ownerId !== 'string' || !ownerId || typeof previewPath !== 'string') return undefined
  if (!previewPath.startsWith(`${ownerId}/uploads/`) || previewPath.includes('..') || previewPath.endsWith('/')) return undefined
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '')
  if (!base) return undefined
  const url = `${base}/storage/v1/object/public/ai_videos/${previewPath}`
  return isOwnSupabaseUpload(url, ownerId) ? url : undefined
}

function boundedLabel(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_PREFILL_NAME ? value : undefined
}

function positiveDuration(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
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

function sanitizeOwnedUrlList(value: unknown, ownerId: string | undefined, max = MAX_PREFILL_MEDIA): string[] {
  if (!Array.isArray(value)) return []
  return value.filter(url => ownedUpload(url, ownerId)).slice(0, max)
}

function sanitizeSeedanceReferences(value: unknown, ownerId: string | undefined): Record<string, unknown>[] {
  if (!Array.isArray(value)) return []
  const kept: Record<string, unknown>[] = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const ref = entry as Record<string, unknown>
    if (typeof ref.role !== 'string' || !SEEDANCE_REFERENCE_ROLES.has(ref.role)) continue
    const expectedType = ref.role === 'reference_video' ? 'video' : ref.role === 'reference_audio' ? 'audio' : 'image'
    const url = ownedUpload(ref.url, ownerId) ? ref.url : ownedPreviewUrl(ref.previewPath, ownerId)
    if (ref.type !== expectedType || !url) continue
    const fileName = boundedLabel(ref.fileName)
    const durationSec = ref.role === 'reference_video' ? positiveDuration(ref.durationSec) : undefined
    kept.push({
      type: ref.type,
      role: ref.role,
      url,
      ...(fileName ? { fileName } : {}),
      ...(durationSec !== undefined ? { durationSec } : {}),
    })
    if (kept.length >= MAX_PREFILL_MEDIA) break
  }
  return kept
}

function sanitizeAttachedMedia(value: unknown, ownerId: string | undefined): Record<string, unknown>[] {
  if (!Array.isArray(value)) return []
  const kept: Record<string, unknown>[] = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const media = entry as Record<string, unknown>
    if (typeof media.type !== 'string' || !WAN_MEDIA_TYPES.has(media.type) || !ownedUpload(media.url, ownerId)) continue
    const name = boundedLabel(media.name)
    const durationSec = positiveDuration(media.durationSec)
    kept.push({
      type: media.type,
      url: media.url,
      ...(name ? { name } : {}),
      ...(durationSec !== undefined ? { durationSec } : {}),
    })
    if (kept.length >= MAX_PREFILL_MEDIA) break
  }
  return kept
}

/** Schema settings plus this publisher's own uploads. Provider URLs, face-scan paths, and the finished clip stay out. */
function sanitizeVideoOptionsWithMedia(model: keyof typeof AI_VIDEO_MODELS, value: unknown, ownerId?: string): Record<string, unknown> {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  const options = sanitizeVideoOptions(model, source)
  for (const key of OWNED_URL_OPTION_KEYS) {
    if (ownedUpload(source[key], ownerId)) options[key] = source[key]
  }
  const referenceImageUrls = sanitizeOwnedUrlList(source.referenceImageUrls, ownerId)
  if (referenceImageUrls.length > 0) options.referenceImageUrls = referenceImageUrls
  const imageUrls = sanitizeOwnedUrlList(source.imageUrls, ownerId, 8)
  if (imageUrls.length > 0) options.imageUrls = imageUrls
  else if (referenceImageUrls.length > 0) options.imageUrls = referenceImageUrls
  else if (typeof options.referenceImageUrl === 'string' && ownedUpload(options.referenceImageUrl, ownerId)) options.imageUrls = [options.referenceImageUrl]

  if (ownedUpload(source.videoUrl, ownerId)) {
    options.videoUrl = source.videoUrl
  } else if (ownedUpload(source.sourceVideoUrl, ownerId)) {
    options.videoUrl = source.sourceVideoUrl
  }

  if (source.sourceDurationSec !== undefined) {
    const sourceDurationSec = positiveDuration(source.sourceDurationSec)
    if (sourceDurationSec !== undefined) options.sourceDurationSec = sourceDurationSec
  }
  if (typeof source.presetId === 'string' && source.presetId) options.presetId = source.presetId

  const referenceUrls = sanitizeOwnedUrlList(source.referenceUrls, ownerId, 4)
  if (referenceUrls.length > 0) options.referenceUrls = referenceUrls
  const references = sanitizeSeedanceReferences(source.references, ownerId)
  if (references.length > 0) options.references = references
  const media = sanitizeAttachedMedia(source.media, ownerId)
  if (media.length > 0) options.media = media
  if (ownedUpload(source.motionVideoUrl, ownerId)) {
    const durationSec = positiveDuration(source.motionVideoDurationSec)
    if (durationSec !== undefined) options.motionVideoDurationSec = durationSec
  }
  return options
}

export function sanitizeVideoCreationPrefill(value: unknown, ownerId?: string): Extract<OnboardingDraft, { mode: 'video' }> | null {
  if (!value || typeof value !== 'object') return null
  const draft = value as { mode?: unknown; prompt?: unknown; referenceUrl?: unknown; sourceImageId?: unknown; model?: unknown; negativePrompt?: unknown; options?: unknown }
  if (draft.mode !== 'video' || typeof draft.prompt !== 'string') return null
  const model = typeof draft.model === 'string' && draft.model in AI_VIDEO_MODELS ? draft.model as keyof typeof AI_VIDEO_MODELS : null
  const maxPromptChars = model ? AI_VIDEO_MODELS[model].maxPromptChars : AI_VIDEO_MODELS[DEFAULT_VIDEO_MODEL_ID].maxPromptChars
  if (draft.prompt.length > maxPromptChars) return null
  if (!model) return { mode: 'video', prompt: draft.prompt, ...(isInspirationReferenceUrl(draft.referenceUrl) && { referenceUrl: draft.referenceUrl }), ...(isSourceImageId(draft.sourceImageId) && { sourceImageId: draft.sourceImageId }) }
  if (draft.negativePrompt !== undefined && (typeof draft.negativePrompt !== 'string' || draft.negativePrompt.length > AI_VIDEO_MODELS[model].maxNegativePromptChars)) return null
  const options = sanitizeVideoOptionsWithMedia(model, draft.options, ownerId)
  return { mode: 'video', prompt: draft.prompt, model, ...(isInspirationReferenceUrl(draft.referenceUrl) && { referenceUrl: draft.referenceUrl }), ...(isSourceImageId(draft.sourceImageId) && { sourceImageId: draft.sourceImageId }), ...(typeof draft.negativePrompt === 'string' && { negativePrompt: draft.negativePrompt }), ...(Object.keys(options).length > 0 && { options }) }
}

function getStorage(): Storage | null {
  return typeof window === 'undefined' ? null : window.sessionStorage
}

function sanitizeDraft(value: unknown, ownerId?: string): OnboardingDraft | null {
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
    return sanitizeSoundSceneDraft(draft as Record<string, unknown>)
  }
  if (draft.mode === 'music') {
    const music = draft as Record<string, unknown>
    if (typeof music.brief !== 'string' || !music.brief.trim() || music.brief.length > 2000
      || (music.trackType !== 'song' && music.trackType !== 'background')
      || (music.length !== 'clip' && music.length !== 'full')) return null
    if (music.trackType === 'background') return { mode: 'music', brief: music.brief, trackType: 'background', length: music.length, lyricMode: null, providedLyrics: null }
    if (music.lyricMode !== 'generated' && music.lyricMode !== 'provided') return null
    if (music.lyricMode === 'provided' && (typeof music.providedLyrics !== 'string' || !music.providedLyrics.trim() || music.providedLyrics.length > 5000)) return null
    return { mode: 'music', brief: music.brief, trackType: 'song', length: music.length, lyricMode: music.lyricMode,
      providedLyrics: music.lyricMode === 'provided' ? music.providedLyrics as string : null }
  }
  if (!isCreatorMode(draft.mode)) return null

  if (draft.mode === 'voice') {
    return typeof draft.script === 'string' && draft.script.length <= maxCharsFor(ILMU_TTS_MODEL)
      ? { mode: 'voice', script: draft.script }
      : null
  }

  if (draft.mode === 'video') return sanitizeVideoCreationPrefill(draft, ownerId)
  const maxPromptChars = MAX_PROMPT_LENGTH
  return typeof draft.prompt === 'string' && draft.prompt.length <= maxPromptChars
    ? { mode: 'image', prompt: draft.prompt, ...(isInspirationReferenceUrl(draft.referenceUrl) && { referenceUrl: draft.referenceUrl }), ...(isSourceImageId(draft.sourceImageId) && { sourceImageId: draft.sourceImageId }) }
    : null
}

export function saveCreationPrefill(draft: OnboardingDraft, ownerId?: string): void {
  const storage = getStorage()
  if (!storage) return

  storage.removeItem(CREATOR_ONBOARDING_PREFILL_STORAGE_KEY)
  const safeDraft = sanitizeDraft(draft, ownerId)
  if (!safeDraft) return

  const stored: StoredCreationPrefill = {
    draft: safeDraft,
    expiresAt: Date.now() + PREFILL_TTL_MS,
    ...(safeDraft.mode === 'video' && ownerId ? { ownerId } : {}),
  }
  storage.setItem(CREATOR_ONBOARDING_PREFILL_STORAGE_KEY, JSON.stringify(stored))
}

export function consumeCreationPrefill<M extends OnboardingDraft['mode']>(mode: M): Extract<OnboardingDraft, { mode: M }> | null {
  const storage = getStorage()
  if (!storage) return null

  const raw = storage.getItem(CREATOR_ONBOARDING_PREFILL_STORAGE_KEY)
  if (!raw) return null

  try {
    const stored = JSON.parse(raw) as Partial<StoredCreationPrefill>
    const ownerId = typeof stored.ownerId === 'string' && stored.ownerId ? stored.ownerId : undefined
    const draft = sanitizeDraft(stored.draft, ownerId)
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
