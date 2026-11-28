import { createHash, randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { runPublisherAudioScenePost } from '@/app/api/audio-scenes/route'
import { runPublisherImagePost } from '@/app/api/v1/ai-images/route'
import { runPublisherVideoPost } from '@/app/api/v1/ai-videos/route'
import { deterministicAutoImagePlan } from '@/lib/ai/ai-image-auto-plan'
import { AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'
import {
  GPT_IMAGE_2_QUALITIES,
  GPT_IMAGE_2_SIZES,
  imageCreditsPerImage,
  isExactCostImageModel,
  VALID_GPT_QUALITIES,
  VALID_GPT_SIZES,
  VALID_MODELS,
  isGptImageModelId,
  isImageModelId,
  maxBatchFor,
  maxReferenceImagesFor,
  resolveImageModelChoice,
  type ImageModelId,
} from '@/lib/ai/ai-image-models'
import { isSeedreamConfigured } from '@/lib/ai/seedream'
import { DEFAULT_GPT_IMAGE_MODEL } from '@/lib/ai/graphic-ladder-limits'
import { publicAudioScene, type AudioSceneRow } from '@/lib/ai/audio-scene-api'
import { formatUsageDollars } from '@/lib/usage/prices'
import { fetchOwnedAudioPreview } from '@/lib/mcp/audio-preview'
import {
  generationViewItem,
  getGenerationLink,
  LINK_NOT_FOUND,
  LINK_NOT_READY,
  MediaLinkUnavailable,
  withCheckLink,
  type MediaLinkResult,
} from '@/lib/mcp/b2c-media-links'
import { MCP_SOUND_CENTS, MCP_SOUND_SECONDS, MCP_VIDEO } from '@/lib/mcp/public-tools'
import {
  imageReferenceCapMessage,
  parseMcpImageReferences,
  resolveMcpImageReferences,
} from '@/lib/mcp/image-references'
import { PHOTO_BOTH_FRAMES, PHOTO_BOTH_SOURCES, chatPhotoForRequest, saveChatPhotoFromHost } from '@/lib/mcp/chat-photo'
import { REFERENCE_ONE_PICTURE, referenceImageAt } from '@/lib/mcp/reference-images'
import type { McpOpenAiFile } from '@/lib/mcp/chat-photo-file'
import { firstFrameOption, resolveMcpVideoReferences } from '@/lib/mcp/video-references'
import { estimateQuoteText, freshQuoteText, prepareMcpVideoQuote, withQuoteNote } from '@/lib/mcp/video-quote'
import { pictureRequestKey } from '@/lib/mcp/picture-request-key'
import { isInsufficientUsage, notEnoughUsageText, readUsageSnapshot } from '@/lib/mcp/usage-left'
import { isMcpV1VideoModel, listVideoModelsText, validateReferenceRoles, type McpVideoStartInput } from '@/lib/mcp/video-catalog'
import { createServiceClient } from '@/lib/supabase/server'
import { lookupMediaIdempotency, parseIdempotencyKey, replayFromLookup } from '@/lib/ai/media-request-claim'
import { VIDEO_ACTIVE_CAP_CODE } from '@/lib/ai/video-active-cap'
import { forceAdVideoHeaders } from '@/lib/ads/force-ad-video-fail'
import type { VideoStartServerOptions } from '@/lib/ads/a47-pays-remake'

export const CANNOT_SPEND = 'This key can look up files but cannot spend usage.'
export const RECONNECT_FOR_WRITE = 'This connection can view files but cannot create them. Reconnect and allow creating media.'

const IMAGE_MODEL: ImageModelId = DEFAULT_GPT_IMAGE_MODEL
const SOUND_SECONDS = MCP_SOUND_SECONDS

/** ENG-1142: usage cents → "$0.62 of usage". */
function usagePhrase(cents: number): string {
  return `${formatUsageDollars(cents)} of usage`
}

/** Exact-cost images (Flare) hold a ceiling and give back what they did not use. */
function imageUsagePhrase(model: string, cents: number): string {
  return isExactCostImageModel(model)
    ? `up to ${usagePhrase(cents)}; what it did not use comes back`
    : usagePhrase(cents)
}

function requestFor(body: unknown, headers?: Record<string, string>): NextRequest {
  return new NextRequest('http://localhost/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

async function readResponse(res: NextResponse): Promise<{ status: number; body: Record<string, unknown> | null }> {
  try {
    const body = await res.json()
    if (!body || typeof body !== 'object') return { status: res.status, body: null }
    return { status: res.status, body: body as Record<string, unknown> }
  } catch {
    return { status: res.status, body: null }
  }
}

function errorText(body: Record<string, unknown> | null): string | null {
  const error = body?.error
  return typeof error === 'string' && error.length > 0 ? error : null
}

export type ImageStart = {
  prompt: string
  model?: string
  shape?: string
  quality?: string
  count?: number
  references?: { id: string }[]
  photo?: McpOpenAiFile
  photoToken?: string
  referenceChoice?: number
  idempotencyKey?: string
}

const CHAT_PHOTO_PLAN_ID = '00000000-0000-4000-8000-000000000000'

function imageAvailability() {
  const seedream = isSeedreamConfigured()
  const gemini = Boolean(process.env.GEMINI_API_KEY)
  const openrouter = Boolean(process.env.OPENROUTER_API_KEY)
  return {
    seedream,
    'seedream-pro': seedream,
    'seedream-5-5': seedream,
    'gpt-image-2.5-flare': openrouter,
    'gpt-image-2.5-sunburst': openrouter,
    'nano-banana-flash': gemini,
    'nano-banana-pro': gemini,
  }
}

function aliasKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ')
}

function listed<T extends string>(value: string, allowed: readonly T[]): value is T {
  return (allowed as readonly string[]).includes(value)
}

/** Ratio codes, plus Square / Portrait / Landscape and the parenthetical labels. */
const SHAPE_ALIASES = new Map<string, (typeof VALID_GPT_SIZES)[number]>()
for (const ratio of VALID_GPT_SIZES) {
  const label = GPT_IMAGE_2_SIZES[ratio]
  SHAPE_ALIASES.set(ratio, ratio)
  SHAPE_ALIASES.set(aliasKey(label), ratio)
  const word = label.split(' ')[0]
  if (word) SHAPE_ALIASES.set(aliasKey(word), ratio)
}

/** Low, Medium, and High. The longer Studio blurbs are not tool labels. */
const QUALITY_ALIASES = new Map<string, (typeof VALID_GPT_QUALITIES)[number]>()
for (const quality of VALID_GPT_QUALITIES) {
  QUALITY_ALIASES.set(quality, quality)
  const word = GPT_IMAGE_2_QUALITIES[quality].split(/[\s—]/)[0]
  if (word) QUALITY_ALIASES.set(aliasKey(word), quality)
}

function resolveAdvertised<T extends string>(
  value: string | undefined,
  aliases: ReadonlyMap<string, T>,
  error: string,
): { error: string } | { value: T | null } {
  const text = value?.trim()
  if (!text || aliasKey(text) === 'auto') return { value: null }
  const mapped = aliases.get(aliasKey(text))
  if (!mapped) return { error }
  return { value: mapped }
}

function resolveModel(value: string | undefined): { error: string } | { model: ImageModelId | null } {
  const raw = value?.trim()
  if (!raw || aliasKey(raw) === 'auto') return { model: null }
  const text = resolveImageModelChoice(raw)
  if (!(VALID_MODELS as readonly string[]).includes(text)) {
    return { error: 'That model is not a choice. Use Auto or one of the listed models.' }
  }
  return { model: text as ImageModelId }
}

/** Owned-looking stand-ins so Auto can see how many references there are before the library lookup. */
function planReferenceUrls(publisherId: string, count: number): string[] {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://example.supabase.co').replace(/\/$/, '')
  return Array.from({ length: count }, (_, index) =>
    `${base}/storage/v1/object/public/ai_videos/${publisherId}/uploads/mcp-img-plan-${index}.png`,
  )
}

/**
 * ENG-2021: a plain picture is the shared GPT default (Flare). The Studio's Auto order puts Sunburst
 * first; here it only decides when a request needs another family (a batch, or many references).
 */
function usualImageModel(planned: ImageModelId): ImageModelId {
  return isGptImageModelId(planned) ? IMAGE_MODEL : planned
}

export function imageRequest(input: ImageStart, publisherId = ''): { error: string } | { body: Record<string, unknown> } {
  // References can change which Auto model fits. An empty list stays on the original request below.
  if ((input.references?.length ?? 0) > 0) return imageRequestWithReferences(input, publisherId)
  const count = Math.min(4, Math.max(1, Math.floor(input.count ?? 1)))
  const shape = resolveAdvertised(
    input.shape,
    SHAPE_ALIASES,
    'Shape must be Square (1:1), Portrait (9:16), Landscape (16:9), or Auto.',
  )
  if ('error' in shape) return shape
  const quality = resolveAdvertised(
    input.quality,
    QUALITY_ALIASES,
    'Quality must be Low, Medium, High, or Auto.',
  )
  if ('error' in quality) return quality
  const askedModel = resolveModel(input.model)
  if ('error' in askedModel) return askedModel

  let model: ImageModelId = askedModel.model ?? IMAGE_MODEL
  let gptSize = shape.value ?? '1:1'
  let gptQuality = quality.value ?? 'low'
  if (!askedModel.model || shape.value === null || quality.value === null) {
    try {
      const plan = deterministicAutoImagePlan(
        { prompt: input.prompt, referenceImages: [], imageCount: count },
        imageAvailability(),
      )
      if (!askedModel.model) model = usualImageModel(plan.model)
      if (shape.value === null && listed(plan.aspectRatio, VALID_GPT_SIZES)) gptSize = plan.aspectRatio
      if (quality.value === null && listed(plan.quality, VALID_GPT_QUALITIES)) gptQuality = plan.quality
    } catch {
      if (!askedModel.model) model = IMAGE_MODEL
    }
  }

  const usesAspect = isGptImageModelId(model) || model === 'nano-banana-pro' || model === 'nano-banana-flash'
  const body: Record<string, unknown> = {
    prompt: input.prompt,
    model,
    count: Math.min(count, maxBatchFor(model)),
  }
  if (usesAspect) {
    body.gpt_size = gptSize
    if (isGptImageModelId(model)) body.quality = gptQuality
  } else {
    body.size = '2K'
  }
  return { body }
}

function imageRequestWithReferences(
  input: ImageStart,
  publisherId: string,
): { error: string } | { body: Record<string, unknown> } {
  const referenceCount = input.references?.length ?? 0
  const count = Math.min(4, Math.max(1, Math.floor(input.count ?? 1)))
  const shape = resolveAdvertised(
    input.shape,
    SHAPE_ALIASES,
    'Shape must be Square (1:1), Portrait (9:16), Landscape (16:9), or Auto.',
  )
  if ('error' in shape) return shape
  const quality = resolveAdvertised(
    input.quality,
    QUALITY_ALIASES,
    'Quality must be Low, Medium, High, or Auto.',
  )
  if ('error' in quality) return quality
  const askedModel = resolveModel(input.model)
  if ('error' in askedModel) return askedModel

  let model: ImageModelId = askedModel.model ?? IMAGE_MODEL
  let gptSize = shape.value ?? '1:1'
  let gptQuality = quality.value ?? 'low'
  if (!askedModel.model || shape.value === null || quality.value === null) {
    try {
      const availability = imageAvailability()
      let plan = deterministicAutoImagePlan(
        { prompt: input.prompt, referenceImages: [], imageCount: count },
        availability,
      )
      if (!askedModel.model && referenceCount > maxReferenceImagesFor(plan.model)) {
        plan = deterministicAutoImagePlan(
          {
            prompt: input.prompt,
            referenceImages: planReferenceUrls(publisherId, referenceCount),
            imageCount: count,
          },
          availability,
        )
      }
      if (!askedModel.model) model = usualImageModel(plan.model)
      if (shape.value === null && listed(plan.aspectRatio, VALID_GPT_SIZES)) gptSize = plan.aspectRatio
      if (quality.value === null && listed(plan.quality, VALID_GPT_QUALITIES)) gptQuality = plan.quality
    } catch {
      if (!askedModel.model) model = IMAGE_MODEL
    }
  }

  const usesAspect = isGptImageModelId(model) || model === 'nano-banana-pro' || model === 'nano-banana-flash'
  const body: Record<string, unknown> = {
    prompt: input.prompt,
    model,
    count: Math.min(count, maxBatchFor(model)),
  }
  if (usesAspect) {
    body.gpt_size = gptSize
    if (isGptImageModelId(model)) body.quality = gptQuality
  } else {
    body.size = '2K'
  }
  return { body }
}

function startText(text: string, error = false): MediaLinkResult {
  return error ? { text, error: true } : { text }
}

async function withReferenceChoice(
  publisherId: string,
  input: McpVideoStartInput,
): Promise<{ ok: true; input: McpVideoStartInput } | { ok: false; message: string }> {
  if (input.referenceChoice == null) return { ok: true, input }
  if (input.photo || input.photoToken || (input.references?.length ?? 0) > 0) {
    return { ok: false, message: REFERENCE_ONE_PICTURE }
  }
  const picked = await referenceImageAt(publisherId, input.referenceChoice)
  if (!picked.ok) return picked
  const { referenceChoice: _choice, ...rest } = input
  // The retry key is set once the request is quoted (withPictureKey), from the filled-in request.
  return { ok: true, input: { ...rest, references: [{ id: picked.id, role: 'first_frame' }] } }
}

/**
 * ENG-1983 finding 2: the default retry key for a video started from a picture, when the caller sent
 * none. It is the picture id plus a fingerprint of the QUOTED request (defaults filled in, so a retry
 * that spells a default out still matches), with signed file links left out (they change on every
 * call; the picture and reference ids stand in for them). The yes (`confirmedUsageCents`) and how the
 * picture arrived (a picked number, a chat photo, the card) are not part of it, so the chat card and a
 * later start_video for the same picture and prompt share one key, and a new prompt is a new video.
 */
export function withPictureKey<T extends { body: Record<string, unknown> }>(
  quote: T,
  input: Pick<McpVideoStartInput, 'idempotencyKey' | 'references'>,
): T {
  if (input.idempotencyKey) return quote
  const references = input.references ?? []
  const picture = references.find((reference) => reference.role === 'first_frame')?.id
  if (!picture || picture === CHAT_PHOTO_PLAN_ID) return quote
  const options = quote.body.options && typeof quote.body.options === 'object'
    ? Object.fromEntries(Object.entries(quote.body.options as Record<string, unknown>).filter(([key]) => !/url/i.test(key)))
    : {}
  const fingerprinted = {
    prompt: quote.body.prompt,
    model: quote.body.model,
    negativePrompt: quote.body.negativePrompt,
    options,
    references: references.map((reference) => ({ id: reference.id, role: reference.role })),
  }
  return { ...quote, body: { ...quote.body, idempotencyKey: pictureRequestKey(picture, fingerprinted) } }
}

async function withChatPhotoToken(
  publisherId: string,
  input: McpVideoStartInput,
): Promise<{ ok: true; input: McpVideoStartInput } | { ok: false; message: string }> {
  if (!input.photoToken) return { ok: true, input }
  if (input.photo) return { ok: false, message: PHOTO_BOTH_SOURCES }
  const saved = await chatPhotoForRequest(publisherId, input.photoToken)
  if (!saved.ok) return saved
  const references = input.references ?? []
  if (references.some((reference) => reference.role === 'first_frame')) {
    return { ok: false, message: PHOTO_BOTH_FRAMES }
  }
  const { photoToken: _token, ...rest } = input
  return { ok: true, input: { ...rest, references: [...references, { id: saved.id, role: 'first_frame' }] } }
}

async function quotedVideo(publisherId: string, input: McpVideoStartInput) {
  const bound = await withChatPhotoToken(publisherId, input)
  if (!bound.ok) return bound
  input = bound.input
  const modelId = input.model?.trim() || MCP_VIDEO.model
  if (!isMcpV1VideoModel(modelId)) {
    return { ok: false as const, message: 'That video model is not available. Call list_video_models.' }
  }
  const references = input.references ?? []
  if (input.photo && references.some((reference) => reference.role === 'first_frame')) {
    return { ok: false as const, message: PHOTO_BOTH_FRAMES }
  }
  const roles = input.photo ? [...references, { role: 'first_frame' as const }] : references
  const roleError = validateReferenceRoles(modelId, roles)
  if (roleError) return { ok: false as const, message: roleError }
  const resolved = references.length === 0
    ? { ok: true as const, options: {} }
    : await resolveMcpVideoReferences(publisherId, references, modelId)
  if (!resolved.ok) return resolved
  const { photo: _photo, ...withoutPhoto } = input
  const quoteInput: McpVideoStartInput = input.photo
    ? {
      ...withoutPhoto,
      references: [...references, { id: CHAT_PHOTO_PLAN_ID, role: 'first_frame' }],
    }
    : withoutPhoto
  // ENG-2453: an image-to-video model refuses a quote with no picture, so the photo not yet saved
  // stands in as its first frame. The start quotes again with the saved photo's own URL.
  const options = input.photo && AI_VIDEO_MODELS[modelId].requiresImage === true
    ? { ...resolved.options, ...firstFrameOption(modelId, planReferenceUrls(publisherId, 1)[0]) }
    : resolved.options
  const quote = prepareMcpVideoQuote(quoteInput, options)
  return quote.ok ? withPictureKey(quote, input) : quote
}

async function attachChatPhoto(
  publisherId: string,
  input: McpVideoStartInput,
): Promise<{ ok: true; input: McpVideoStartInput } | { ok: false; message: string }> {
  if (!input.photo) return { ok: true, input }
  const modelId = input.model?.trim() || MCP_VIDEO.model
  if (!isMcpV1VideoModel(modelId)) {
    return { ok: false, message: 'That video model is not available. Call list_video_models.' }
  }
  const references = input.references ?? []
  if (references.some((reference) => reference.role === 'first_frame')) {
    return { ok: false, message: PHOTO_BOTH_FRAMES }
  }
  const roleError = validateReferenceRoles(modelId, [...references, { role: 'first_frame' }])
  if (roleError) return { ok: false, message: roleError }
  const saved = await saveChatPhotoFromHost(publisherId, input.photo)
  if (!saved.ok) return saved
  const { photo: _photo, ...rest } = input
  return {
    ok: true,
    input: { ...rest, references: [...references, { id: saved.id, role: 'first_frame' }] },
  }
}

async function referencesWithChatPhoto(
  publisherId: string,
  input: ImageStart,
  references: { id: string }[],
): Promise<{ error: string } | { references: { id: string }[] }> {
  if (!input.photo) return { references }
  const { photo, ...rest } = input
  const planned = [...references, { id: CHAT_PHOTO_PLAN_ID }]
  const plannedRequest = imageRequest({ ...rest, references: planned }, publisherId)
  if ('error' in plannedRequest) return plannedRequest
  const model = plannedRequest.body.model
  if (typeof model !== 'string' || !isImageModelId(model)) {
    return { error: 'That model is not a choice. Use Auto or one of the listed models.' }
  }
  if (planned.length > maxReferenceImagesFor(model)) return { error: imageReferenceCapMessage(model) }
  const saved = await saveChatPhotoFromHost(publisherId, photo)
  if (!saved.ok) return { error: saved.message }
  return { references: [...references, { id: saved.id }] }
}

export async function listVideoModels(): Promise<MediaLinkResult> {
  return { text: listVideoModelsText() }
}

export async function estimateVideoCost(
  publisherId: string,
  input: McpVideoStartInput,
): Promise<MediaLinkResult> {
  const chosen = await withReferenceChoice(publisherId, input)
  if (!chosen.ok) return startText(chosen.message, true)
  const quote = await quotedVideo(publisherId, chosen.input)
  if (!quote.ok) return startText(quote.message, true)
  return { text: estimateQuoteText(quote) }
}

export async function startImage(
  publisherId: string,
  promptOrInput: string | ImageStart,
): Promise<MediaLinkResult> {
  let raw: ImageStart = typeof promptOrInput === 'string' ? { prompt: promptOrInput } : { ...promptOrInput }
  if (raw.photo && raw.photoToken) return startText(PHOTO_BOTH_SOURCES, true)
  const hideChoiceId = raw.referenceChoice != null
  if (raw.referenceChoice != null) {
    if (raw.photo || raw.photoToken || (raw.references?.length ?? 0) > 0) {
      return startText(REFERENCE_ONE_PICTURE, true)
    }
    const picked = await referenceImageAt(publisherId, raw.referenceChoice)
    if (!picked.ok) return startText(picked.message, true)
    raw = { ...raw, references: [...(raw.references ?? []), { id: picked.id }] }
    delete raw.referenceChoice
  }
  const parsedReferences = parseMcpImageReferences(raw.references)
  if ('error' in parsedReferences) return startText(parsedReferences.error, true)
  if (raw.photoToken) {
    const saved = await chatPhotoForRequest(publisherId, raw.photoToken)
    if (!saved.ok) return startText(saved.message, true)
    parsedReferences.references = [...parsedReferences.references, { id: saved.id }]
  }
  const withPhoto = await referencesWithChatPhoto(publisherId, raw, parsedReferences.references)
  if ('error' in withPhoto) return startText(withPhoto.error, true)
  const { photo: _photo, ...rest } = raw
  const input: ImageStart = { ...rest, references: withPhoto.references }
  const request = imageRequest(input, publisherId)
  if ('error' in request) return startText(request.error, true)
  if (input.references && input.references.length > 0) {
    const model = request.body.model
    if (typeof model !== 'string' || !isImageModelId(model)) {
      return startText('That model is not a choice. Use Auto or one of the listed models.', true)
    }
    if (input.references.length > maxReferenceImagesFor(model)) {
      return startText(imageReferenceCapMessage(model), true)
    }
    const resolved = await resolveMcpImageReferences(
      publisherId,
      input.references.map((reference) => reference.id),
    )
    if (!resolved.ok) return startText(resolved.message, true)
    request.body.reference_image_urls = resolved.urls
  }
  if (input.idempotencyKey) request.body.idempotencyKey = input.idempotencyKey
  const started = await runPublisherImagePost(requestFor(request.body), publisherId)
  const { status, body } = await readResponse(started)
  if (status >= 400) return startText(errorText(body) ?? 'The image did not start.', true)
  const images = Array.isArray(body?.images) ? body.images : []
  const row = images[0]
  if (!row || typeof row !== 'object') return startText('The image did not start.', true)
  const id = (row as { id?: unknown }).id
  const imageStatus = (row as { status?: unknown }).status
  if (typeof id !== 'string') return startText('The image did not start.', true)
  const startedIds = images
    .map((image: unknown) => (image && typeof image === 'object' ? (image as { id?: unknown }).id : null))
    .filter((value: unknown): value is string => typeof value === 'string')
  const model = typeof request.body.model === 'string' ? request.body.model : IMAGE_MODEL
  const spent = imageUsagePhrase(model, imageCreditsPerImage(model, typeof request.body.quality === 'string' ? request.body.quality : null))
  const item = generationViewItem({
    id,
    type: 'image',
    status: typeof imageStatus === 'string' ? imageStatus : 'processing',
    title: input.prompt,
  })
  const visible = (text: string) => (hideChoiceId ? text.replace(/\n?id:\s*\S+/g, '').trim() : text)
  if (imageStatus === 'failed') {
    return { text: visible(`The image failed.\n${LINK_NOT_READY}\nid: ${id}`), item, startedIds }
  }
  if (imageStatus === 'completed') {
    const link = await getGenerationLink(publisherId, { kind: 'image', id })
    const preview: MediaLinkResult = {
      text: visible(`Started. This used ${spent}.\n${link.text}`),
      item: link.item ?? item,
      startedIds,
    }
    if (link.image) preview.image = link.image
    if (link.audio) preview.audio = link.audio
    return preview
  }
  return { text: visible(`Image started. This used ${spent}.\n${LINK_NOT_READY}\nid: ${id}`), item, startedIds }
}

export async function startVideo(
  publisherId: string,
  promptOrInput: string | McpVideoStartInput,
  // Set by our own code only, never from tool input.
  extra?: { forceAdCopyrightWorkspaceId?: string } & VideoStartServerOptions,
): Promise<MediaLinkResult> {
  let raw: McpVideoStartInput = typeof promptOrInput === 'string' ? { prompt: promptOrInput } : promptOrInput
  const chosen = await withReferenceChoice(publisherId, raw)
  if (!chosen.ok) return startText(chosen.message, true)
  raw = chosen.input
  if (raw.photo) {
    const preview = await quotedVideo(publisherId, raw)
    if (!preview.ok) return startText(preview.message, true)
    const confirmed = raw.confirmedUsageCents
    const mustMatch = !preview.historicalDefault || confirmed !== undefined
    if (mustMatch && confirmed !== preview.usageCents) return startText(freshQuoteText(preview))
  }
  const attached = await attachChatPhoto(publisherId, raw)
  if (!attached.ok) return startText(attached.message, true)
  const input = attached.input
  const quote = await quotedVideo(publisherId, input)
  if (!quote.ok) return startText(quote.message, true)
  const confirmed = input.confirmedUsageCents
  const mustMatch = !quote.historicalDefault || confirmed !== undefined
  if (mustMatch && confirmed !== quote.usageCents) return startText(freshQuoteText(quote))
  // ENG-1983: the route answers a replay and a fresh start with the same body, so the key's claim
  // is read first. A key that is already claimed is a replay: it reports that job, never a charge.
  const key = parseIdempotencyKey(quote.body.idempotencyKey)
  const prior = typeof key === 'string' ? await priorVideoClaim(publisherId, key) : null
  if (prior?.replay) return replayedVideo(prior.replay.ids[0], prior.replay.status, input.prompt)
  const started = await runPublisherVideoPost(
    requestFor(quote.body, forceAdVideoHeaders(extra?.forceAdCopyrightWorkspaceId)),
    publisherId,
    extra?.a47Pays === true
      ? { a47Pays: true, ...(extra.a47PaysWorkspaceId ? { a47PaysWorkspaceId: extra.a47PaysWorkspaceId } : {}) }
      : extra?.guestOwnAccount === true ? { guestOwnAccount: true } : undefined,
  )
  const { status, body } = await readResponse(started)
  if (status >= 400) {
    const refused = errorText(body)
    if (isInsufficientUsage(status, refused)) {
      // The route's 402 carries the amount it actually refused on; the quote is the fallback.
      const needed = typeof body?.required === 'number' && body.required > 0 ? body.required : quote.usageCents
      return startText(notEnoughUsageText(needed, await readUsageSnapshot(publisherId)), true)
    }
    const failure = startText(refused ?? 'The video did not start.', true)
    return status === 429 && body?.code === VIDEO_ACTIVE_CAP_CODE ? { ...failure, videoLimit: true } : failure
  }
  const ids = Array.isArray(body?.ids) ? body.ids.filter((id): id is string => typeof id === 'string') : []
  const id = ids[0]
  if (!id) return startText('The video did not start.', true)
  const replyStatus = typeof body?.status === 'string' ? body.status : 'pending'
  if (prior) return replayedVideo(id, replyStatus, input.prompt)
  if (replyStatus === 'failed') {
    return {
      text: await videoReplyText('The video did not start.', id),
      item: generationViewItem({ id, type: 'video', status: 'failed', title: input.prompt }),
      error: true,
    }
  }
  const jobStatus = replyStatus === 'completed' ? 'completed' : 'processing'
  const text = await videoReplyText(
    `${withQuoteNote(`Video started. This used ${usagePhrase(quote.usageCents)}. The card shows it when it is ready.`, quote)}\n${LINK_NOT_READY}`,
    id,
  )
  return {
    text,
    item: generationViewItem({ id, type: 'video', status: jobStatus, title: input.prompt }),
  }
}

/** The claim already made with this key, or null for a first start (or an unreadable lookup). */
async function priorVideoClaim(
  publisherId: string,
  key: string,
): Promise<{ replay: ReturnType<typeof replayFromLookup> } | null> {
  try {
    const supabase = await createServiceClient()
    const found = await lookupMediaIdempotency(supabase, 'video', publisherId, key)
    // A claim with no job yet is still starting: the route waits for it and replays it.
    return found ? { replay: replayFromLookup(found) } : null
  } catch {
    // The route still replays this key without a second charge; only the wording falls back.
    return null
  }
}

/** Id plus a Check link, including when the request has no host header. */
async function videoReplyText(text: string, id: string): Promise<string> {
  const withId = `${text}\nid: ${id}`
  const linked = await withCheckLink(withId, id)
  return linked.includes('\nCheck:') ? linked : `${withId}\nCheck: /dashboard/library?item=${id}`
}

/** A retry of a start that already ran. It never says "This used": nothing new was charged. */
async function replayedVideo(id: string, status: string, title: string): Promise<MediaLinkResult> {
  if (status === 'failed' || status === 'cancelled') {
    return {
      text: await videoReplyText(
        'This video failed. No new charge. To try again, start a new video without this idempotencyKey.',
        id,
      ),
      item: generationViewItem({ id, type: 'video', status: 'failed', title }),
      error: true,
      replayed: true,
    }
  }
  if (status === 'completed') {
    return {
      text: await videoReplyText('This video is already done. No new charge. The card shows it.', id),
      item: generationViewItem({ id, type: 'video', status: 'completed', title }),
      replayed: true,
    }
  }
  return {
    text: await videoReplyText(
      'This video already started. No new charge. The card shows it when it is ready.',
      id,
    ),
    item: generationViewItem({ id, type: 'video', status: 'processing', title }),
    replayed: true,
  }
}

/**
 * The sound route replays by generation id, so a caller key maps to one fixed id per account
 * (ENG-1983). A retry after a 503 then returns the first scene instead of charging again.
 */
export function soundSceneIdFor(publisherId: string, idempotencyKey: string): string {
  const hex = createHash('sha256').update(`mcp-sound-scene:${publisherId}:${idempotencyKey}`).digest('hex')
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export async function startSoundScene(
  publisherId: string,
  prompt: string,
  idempotencyKey?: string,
): Promise<MediaLinkResult> {
  const credits = MCP_SOUND_CENTS
  const key = idempotencyKey?.trim()
  const generationId = key ? soundSceneIdFor(publisherId, key) : randomUUID()
  const started = await runPublisherAudioScenePost(requestFor({
    generationId,
    sourceMode: 'text',
    promptParts: [{ type: 'text', text: prompt }],
    references: [],
    imageAssetId: null,
    requestedDurationSeconds: SOUND_SECONDS,
    config: { speechRate: 0, loudness: 0, pitch: 0, format: 'mp3', sampleRate: 44100 },
  }), publisherId, { actorAlreadyAuthorized: true })
  const { status, body } = await readResponse(started)
  if (status === 404) return startText('Sound Scene is not turned on for this server.', true)
  if (status >= 400) return startText(errorText(body) ?? 'The sound scene did not start.', true)
  const generation = body?.generation
  const id = generation && typeof generation === 'object' ? (generation as { id?: unknown }).id : null
  if (typeof id !== 'string') return startText('The sound scene did not start.', true)
  // The route sets replayed only when this id already existed. A fresh 200 is still a new charge.
  if (body?.replayed === true) {
    const sceneStatus = (generation as { status?: unknown }).status
    if (sceneStatus === 'failed' || sceneStatus === 'cancelled') {
      return {
        text: await withCheckLink(`This sound scene failed. No new charge.\nid: ${id}`, id),
        item: generationViewItem({ id, type: 'voice', status: 'failed', title: prompt }),
        error: true,
      }
    }
    const done = sceneStatus === 'completed'
    return {
      text: await withCheckLink(done
        ? `This sound scene is already done. No new charge. Poll get_sound_scene_link for the file.\nid: ${id}`
        : `This sound scene already started. No new charge.\n${LINK_NOT_READY}\nid: ${id}`, id),
      item: generationViewItem({ id, type: 'voice', status: done ? 'completed' : 'processing', title: prompt }),
    }
  }
  return {
    text: await withCheckLink(`Sound scene started. This used ${usagePhrase(credits)}.\n${LINK_NOT_READY}\nid: ${id}`, id),
    item: generationViewItem({ id, type: 'voice', status: 'processing', title: prompt }),
  }
}

export async function getSoundSceneLink(publisherId: string, id: string): Promise<MediaLinkResult> {
  const supabase = await createServiceClient()
  const { data, error } = await supabase
    .from('audio_scene_generations')
    .select('*')
    .eq('id', id)
    .maybeSingle()
  if (error) throw new MediaLinkUnavailable()
  if (!data || data.publisher_id !== publisherId) return startText(LINK_NOT_FOUND)
  const scene = await publicAudioScene(supabase, publisherId, data as AudioSceneRow)
  const item = generationViewItem({
    id,
    type: 'voice',
    status: scene.status,
    title: 'Sound scene',
    ...(scene.outputUrl ? { src: scene.outputUrl } : {}),
  })
  if (scene.outputUrl) {
    const text = await withCheckLink(`Sound scene ready\n${scene.outputUrl}\nid: ${id}`, id)
    const preview = await fetchOwnedAudioPreview(scene.outputUrl)
    const body = preview.note ? `${text}\n${preview.note}` : text
    if (!preview.audio) return { text: body, item }
    return { text: body, audio: preview.audio, item }
  }
  if (scene.status === 'failed') {
    return { text: await withCheckLink(scene.errorMessage ?? LINK_NOT_READY, id), item }
  }
  return { text: await withCheckLink(`${LINK_NOT_READY}\nid: ${id}`, id), item }
}
