/**
 * Resolve graph inputs and POST/poll /api/v1/ai-videos for a videoGen cube.
 */

import {
  AI_VIDEO_MODELS,
  getDefaultOptions,
  isSeedance2,
  isSeedance25,
  SEEDANCE_EXTEND_MAX_CLIP_SECONDS,
  seedanceReferenceLimits,
  type ModelId,
  type SeedanceReferenceLimits,
} from '@/lib/ai/ai-video-models'
import { isGenjutsuRestyleStyleId } from '@/lib/ai/genjutsu-restyle-styles'
import {
  genjutsuBillableSeconds,
  genjutsuClipTooLong,
  genjutsuClipTooLongMessage,
  genjutsuImageBounds,
  genjutsuToolOf,
  isGenjutsuModel,
} from '@/lib/ai/genjutsu-rules'
import { applyCameraPhrase, cameraPhrase } from '@/lib/ai/seedance-prompt-kit'
import { readsAsSeedanceEdit, SEEDANCE_EDIT_REFUSAL_MESSAGE, seedanceEditPrompt, seedanceExtendPrompt } from '@/lib/power-studio/video-extend'
import { consistencyReferenceLine } from '@/lib/studio/scale-chart'
import type { Edge } from '@xyflow/react'
import { seedanceCanvasPorts, videoCanvasPorts } from './power-studio-catalog'
import {
  FIRST_FRAME_HANDLE,
  isFrameHandle,
  isReferenceHandle,
  LAST_FRAME_HANDLE,
  NODE_OUTPUT_KIND,
  type PowerNodeKind,
} from './power-studio-graph'
import { resolvePromptForNode, type PowerStudioImageNode } from './power-studio-run-image'
import { overflowConfirmCopy } from '@/lib/ai/seedance-face-route'
import { newSubmitKey, postGenerationSubmit } from '@/lib/media/submit-generation'

export type PowerStudioVideoNode = PowerStudioImageNode

export type ResolvedVideoRun = {
  prompt: string
  model: ModelId
  options: Record<string, unknown>
  /** Seedance 2.5 only — server forces one 480p draft (same as AI Videos Preview). */
  draftPreview?: boolean
}

/**
 * Seedance 2.5 resolutions on the canvas. 480p stays a draft (Preview). 720p and 1080p
 * are finished clips, same pills as AI Videos.
 */
export const SEEDANCE_25_CANVAS_RESOLUTIONS = [
  { value: '480p', label: '480p draft' },
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p' },
] as const

export function isSeedance25DraftResolution(resolution: unknown): boolean {
  return resolution === '480p'
}

/** A Seedance 2.5 reference block with a clip wired in can edit that clip (ENG-1155). Extend has its own flow. */
export function canvasCanEditClip(
  modelId: string | null | undefined,
  catalogId: string | null | undefined,
  options: Record<string, unknown>,
  hasWiredVideo: boolean,
): boolean {
  return isSeedance25(modelId) && videoCanvasPorts(catalogId) === 'reference'
    && options.extendTask !== true && hasWiredVideo
}

/** Why the block's Edit switch is on or off: the prompt's first word until a person (or Seedance) decides. */
export type SeedanceEditState = { on: boolean; why: 'prompt' | 'user' | 'seedance' | 'off' }

export function seedanceEditState(
  options: Record<string, unknown>,
  prompt: string,
  canEdit: boolean,
): SeedanceEditState {
  if (!canEdit) return { on: false, why: 'off' }
  const source = options.editTaskSource
  if (source === 'user' || source === 'seedance') return { on: options.editTask === true, why: source }
  return readsAsSeedanceEdit(prompt) ? { on: true, why: 'prompt' } : { on: false, why: 'off' }
}

/** BytePlus's refusal when its prompt reading says "edit" but the request carried a length, raw or as we store it (ENG-1155). */
export function isSeedanceEditRefusal(message: string | null | undefined): boolean {
  return typeof message === 'string' && (message === SEEDANCE_EDIT_REFUSAL_MESSAGE || /identified your task as video editing/i.test(message))
}

export const SEEDANCE_EDIT_REFUSAL_TOAST =
  'Seedance read this prompt as an edit of the clip, so "Edit the clip" is now on. Press Try again.'

export type ResolveVideoRunError =
  | { code: 'not_video_gen' }
  | { code: 'no_model' }
  | { code: 'no_prompt' }
  | { code: 'blob_reference' }
  | { code: 'missing_image' }
  | { code: 'missing_references' }
  | { code: 'missing_seedance_reference' }
  | { code: 'missing_first_frame' }
  | { code: 'missing_video_duration' }
  | { code: 'video_duration_out_of_range'; minSec: number; maxSec: number }
  | { code: 'extend_length' }
  | { code: 'extend_one_video' }
  | { code: 'too_many_reference_videos'; max: number }
  | { code: 'too_many_reference_images'; max: number }
  | { code: 'reference_video_total'; maxSec: number }
  | { code: 'edit_one_video' }
  | { code: 'edit_length' }
  | { code: 'reads_as_edit' }
  | { code: 'no_camera_move' }
  | { code: 'missing_genjutsu_video' }
  | { code: 'genjutsu_clip_too_short' }
  | { code: 'genjutsu_clip_too_long'; modelId: string }
  | { code: 'genjutsu_images' }
  | { code: 'missing_style' }
  | { code: 'missing_motion_video' }

/** Shape is omitted once a start picture is attached. Seedance 2.5 locks to adaptive instead. */
export function hideCanvasVideoSetting(
  modelId: string,
  key: string,
  spec: { min?: number; max?: number; choices?: readonly unknown[] },
  hasStartFrame: boolean,
): boolean {
  if (key === 'quantity' && spec.min != null && spec.max != null && spec.min === spec.max) return true
  if (key === 'quantity' && hasStartFrame && modelId.endsWith('-t2v')) return true
  if (
    key === 'duration' &&
    (modelId === 'kling-3-0-motion' ||
      (spec.min != null && spec.max != null && spec.min === spec.max))
  ) {
    return true
  }
  if (key === 'resolution' && spec.choices && spec.choices.length <= 1) return true
  if (
    key === 'ratio' &&
    hasStartFrame &&
    (modelId === 'kling-3-0' ||
      modelId === 'kling-3-0-turbo' ||
      modelId === 'kling-3-0-omni' ||
      modelId === 'minimax-h3-max' ||
      modelId.endsWith('-t2v'))
  ) {
    return true
  }
  return false
}

