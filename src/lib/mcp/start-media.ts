import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { runPublisherAudioScenePost } from '@/app/api/audio-scenes/route'
import { runPublisherImagePost } from '@/app/api/v1/ai-images/route'
import { runPublisherVideoPost } from '@/app/api/v1/ai-videos/route'
import { deterministicAutoImagePlan } from '@/lib/ai/ai-image-auto-plan'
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
import { resolveMcpVideoReferences } from '@/lib/mcp/video-references'
import { estimateQuoteText, freshQuoteText, prepareMcpVideoQuote } from '@/lib/mcp/video-quote'
import { isMcpV1VideoModel, listVideoModelsText, validateReferenceRoles, type McpVideoStartInput } from '@/lib/mcp/video-catalog'
import { createServiceClient } from '@/lib/supabase/server'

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

function requestFor(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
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
}

function imageAvailability() {
  const seedream = isSeedreamConfigured()
  const gemini = Boolean(process.env.GEMINI_API_KEY)
  const openrouter = Boolean(process.env.OPENROUTER_API_KEY)
  return {
    seedream,
    'seedream-pro': seedream,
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

function imageRequest(input: ImageStart, publisherId = ''): { error: string } | { body: Record<string, unknown> } {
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
      if (!askedModel.model) model = plan.model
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
      if (!askedModel.model) model = plan.model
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

async function quotedVideo(publisherId: string, input: McpVideoStartInput) {
  const modelId = input.model?.trim() || MCP_VIDEO.model
  if (!isMcpV1VideoModel(modelId)) {
    return { ok: false as const, message: 'That video model is not available. Call list_video_models.' }
  }
  const references = input.references ?? []
  const roleError = validateReferenceRoles(modelId, references)
  if (roleError) return { ok: false as const, message: roleError }
  const resolved = references.length === 0
    ? { ok: true as const, options: {} }
    : await resolveMcpVideoReferences(publisherId, references, modelId)
  if (!resolved.ok) return resolved
  return prepareMcpVideoQuote(input, resolved.options)
}

export async function listVideoModels(): Promise<MediaLinkResult> {
  return { text: listVideoModelsText() }
}

export async function estimateVideoCost(
  publisherId: string,
  input: McpVideoStartInput,
): Promise<MediaLinkResult> {
  const quote = await quotedVideo(publisherId, input)
  if (!quote.ok) return startText(quote.message, true)
  return { text: estimateQuoteText(quote) }
}

export async function startImage(
  publisherId: string,
  promptOrInput: string | ImageStart,
): Promise<MediaLinkResult> {
  const parsedReferences = parseMcpImageReferences(
    typeof promptOrInput === 'string' ? undefined : promptOrInput.references,
  )
  if ('error' in parsedReferences) return startText(parsedReferences.error, true)
  const input = typeof promptOrInput === 'string'
    ? { prompt: promptOrInput }
    : { ...promptOrInput, references: parsedReferences.references }
  const request = imageRequest(input, publisherId)
  if ('error' in request) return startText(request.error, true)
  if (parsedReferences.references.length > 0) {
    const model = request.body.model
    if (typeof model !== 'string' || !isImageModelId(model)) {
      return startText('That model is not a choice. Use Auto or one of the listed models.', true)
    }
    if (parsedReferences.references.length > maxReferenceImagesFor(model)) {
      return startText(imageReferenceCapMessage(model), true)
    }
    const resolved = await resolveMcpImageReferences(
      publisherId,
      parsedReferences.references.map((reference) => reference.id),
    )
    if (!resolved.ok) return startText(resolved.message, true)
    request.body.reference_image_urls = resolved.urls
  }
  const started = await runPublisherImagePost(requestFor(request.body), publisherId)
  const { status, body } = await readResponse(started)
  if (status >= 400) return startText(errorText(body) ?? 'The image did not start.', true)
  const images = Array.isArray(body?.images) ? body.images : []
  const row = images[0]
  if (!row || typeof row !== 'object') return startText('The image did not start.', true)
  const id = (row as { id?: unknown }).id
  const imageStatus = (row as { status?: unknown }).status
  if (typeof id !== 'string') return startText('The image did not start.', true)
  const model = typeof request.body.model === 'string' ? request.body.model : IMAGE_MODEL
  const spent = imageUsagePhrase(model, imageCreditsPerImage(model, typeof request.body.quality === 'string' ? request.body.quality : null))
  const item = generationViewItem({
    id,
    type: 'image',
    status: typeof imageStatus === 'string' ? imageStatus : 'processing',
    title: input.prompt,
  })
  if (imageStatus === 'failed') {
    return { text: `The image failed.\n${LINK_NOT_READY}\nid: ${id}`, item }
  }
  if (imageStatus === 'completed') {
    const link = await getGenerationLink(publisherId, { kind: 'image', id })
    const preview: MediaLinkResult = {
      text: `Started. This used ${spent}.\n${link.text}`,
      item: link.item ?? item,
    }
    if (link.image) preview.image = link.image
    if (link.audio) preview.audio = link.audio
    return preview
  }
  return { text: `Image started. This used ${spent}.\n${LINK_NOT_READY}\nid: ${id}`, item }
}

export async function startVideo(
  publisherId: string,
  promptOrInput: string | McpVideoStartInput,
): Promise<MediaLinkResult> {
  const input: McpVideoStartInput = typeof promptOrInput === 'string' ? { prompt: promptOrInput } : promptOrInput
  const quote = await quotedVideo(publisherId, input)
  if (!quote.ok) return startText(quote.message, true)
  const confirmed = input.confirmedUsageCents
  const mustMatch = !quote.historicalDefault || confirmed !== undefined
  if (mustMatch && confirmed !== quote.usageCents) return startText(freshQuoteText(quote), true)
  const started = await runPublisherVideoPost(requestFor(quote.body), publisherId)
  const { status, body } = await readResponse(started)
  if (status >= 400) return startText(errorText(body) ?? 'The video did not start.', true)
  const ids = Array.isArray(body?.ids) ? body.ids.filter((id): id is string => typeof id === 'string') : []
  const id = ids[0]
  if (!id) return startText('The video did not start.', true)
  const jobStatus = body?.status === 'completed' ? 'completed' : 'processing'
  return {
    text: await withCheckLink(`Video started. This used ${usagePhrase(quote.usageCents)}.\n${LINK_NOT_READY}\nid: ${id}`, id),
    item: generationViewItem({ id, type: 'video', status: jobStatus, title: input.prompt }),
  }
}

export async function startSoundScene(publisherId: string, prompt: string): Promise<MediaLinkResult> {
  const credits = MCP_SOUND_CENTS
  const generationId = randomUUID()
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