/** Seedance 2.5 with a first frame submits adaptive, and the menu should say so. */
export function canvasRatioLockedAdaptive(
  modelId: string,
  catalogId: string | null | undefined,
  hasStartFrame: boolean,
): boolean {
  return isSeedance25(modelId) && seedanceCanvasPorts(catalogId) === 'frames' && hasStartFrame
}

/** ENG-1607 — the shape on the block's summary line, matching what the Inspector shows. */
export function canvasRatioChip(
  data: { modelId: string | null; catalogId?: string | null; options: Record<string, unknown> },
  { editing, hasStartFrame, hasFirstFrame }: { editing: boolean; hasStartFrame: boolean; hasFirstFrame: boolean },
): string | null {
  if (!data.modelId || !(data.modelId in AI_VIDEO_MODELS)) return null
  const spec = (AI_VIDEO_MODELS[data.modelId as ModelId].options as { ratio?: { default: string; choices: readonly string[] } }).ratio
  if (!spec) return null
  if (editing) return 'clip shape'
  const followsInput =
    canvasRatioLockedAdaptive(data.modelId, data.catalogId, hasFirstFrame) ||
    hideCanvasVideoSetting(data.modelId, 'ratio', spec, hasStartFrame)
  const value = followsInput ? 'adaptive' : typeof data.options.ratio === 'string' ? data.options.ratio : spec.default
  return value === 'adaptive' ? 'Smart' : value
}

export function canvasSettingChoiceLabel(key: string, choice: string): string | null {
  if (key !== 'characterOrientation') return null
  if (choice === 'video') return 'Follow video (≤30s)'
  if (choice === 'image') return 'Follow image (≤10s)'
  return null
}

function imageToVideoSibling(modelId: string): ModelId | null {
  if (!modelId.endsWith('-t2v')) return null
  const next = modelId.replace(/-t2v$/, '-i2v')
  return next in AI_VIDEO_MODELS ? (next as ModelId) : null
}

/** Camera chips stay off models that already take their motion from a reference video. */
export function videoBlockShowsCamera(modelId: string | null | undefined): boolean {
  if (!modelId || !(modelId in AI_VIDEO_MODELS)) return false
  if (isGenjutsuModel(modelId)) return false
  const model = AI_VIDEO_MODELS[modelId as ModelId]
  return !('motionControl' in model && model.motionControl)
}

function cameraLineForOptions(options: Record<string, unknown>): string | null | 'missing' {
  if (options.cameraMode !== 'static' && options.cameraMode !== 'move') return null
  if (options.cameraMode === 'static') return cameraPhrase('static') ?? null
  const key = typeof options.cameraMove === 'string' ? options.cameraMove : ''
  const phrase = key ? cameraPhrase(key) : undefined
  if (!phrase || key === 'static') return 'missing'
  return phrase
}

/** Collect wired media by source output kind (Image/Video ports + Reference slots). */
export function wiredMediaSources(
  nodeId: string,
  nodes: PowerStudioVideoNode[],
  edges: Edge[],
  mediaKind: 'image' | 'video',
): Array<{ sourceId: string; url: string; durationSec: number | null; generationId: string | null }> {
  const out: Array<{
    sourceId: string
    url: string
    durationSec: number | null
    generationId: string | null
  }> = []
  const seen = new Set<string>()
  for (const edge of edges) {
    if (edge.target !== nodeId) continue
    const handle = edge.targetHandle
    const source = nodes.find(node => node.id === edge.source)
    if (!source) continue
    const outKind = NODE_OUTPUT_KIND[source.data.kind as PowerNodeKind]
    if (outKind !== mediaKind) continue

    const acceptsLegacy = handle === mediaKind
    const acceptsRef = isReferenceHandle(handle)
    const acceptsFrame = mediaKind === 'image' && isFrameHandle(handle)
    if (!acceptsLegacy && !acceptsRef && !acceptsFrame) continue

    const url = source.data.previewUrl?.trim()
    if (!url || seen.has(url)) continue
    seen.add(url)
    const durationSec =
      typeof source.data.durationSec === 'number' && Number.isFinite(source.data.durationSec)
        ? source.data.durationSec
        : null
    const generationId =
      typeof source.data.generationId === 'string' && source.data.generationId.trim()
        ? source.data.generationId.trim()
        : null
    out.push({ sourceId: source.id, url, durationSec, generationId })
  }
  return out
}

/**
 * /api/v1/ai-videos only accepts assets already in ai_videos/{user}/uploads/
 * (same guard as AI Videos Manual). Image Gen + /api/v1/ai-images/upload-reference
 * land in ai-generated-images — bridge via existing /api/v1/ai-videos/upload-frame.
 */
export function looksLikeAiVideoUploadUrl(url: string): boolean {
  try {
    const path = decodeURIComponent(new URL(url).pathname)
    const inVideosBucket =
      path.includes('/storage/v1/object/public/ai_videos/') ||
      path.includes('/storage/v1/object/sign/ai_videos/')
    return inVideosBucket && path.includes('/uploads/')
  } catch {
    return false
  }
}

const bridgedImageUrlCache = new Map<string, string>()

/** Copy an image into ai_videos uploads using existing upload-frame (no new endpoint). */
export async function ensureAiVideoReferenceImageUrl(
  args: {
    url: string
    generationId?: string | null
    fetchImpl?: typeof fetch
  },
): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  if (looksLikeAiVideoUploadUrl(args.url)) return { ok: true, url: args.url }
  const cached = bridgedImageUrlCache.get(args.url)
  if (cached) return { ok: true, url: cached }

  const fetchImpl = args.fetchImpl ?? fetch
  const generationId = args.generationId?.trim() || null

  if (generationId) {
    const res = await fetchImpl('/api/v1/ai-videos/upload-frame', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceImageId: generationId }),
    })
    const body = (await res.json().catch(() => null)) as { url?: string; error?: string } | null
    if (res.ok && typeof body?.url === 'string' && body.url.trim()) {
      const durable = body.url.trim()
      bridgedImageUrlCache.set(args.url, durable)
      return { ok: true, url: durable }
    }
    // Fall through to FormData copy when the generation row is missing / not owned.
  }

  try {
    const assetResponse = await fetchImpl(args.url)
    if (!assetResponse.ok) {
      return { ok: false, message: 'Could not load a reference image for video Run' }
    }
    const asset = await assetResponse.blob()
    if (!asset.type.startsWith('image/')) {
      return { ok: false, message: 'Reference must be an image to use with this video' }
    }
    const form = new FormData()
    const ext = asset.type.includes('png') ? 'png' : asset.type.includes('webp') ? 'webp' : 'jpg'
    form.append('file', new File([asset], `power-studio-ref.${ext}`, { type: asset.type || 'image/jpeg' }))
    const uploadResponse = await fetchImpl('/api/v1/ai-videos/upload-frame', {
      method: 'POST',
      body: form,
    })
    const uploaded = (await uploadResponse.json().catch(() => null)) as {
      url?: string
      error?: string
    } | null
    if (!uploadResponse.ok || typeof uploaded?.url !== 'string' || !uploaded.url.trim()) {
      return {
        ok: false,
        message: uploaded?.error || 'Could not prepare the picture for this video',
      }
    }
    const durable = uploaded.url.trim()
    bridgedImageUrlCache.set(args.url, durable)
    return { ok: true, url: durable }
  } catch {
    return { ok: false, message: 'Could not prepare the picture for this video' }
  }
}

/**
 * Copy wired pictures into the video uploads folder so every model passes the
 * same ownership check Seedance already uses. Leaves the source cube unchanged.
 */
export async function bridgeSeedanceImageReferences(
  request: ResolvedVideoRun,
  imageSources: Array<{ url: string; generationId: string | null }>,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; request: ResolvedVideoRun } | { ok: false; message: string }> {
  if (isGenjutsuModel(request.model)) {
    const imageUrls = request.options.imageUrls
    if (!Array.isArray(imageUrls) || imageUrls.length === 0) return { ok: true, request }
    const byUrl = new Map(imageSources.map(source => [source.url, source.generationId]))
    const nextUrls: string[] = []
    for (const url of imageUrls) {
      if (typeof url !== 'string') continue
      const bridged = await ensureAiVideoReferenceImageUrl({
        url,
        generationId: byUrl.get(url) ?? null,
        fetchImpl,
      })
      if (!bridged.ok) return bridged
      nextUrls.push(bridged.url)
    }
    return {
      ok: true,
      request: { ...request, options: { ...request.options, imageUrls: nextUrls } },
    }
  }

  const byUrl = new Map(imageSources.map(source => [source.url, source.generationId]))
  const nextOptions: Record<string, unknown> = { ...request.options }

  async function bridgeOne(url: string): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
    return ensureAiVideoReferenceImageUrl({
      url,
      generationId: byUrl.get(url) ?? null,
      fetchImpl,
    })
  }

  if (Array.isArray(nextOptions.references)) {
    const nextRefs: unknown[] = []
    for (const entry of nextOptions.references) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        nextRefs.push(entry)
        continue
      }
      const ref = entry as Record<string, unknown>
      if (ref.type !== 'image' || typeof ref.url !== 'string') {
        nextRefs.push(entry)
        continue
      }
      const bridged = await bridgeOne(ref.url)
      if (!bridged.ok) return bridged
      nextRefs.push({ ...ref, url: bridged.url })
    }
    nextOptions.references = nextRefs
  }

  for (const key of ['imgUrl', 'firstFrameUrl', 'lastFrameUrl', 'motionImageUrl'] as const) {
    const value = nextOptions[key]
    if (typeof value !== 'string' || !value) continue
    const bridged = await bridgeOne(value)
    if (!bridged.ok) return bridged
    nextOptions[key] = bridged.url
  }

  for (const key of ['referenceImageUrls', 'referenceUrls'] as const) {
    const value = nextOptions[key]
    if (!Array.isArray(value)) continue
    const nextUrls: string[] = []
    for (const entry of value) {
      if (typeof entry !== 'string' || !entry) continue
      const bridged = await bridgeOne(entry)
      if (!bridged.ok) return bridged
      nextUrls.push(bridged.url)
    }
    nextOptions[key] = nextUrls
  }

  if (Array.isArray(nextOptions.media)) {
    const nextMedia: unknown[] = []
    for (const entry of nextOptions.media) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        nextMedia.push(entry)
        continue
      }
      const medium = entry as Record<string, unknown>
      if (medium.type !== 'image' || typeof medium.url !== 'string') {
        nextMedia.push(entry)
        continue
      }
      const bridged = await bridgeOne(medium.url)
      if (!bridged.ok) return bridged
      nextMedia.push({ ...medium, url: bridged.url })
    }
    nextOptions.media = nextMedia
  }

  return { ok: true, request: { ...request, options: nextOptions } }
}

/**
 * ENG-1245 — a clip made on the board lives outside `{uid}/uploads/`, which is the only place the
 * video route takes reference clips from. Copy each wired one there (the server reuses one copy
 * per job) and map its board link to the copy's link and length.
 */
export async function copyBoardClipsForReference(
  nodeId: string,
  nodes: PowerStudioVideoNode[],
  edges: Edge[],
  fetchImpl: typeof fetch = fetch,
): Promise<
  | { ok: true; copies: Map<string, { url: string; durationSec: number | null }> }
  | { ok: false; message: string }
> {
  const copies = new Map<string, { url: string; durationSec: number | null }>()
  for (const source of wiredMediaSources(nodeId, nodes, edges, 'video')) {
    const node = nodes.find(item => item.id === source.sourceId)
    // Any finished library clip on the board: Video gen, Topaz or Reframe (ENG-1249). Uploads are already in place.
    if (!node || node.data.kind === 'uploadVideo' || !source.generationId || looksLikeAiVideoUploadUrl(source.url)) continue
    try {
      const res = await fetchImpl('/api/v1/ai-videos/upload-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceVideoId: source.generationId }),
      })
      const body = (await res.json().catch(() => null)) as { url?: unknown; durationSec?: unknown; error?: unknown } | null
      if (!res.ok || typeof body?.url !== 'string' || !body.url) {
        return { ok: false, message: typeof body?.error === 'string' ? body.error : 'Could not prepare the reference clip' }
      }
      copies.set(source.url, {
        url: body.url,
        durationSec: typeof body.durationSec === 'number' && body.durationSec > 0 ? body.durationSec : null,
      })
    } catch {
      return { ok: false, message: 'Could not prepare the reference clip' }
    }
  }
  return { ok: true, copies }
}

/** Swap board clip links for their uploads copies anywhere in the request options. */
export function swapReferenceClipUrls(
  request: ResolvedVideoRun,
  copies: Map<string, { url: string }>,
): ResolvedVideoRun {
  if (copies.size === 0) return request
  const swap = (value: unknown): unknown => {
    if (typeof value === 'string') return copies.get(value)?.url ?? value
    if (Array.isArray(value)) return value.map(swap)
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, swap(item)]))
    }
    return value
  }
  return { ...request, options: swap(request.options) as Record<string, unknown> }
}

/** A reference clip's length when the model accepts it (Seedance 2.0: 2–15 s, 2.5: 2–30 s; ENG-1193). */
export function seedanceVideoReferenceDurationSec(
  raw: number | null | undefined,
  limits: SeedanceReferenceLimits = seedanceReferenceLimits('seedance-2-0'),
): number | null {
  if (raw == null || !Number.isFinite(raw)) return null
  if (raw < limits.minVideoSec || raw > limits.maxVideoSec) return null
  return raw
}

/** Another reference clip once this model is already at its clip count (ENG-1193). Null when it still fits. */
export function referenceVideoLimitMessage(
  modelId: string | null | undefined,
  existingVideoCount: number,
): string | null {
  if (!isSeedance25(modelId) && modelId !== 'seedance-2-0') return null
  const max = seedanceReferenceLimits(modelId).maxVideos
  if (existingVideoCount >= max) return `Maximum ${max} reference videos allowed`
  return null
}

/** Browser helper: read duration from a playable video URL (public/signed). */
export function readVideoDurationSecFromUrl(url: string): Promise<number | null> {
  if (typeof document === 'undefined') return Promise.resolve(null)
  return new Promise(resolve => {
    const video = document.createElement('video')
    video.preload = 'metadata'
    video.muted = true
    video.playsInline = true
    const done = (value: number | null) => {
      video.onloadedmetadata = null
      video.onerror = null
      video.removeAttribute('src')
      video.load()
      resolve(value)
    }
    const timeout = window.setTimeout(() => done(null), 3_000)
    video.onloadedmetadata = () => {
      window.clearTimeout(timeout)
      const duration = video.duration
      done(Number.isFinite(duration) && duration > 0 ? duration : null)
    }
    video.onerror = () => {
      window.clearTimeout(timeout)
      done(null)
    }
    video.src = url
  })
}

/** Browser helper: read duration from a local File before upload. */
export function readVideoDurationSecFromFile(file: File): Promise<number | null> {
  if (typeof document === 'undefined') return Promise.resolve(null)
  const objectUrl = URL.createObjectURL(file)
  return readVideoDurationSecFromUrl(objectUrl).finally(() => {
    URL.revokeObjectURL(objectUrl)
  })
}

function imageOnHandle(
  nodeId: string,
  nodes: PowerStudioVideoNode[],
  edges: Edge[],
  handle: string,
): { url: string } | null {
  for (const edge of edges) {
    if (edge.target !== nodeId || edge.targetHandle !== handle) continue
    const source = nodes.find(node => node.id === edge.source)
    if (!source) continue
    if (NODE_OUTPUT_KIND[source.data.kind as PowerNodeKind] !== 'image') continue
    const url = source.data.previewUrl?.trim()
    if (!url) continue
    return { url }
  }
  return null
}

function videoOnHandle(
  nodeId: string,
  nodes: PowerStudioVideoNode[],
  edges: Edge[],
  handle: string,
): { url: string; durationSec: number | null } | null {
  for (const edge of edges) {
    if (edge.target !== nodeId || edge.targetHandle !== handle) continue
    const source = nodes.find(node => node.id === edge.source)
    if (!source) continue
    if (NODE_OUTPUT_KIND[source.data.kind as PowerNodeKind] !== 'video') continue
    const url = source.data.previewUrl?.trim()
    if (!url) continue
    const durationSec =
      typeof source.data.durationSec === 'number' && Number.isFinite(source.data.durationSec)
        ? source.data.durationSec
        : null
    return { url, durationSec }
  }
  return null
}

export function resolveVideoRunRequest(
  nodeId: string,
  nodes: PowerStudioVideoNode[],
  edges: Edge[],
  opts?: { draftPreview?: boolean },
): { ok: true; request: ResolvedVideoRun } | { ok: false; error: ResolveVideoRunError } {
  const node = nodes.find(n => n.id === nodeId)
  if (!node || node.data.kind !== 'videoGen') return { ok: false, error: { code: 'not_video_gen' } }

  const modelId = node.data.modelId
  if (!modelId || !(modelId in AI_VIDEO_MODELS)) return { ok: false, error: { code: 'no_model' } }

  const model = AI_VIDEO_MODELS[modelId as ModelId]
  const prompt = resolvePromptForNode(nodeId, nodes, edges)
  const canvasPorts = videoCanvasPorts(node.data.catalogId)
  const firstFrame =
    canvasPorts === 'frames' ? imageOnHandle(nodeId, nodes, edges, FIRST_FRAME_HANDLE) : null
  const lastFrame =
    canvasPorts === 'frames' ? imageOnHandle(nodeId, nodes, edges, LAST_FRAME_HANDLE) : null
  const imageSources = wiredMediaSources(nodeId, nodes, edges, 'image')
  const videoSources = wiredMediaSources(nodeId, nodes, edges, 'video')
  const imageUrls = canvasPorts === 'frames' ? [] : imageSources.map(item => item.url)
  const videoUrls = canvasPorts === 'frames' ? [] : videoSources.map(item => item.url)

  if ([...imageUrls, ...videoUrls, firstFrame?.url, lastFrame?.url].some(url => url?.startsWith('blob:'))) {
    return { ok: false, error: { code: 'blob_reference' } }
  }

  // Motion / I2V / R2V can run without text; multimodal T2V needs a prompt.
  const needsPrompt = !model.requiresImage && !model.requiresReferences && !('motionControl' in model && model.motionControl) && !isGenjutsuModel(modelId)
  if (needsPrompt && !prompt) return { ok: false, error: { code: 'no_prompt' } }

  const cameraLine = cameraLineForOptions(node.data.options)
  if (cameraLine === 'missing') return { ok: false, error: { code: 'no_camera_move' } }
  const withCamera = cameraLine ? applyCameraPhrase(prompt, cameraLine) : prompt
  // ENG-1191 — each Scale chart / Character lock says what it is for, numbered in send order.
  const referenceLines = isSeedance2(modelId) && canvasPorts !== 'frames'
    ? imageSources.flatMap((item, index) => {
        const line = consistencyReferenceLine(index + 1, nodes.find(n => n.id === item.sourceId)?.data)
        return line ? [line] : []
      })
    : []
  const runPrompt = [withCamera, ...referenceLines].filter(Boolean).join(' ')

  if (canvasPorts === 'frames' && lastFrame && !firstFrame) {
    return { ok: false, error: { code: 'missing_first_frame' } }
  }
  if (
    canvasPorts === 'reference' &&
    node.data.options.extendTask !== true &&
    imageUrls.length === 0 &&
    videoUrls.length === 0
  ) {
    return { ok: false, error: { code: 'missing_seedance_reference' } }
  }

  const genjutsuTool = genjutsuToolOf(modelId)
  if (genjutsuTool) {
    if (videoSources.length === 0) return { ok: false, error: { code: 'missing_genjutsu_video' } }
    const sourceSeconds = videoSources[0]?.durationSec ?? Number.NaN
    if (genjutsuClipTooLong(modelId, sourceSeconds)) {
      return { ok: false, error: { code: 'genjutsu_clip_too_long', modelId } }
    }
    const billed = genjutsuBillableSeconds(modelId, sourceSeconds)
    if (billed == null) return { ok: false, error: { code: 'genjutsu_clip_too_short' } }
    const bounds = genjutsuImageBounds(genjutsuTool)
    if (imageUrls.length < bounds.min || imageUrls.length > bounds.max) {
      return { ok: false, error: { code: 'genjutsu_images' } }
    }
    if (genjutsuTool === 'restyle') {
      const presetId = typeof node.data.options.presetId === 'string' ? node.data.options.presetId : ''
      if (!isGenjutsuRestyleStyleId(presetId)) return { ok: false, error: { code: 'missing_style' } }
    }
  }

  if (model.requiresImage && imageUrls.length === 0) {
    return { ok: false, error: { code: 'missing_image' } }
  }
  if (model.requiresReferences && imageUrls.length === 0) {
    return { ok: false, error: { code: 'missing_references' } }
  }

  const defaults = getDefaultOptions(modelId as ModelId)
  const quantityMax =
    typeof (model.options as { quantity?: { max?: number } }).quantity?.max === 'number'
      ? (model.options as { quantity: { max: number } }).quantity.max
      : 1
  const requestedQuantity =
    typeof node.data.options.quantity === 'number' && Number.isFinite(node.data.options.quantity)
      ? Math.floor(node.data.options.quantity)
      : 1
  const quantity = Math.min(Math.max(requestedQuantity, 1), quantityMax)

  const nodeOptions = { ...node.data.options }
  delete nodeOptions.cameraMode
  delete nodeOptions.cameraMove

  let outboundPrompt = runPrompt
  if (node.data.options.extendTask === true) {
    if (videoSources.length !== 1) return { ok: false, error: { code: 'extend_one_video' } }
    const source = videoSources[0]
    if (!source || source.durationSec == null || source.durationSec < 4 || source.durationSec > 30) {
      return { ok: false, error: { code: 'extend_length' } }
    }
    const newSeconds = typeof node.data.options.duration === 'number' ? Math.round(node.data.options.duration) : 5
    if (newSeconds < 4 || newSeconds > 30) return { ok: false, error: { code: 'extend_length' } }
    nodeOptions.duration = newSeconds
    nodeOptions.ratio = 'adaptive'
    nodeOptions.omniReferenceTaskType = 'extend'
    delete nodeOptions.extendTask
    outboundPrompt = seedanceExtendPrompt(runPrompt)
  } else if (
    seedanceEditState(
      node.data.options,
      runPrompt,
      canvasCanEditClip(modelId, node.data.catalogId, node.data.options, videoSources.length > 0),
    ).on
  ) {
    // ENG-1155: an edit keeps the clip's own length and shape, or Seedance refuses it.
    if (videoSources.length !== 1) return { ok: false, error: { code: 'edit_one_video' } }
    nodeOptions.duration = -1
    nodeOptions.ratio = 'adaptive'
    nodeOptions.omniReferenceTaskType = 'edit'
    outboundPrompt = seedanceEditPrompt(runPrompt)
  } else if (isSeedance2(modelId) && videoSources.length > 0 && readsAsSeedanceEdit(runPrompt)) {
    // Edit was turned off by hand, but Seedance would still read this as an edit and refuse the length.
    return { ok: false, error: { code: 'reads_as_edit' } }
  }
  delete nodeOptions.editTask
  delete nodeOptions.editTaskSource

  const options: Record<string, unknown> = {
    ...defaults,
    ...nodeOptions,
    quantity,
  }

  const draftPreview =
    modelId === 'seedance-2-5' &&
    (opts?.draftPreview === true || isSeedance25DraftResolution(node.data.options.resolution))

  if (draftPreview) {
    // 480p on the canvas is a draft, not a finished 480p clip. The server forces 480p
    // when draftPreview is set, and the stored options stay on a registry resolution.
    options.resolution = '720p'
  }

  let submitModel = modelId as ModelId
  const motion = 'motionControl' in model && model.motionControl === true
  const handledStart = imageOnHandle(nodeId, nodes, edges, FIRST_FRAME_HANDLE)
  const handledLast = imageOnHandle(nodeId, nodes, edges, LAST_FRAME_HANDLE)

  if (canvasPorts === 'frames' && firstFrame) {
    options.references = [
      {
        type: 'image' as const,
        url: firstFrame.url,
        role: 'first_frame' as const,
        fileName: 'first_frame.jpg',
      },
      ...(lastFrame
        ? [
            {
              type: 'image' as const,
              url: lastFrame.url,
              role: 'last_frame' as const,
              fileName: 'last_frame.jpg',
            },
          ]
        : []),
    ]
    if (isSeedance2(modelId)) options.ratio = 'adaptive'
  } else if ((isSeedance2(modelId) || model.provider === 'minimax') && (imageUrls.length > 0 || videoUrls.length > 0)) {
    const videoRefs: Array<{
      type: 'video'
      url: string
      role: 'reference_video'
      fileName: string
      durationSec: number
    }> = []
    const limits = seedanceReferenceLimits(modelId)
    if (videoSources.length > limits.maxVideos) {
      return { ok: false, error: { code: 'too_many_reference_videos', max: limits.maxVideos } }
    }
    if (imageSources.length > limits.maxImages) {
      return { ok: false, error: { code: 'too_many_reference_images', max: limits.maxImages } }
    }
    for (const [index, source] of videoSources.entries()) {
      // An extend or edit clip may run 4–30 s (BytePlus's Seedance 2.5 task rules).
      const clipTask = options.omniReferenceTaskType === 'extend' || options.omniReferenceTaskType === 'edit'
      const durationSec = clipTask
        ? (typeof source.durationSec === 'number' && source.durationSec >= 4 && source.durationSec <= SEEDANCE_EXTEND_MAX_CLIP_SECONDS
          ? source.durationSec
          : null)
        : seedanceVideoReferenceDurationSec(source.durationSec, limits)
      if (source.durationSec == null) {
        return { ok: false, error: { code: 'missing_video_duration' } }
      }
      if (durationSec == null) {
        if (options.omniReferenceTaskType === 'edit') return { ok: false, error: { code: 'edit_length' } }
        return { ok: false, error: {
          code: 'video_duration_out_of_range',
          minSec: clipTask ? 4 : limits.minVideoSec,
          maxSec: clipTask ? SEEDANCE_EXTEND_MAX_CLIP_SECONDS : limits.maxVideoSec,
        } }
      }
      videoRefs.push({
        type: 'video',
        url: source.url,
        role: 'reference_video',
        fileName: `ref_video_${index + 1}.mp4`,
        durationSec,
      })
    }
    const clipTask = options.omniReferenceTaskType === 'extend' || options.omniReferenceTaskType === 'edit'
    if (!clipTask) {
      const totalSec = videoRefs.reduce((sum, ref) => sum + ref.durationSec, 0)
      if (totalSec > limits.maxTotalVideoSec) {
        return { ok: false, error: { code: 'reference_video_total', maxSec: limits.maxTotalVideoSec } }
      }
    }
    options.references = [
      ...imageSources.map((source, index) => ({
        type: 'image' as const,
        url: source.url,
        role: 'reference_image' as const,
        fileName: `ref_${index + 1}.jpg`,
      })),
      ...videoRefs,
    ]
  } else if (genjutsuTool && videoSources[0]) {
    const bounds = genjutsuImageBounds(genjutsuTool)
    options.videoUrl = videoSources[0].url
    options.imageUrls = imageUrls.slice(0, bounds.max)
    options.sourceDurationSec = videoSources[0].durationSec
    if (genjutsuTool === 'restyle') options.presetId = node.data.options.presetId
  } else if (motion) {
    const appearance = imageOnHandle(nodeId, nodes, edges, 'image') ?? imageSources[0] ?? null
    const clip = videoOnHandle(nodeId, nodes, edges, 'video') ?? videoSources[0] ?? null
    if (!appearance) return { ok: false, error: { code: 'missing_image' } }
    if (!clip) return { ok: false, error: { code: 'missing_motion_video' } }
    options.motionImageUrl = appearance.url
    options.motionVideoUrl = clip.url
    if (clip.durationSec != null && clip.durationSec > 0) options.motionVideoDurationSec = clip.durationSec
  } else if (modelId === 'kling-3-0' || modelId === 'kling-3-0-omni') {
    const start = handledStart ?? (!handledLast ? imageSources[0] ?? null : null)
    const end = handledLast ?? (!handledStart && imageSources.length > 1 ? imageSources[1] : null)
    if (end && !start) return { ok: false, error: { code: 'missing_first_frame' } }
    if (start) options.firstFrameUrl = start.url
    if (end) options.lastFrameUrl = end.url
    if (modelId === 'kling-3-0-omni') {
      const used = new Set([start?.url, end?.url].filter((url): url is string => Boolean(url)))
      const refs = imageSources.filter(source => !used.has(source.url)).slice(0, 7)
      if (refs.length > 0) options.referenceImageUrls = refs.map(source => source.url)
    }
  } else if (modelId === 'kling-3-0-turbo') {
    const start = handledStart ?? imageSources[0] ?? null
    if (start) options.firstFrameUrl = start.url
  } else if (modelId === 'gemini-omni-flash') {
    const refs = imageSources.slice(0, 4)
    if (refs.length > 0) options.referenceUrls = refs.map(source => source.url)
  } else if (model.requiresImage && imageUrls[0]) {
    options.imgUrl = imageUrls[0]
  } else if (model.requiresReferences) {
    const images = imageSources.map((source, index) => ({
      type: 'image' as const,
      url: source.url,
      name: `ref_${index + 1}.jpg`,
    }))
    const videos =
      modelId === 'wan3.0-r2v'
        ? videoSources.map((source, index) => {
            if (source.durationSec == null) return null
            return {
              type: 'video' as const,
              url: source.url,
              name: `ref_video_${index + 1}.mp4`,
              durationSec: source.durationSec,
            }
          })
        : []
    if (modelId === 'wan3.0-r2v' && videos.some(entry => entry == null)) {
      return { ok: false, error: { code: 'missing_video_duration' } }
    }
    options.media = [...images, ...videos.filter((entry): entry is NonNullable<typeof entry> => entry != null)]
  } else {
    const sibling = imageToVideoSibling(modelId)
    const start = handledStart ?? imageSources[0] ?? null
    if (sibling && start) {
      options.imgUrl = start.url
      delete options.ratio
      delete options.quantity
      submitModel = sibling
    }
  }

  return {
    ok: true,
    request: {
      prompt: outboundPrompt,
      model: submitModel,
      options,
      ...(draftPreview ? { draftPreview: true } : {}),
    },
  }
}

export function videoRunErrorMessage(error: ResolveVideoRunError): string {
  switch (error.code) {
    case 'not_video_gen':
      return 'Only video cubes can Run'
    case 'no_model':
      return 'Pick a video model'
    case 'no_prompt':
      return 'Add a prompt on the cube or wire a Prompt cube'
    case 'blob_reference':
      return 'Finish uploading wired media before Run'
    case 'missing_image':
      return 'Wire a start picture.'
    case 'missing_references':
      return 'Wire at least one reference image into a Reference port'
    case 'missing_seedance_reference':
      return 'Wire at least one picture or clip into a Reference port'
    case 'missing_first_frame':
      return 'Add a first frame. A last frame needs a start picture.'
    case 'missing_video_duration':
      return 'Re-upload the reference video so we can read its length'
    case 'video_duration_out_of_range':
      return `Reference video must be between ${error.minSec} and ${error.maxSec} seconds`
    case 'extend_length':
      return 'Seedance can extend a clip between 4 and 30 seconds, and it needs a length on the file.'
    case 'extend_one_video':
      return 'Extend changes one clip. Wire exactly one video into this block.'
    case 'too_many_reference_videos':
      return `Maximum ${error.max} reference videos allowed`
    case 'too_many_reference_images':
      return `Maximum ${error.max} reference images allowed`
    case 'reference_video_total':
      return `Combined reference video duration must not exceed ${error.maxSec} seconds`
    case 'edit_length':
      return 'Seedance can edit a clip between 4 and 30 seconds.'
    case 'edit_one_video':
      return 'Edit changes one clip. Wire exactly one video into this block.'
    case 'reads_as_edit':
      return 'Your prompt starts with "Edit", so Seedance will treat it as an edit. Turn "Edit the clip" back on, or reword the prompt.'
    case 'no_camera_move':
      return 'Pick a camera shot, or switch Camera back to Static.'
    case 'missing_genjutsu_video':
      return 'Wire a clip into the video port'
    case 'genjutsu_clip_too_short':
      return 'The clip must be at least 4 seconds, and the board needs its length'
    case 'genjutsu_clip_too_long':
      return genjutsuClipTooLongMessage(error.modelId)
    case 'genjutsu_images':
      return 'Motion transfer and object swap need 1 to 8 pictures. Restyle takes up to 5.'
    case 'missing_style':
      return 'Pick a restyle style'
    case 'missing_motion_video':
      return 'Wire the motion clip into Video.'
    default: {
      const unreachable: never = error
      return unreachable
    }
  }
}

export type RunVideoGenerationResult =
  | {
      ok: true
      videoUrl: string
      generationId: string
      versions: Array<{ generationId: string; url: string }>
    }
  | { ok: false; message: string; code?: 'insufficient_credits' | 'lost' | 'aborted'; required?: number }

export type VideoPollDeps = {
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  intervalMs?: number
  maxAttempts?: number
  /** Fired as soon as /api/v1/ai-videos returns job ids — persist these before polling. */
  onStarted?: (generationIds: string[]) => void
  /** ENG-1985 — stops the status checks (canvas left, block deleted). The job itself keeps running. */
  signal?: AbortSignal
}

const ABORTED = { ok: false, message: 'Stopped checking', code: 'aborted' } as const

/** A wait that ends early when the checks are stopped. */
function abortableSleep(sleep: (ms: number) => Promise<void>, signal: AbortSignal | undefined) {
  if (!signal) return sleep
  return (ms: number) =>
    signal.aborted
      ? Promise.resolve()
      : new Promise<void>(resolve => {
          const done = () => {
            signal.removeEventListener('abort', done)
            resolve()
          }
          signal.addEventListener('abort', done)
          void sleep(ms).then(done, done)
        })
}

const DEFAULT_POLL_MS = 5_000
// Keep checking. Ten minutes changes the card copy; it does not fail or refund the job.
const DEFAULT_MAX_ATTEMPTS = 1_440 // ~2 hours at 5s

async function defaultSleep(ms: number): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

type PollRow = {
  status?: string
  video_url?: string | null
  error_message?: string | null
}

/** ENG-1984 — the longest wait between status checks while the network is down. */
const NETWORK_RETRY_MAX_MS = 60_000

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError'
}

async function pollOneVideo(
  generationId: string,
  fetchImpl: typeof fetch,
  sleep: (ms: number) => Promise<void>,
  intervalMs: number,
  maxAttempts: number,
  signal?: AbortSignal,
): Promise<{ ok: true; url: string } | { ok: false; message: string; code?: 'lost' | 'aborted' }> {
  let networkFailures = 0
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) return ABORTED
    // ENG-1984: a check that never reached the server says nothing about the job. Unknown is not
    // failed: keep the ids and check again, backing off, until the network is back. These checks do
    // not use up attempts. A cancelled check (AbortError) still stops the loop.
    let poll: Response
    try {
      poll = await fetchImpl(`/api/v1/ai-videos/${generationId}`)
    } catch (error) {
      if (isAbortError(error)) throw error
      if (signal?.aborted) return ABORTED
      networkFailures += 1
      attempt -= 1
      await sleep(Math.min(intervalMs * 2 ** Math.min(networkFailures - 1, 6), NETWORK_RETRY_MAX_MS))
      continue
    }
    if (signal?.aborted) return ABORTED
    networkFailures = 0
    if (poll.status === 401) {
      return { ok: false, message: 'Session expired. Sign in again.' }
    }
    if (poll.status === 404) {
      return { ok: false, message: 'We lost track of this run.', code: 'lost' }
    }
    if (!poll.ok) {
      if (attempt + 1 >= maxAttempts) {
        return { ok: false, message: 'Video status check failed' }
      }
      await sleep(intervalMs)
      continue
    }

    const row = (await poll.json().catch(() => null)) as PollRow | null
    if (!row) {
      await sleep(intervalMs)
      continue
    }

    if (row.status === 'completed') {
      if (!row.video_url) {
        return { ok: false, message: 'Video completed without a playback URL' }
      }
      return { ok: true, url: row.video_url }
    }
    if (row.status === 'failed' || row.status === 'cancelled') {
      return { ok: false, message: row.error_message || 'Video generation failed' }
    }

    await sleep(intervalMs)
  }
  return { ok: false, message: 'Video generation timed out — check AI Videos / Library' }
}

/** Poll known job ids until completed / failed (used by Run and by resume-after-refresh). */
export async function pollVideoGenerationIds(
  generationIds: string[],
  deps: VideoPollDeps = {},
): Promise<RunVideoGenerationResult> {
  const fetchImpl = deps.fetchImpl ?? fetch
  const sleep = abortableSleep(deps.sleep ?? defaultSleep, deps.signal)
  const intervalMs = deps.intervalMs ?? DEFAULT_POLL_MS
  const maxAttempts = deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
  const ids = generationIds.map(id => id.trim()).filter(Boolean)
  if (ids.length === 0) {
    return { ok: false, message: 'No video job id to poll' }
  }

  const versions: Array<{ generationId: string; url: string }> = []
  let lastError = 'Video generation failed'
  let lastCode: 'lost' | undefined
  for (const generationId of ids) {
    const polled = await pollOneVideo(generationId, fetchImpl, sleep, intervalMs, maxAttempts, deps.signal)
    if (!polled.ok && polled.code === 'aborted') return ABORTED
    if (!polled.ok) {
      lastError = polled.message
      if (polled.code === 'lost') lastCode = 'lost'
      continue
    }
    versions.push({ generationId, url: polled.url })
  }

  if (versions.length === 0) {
    return { ok: false, message: lastError, code: lastCode }
  }

  return {
    ok: true,
    videoUrl: versions[0].url,
    generationId: versions[0].generationId,
    versions,
  }
}

/** One-shot status check — attach already-finished jobs on project load without a long wait. */
export async function peekVideoGenerationIds(
  generationIds: string[],
  fetchImpl: typeof fetch = fetch,
): Promise<
  | { state: 'completed'; versions: Array<{ generationId: string; url: string }> }
  | { state: 'failed'; message: string }
  | { state: 'lost' }
  | { state: 'pending' }
> {
  const ids = generationIds.map(id => id.trim()).filter(Boolean)
  if (ids.length === 0) return { state: 'pending' }

  const versions: Array<{ generationId: string; url: string }> = []
  let anyPending = false
  let anyLost = false
  let anyFailed = false
  let lastError = 'Video generation failed'

  for (const generationId of ids) {
    const poll = await fetchImpl(`/api/v1/ai-videos/${generationId}`)
    if (poll.status === 401) {
      return { state: 'failed', message: 'Session expired. Sign in again.' }
    }
    if (poll.status === 404) {
      anyLost = true
      continue
    }
    const row = (await poll.json().catch(() => null)) as PollRow | null
    if (!poll.ok || !row) {
      lastError = row?.error_message || 'Video status check failed'
      anyPending = true
      continue
    }
    if (row.status === 'completed' && row.video_url) {
      versions.push({ generationId, url: row.video_url })
      continue
    }
    if (row.status === 'failed' || row.status === 'cancelled') {
      lastError = row.error_message || 'Video generation failed'
      anyFailed = true
      continue
    }
    anyPending = true
  }

  if (anyPending) return { state: 'pending' }
  if (versions.length > 0) return { state: 'completed', versions }
  if (anyFailed) return { state: 'failed', message: lastError }
  if (anyLost) return { state: 'lost' }
  return { state: 'failed', message: lastError }
}

/** POST /api/v1/ai-videos then poll every returned id until completed / failed. */
export async function runVideoGeneration(
  request: ResolvedVideoRun,
  deps: VideoPollDeps = {},
): Promise<RunVideoGenerationResult> {
  const fetchImpl = deps.fetchImpl ?? fetch

  try {
    let requestBody: Record<string, unknown> = {
      prompt: request.prompt,
      model: request.model,
      options: request.options,
      client_source: 'power-studio',
      ...(request.draftPreview ? { draftPreview: true } : {}),
    }
    const submitKey = newSubmitKey()
    let res = await postGenerationSubmit('/api/v1/ai-videos', requestBody, submitKey, { fetchImpl })
    if (res.status === 409 && typeof window !== 'undefined') {
      const quote = await res.clone().json().catch(() => null) as {
        needsOverflowConfirm?: boolean
        credits?: number
        vendor?: 'higgsfield' | 'fal'
      } | null
      if (
        quote?.needsOverflowConfirm === true
        && typeof quote.credits === 'number'
        && (quote.vendor === 'higgsfield' || quote.vendor === 'fal')
        && window.confirm(overflowConfirmCopy(quote.credits, quote.vendor))
      ) {
        requestBody = { ...requestBody, confirmOverflowCredits: quote.credits }
        res = await postGenerationSubmit('/api/v1/ai-videos', requestBody, submitKey, { fetchImpl })
      }
    }

    const body = (await res.json().catch(() => ({}))) as {
      error?: string
      required?: number
      ids?: string[]
      id?: string
    }

    if (!res.ok) {
      const required = typeof body.required === 'number' ? body.required : undefined
      if (res.status === 402) {
        return {
          ok: false,
          message: body.error || 'Insufficient credits',
          code: 'insufficient_credits',
          required,
        }
      }
      return { ok: false, message: body.error || 'Video generation failed to start' }
    }

    const generationIds =
      Array.isArray(body.ids) && body.ids.every(id => typeof id === 'string')
        ? body.ids.filter(id => id.trim().length > 0)
        : typeof body.id === 'string' && body.id.trim()
          ? [body.id.trim()]
          : []
    if (generationIds.length === 0) {
      return { ok: false, message: 'No video job id returned' }
    }

    deps.onStarted?.(generationIds)
    return pollVideoGenerationIds(generationIds, deps)
  } catch {
    return { ok: false, message: 'Video generation failed' }
  }
}
