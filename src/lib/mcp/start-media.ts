import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { runPublisherAudioScenePost } from '@/app/api/audio-scenes/route'
import { runPublisherImagePost } from '@/app/api/v1/ai-images/route'
import { runPublisherVideoPost } from '@/app/api/v1/ai-videos/route'
import { deterministicAutoImagePlan } from '@/lib/ai/ai-image-auto-plan'
import {
  IMAGE_CREDITS_PER_IMAGE,
  VALID_GPT_QUALITIES,
  VALID_GPT_SIZES,
  VALID_MODELS,
  isGptImageModelId,
  maxBatchFor,
  type ImageModelId,
} from '@/lib/ai/ai-image-models'
import { isSeedreamConfigured } from '@/lib/ai/seedream'
import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'
import { publicAudioScene, type AudioSceneRow } from '@/lib/ai/audio-scene-api'
import { calculateAudioSceneCredits } from '@/lib/ai/audio-scene-model'
import { createServiceClient } from '@/lib/supabase/server'
import { getGenerationLink, LINK_NOT_FOUND, LINK_NOT_READY, withCheckLink } from '@/lib/mcp/b2c-media-links'

export const CANNOT_SPEND = 'This key can look up files but cannot spend credits.'

const IMAGE_MODEL = 'gpt-image-2'
const VIDEO_MODEL = 'kling-3-0'
const VIDEO_SECONDS = 3
const SOUND_SECONDS = 5

function creditPhrase(amount: number): string {
  return amount === 1 ? '1 credit' : `${amount} credits`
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
}

function imageAvailability() {
  const seedream = isSeedreamConfigured()
  const gemini = Boolean(process.env.GEMINI_API_KEY)
  const openrouter = Boolean(process.env.OPENROUTER_API_KEY)
  return {
    seedream,
    'seedream-pro': seedream,
    'gpt-image-2': openrouter,
    'gpt-image-2.5-flare': openrouter,
    'gpt-image-2.5-sunburst': openrouter,
    'nano-banana-flash': gemini,
    'nano-banana-pro': gemini,
  }
}

function chosen(value: string | undefined): string | null {
  const text = value?.trim()
  if (!text || text === 'auto') return null
  return text
}

function imageRequest(input: ImageStart): { error: string } | { body: Record<string, unknown> } {
  const count = Math.min(4, Math.max(1, Math.floor(input.count ?? 1)))
  const shape = chosen(input.shape)
  const quality = chosen(input.quality)
  const askedModel = chosen(input.model)
  if (shape && !(VALID_GPT_SIZES as readonly string[]).includes(shape)) {
    return { error: 'Shape must be Square (1:1), Portrait (9:16), Landscape (16:9), or Auto.' }
  }
  if (quality && !(VALID_GPT_QUALITIES as readonly string[]).includes(quality)) {
    return { error: 'Quality must be Low, Medium, High, or Auto.' }
  }
  if (askedModel && !(VALID_MODELS as readonly string[]).includes(askedModel)) {
    return { error: 'That model is not a choice. Use Auto or one of the listed models.' }
  }

  let model: ImageModelId = IMAGE_MODEL
  let gptSize = shape ?? '1:1'
  let gptQuality = quality ?? 'low'
  if (!askedModel && input.model === 'auto') {
    try {
      const plan = deterministicAutoImagePlan(
        { prompt: input.prompt, referenceImages: [], imageCount: count },
        imageAvailability(),
      )
      model = plan.model
      if (!shape && (VALID_GPT_SIZES as readonly string[]).includes(plan.aspectRatio)) gptSize = plan.aspectRatio
      if (!quality && (VALID_GPT_QUALITIES as readonly string[]).includes(plan.quality)) gptQuality = plan.quality
    } catch {
      model = IMAGE_MODEL
    }
  } else if (askedModel) {
    model = askedModel as ImageModelId
  }

  const usesAspect = isGptImageModelId(model) || model === 'nano-banana-pro' || model === 'nano-banana-flash'
  const body: Record<string, unknown> = {
    prompt: input.prompt,
    model,
    count: Math.min(count, maxBatchFor(model)),
  }
  if (usesAspect) {
    body.gpt_size = shape ?? gptSize
    if (isGptImageModelId(model)) body.quality = quality ?? gptQuality
  } else {
    body.size = '2K'
  }
  return { body }
}

export async function startImage(publisherId: string, promptOrInput: string | ImageStart): Promise<string> {
  const input = typeof promptOrInput === 'string' ? { prompt: promptOrInput } : promptOrInput
  const request = imageRequest(input)
  if ('error' in request) return request.error
  const started = await runPublisherImagePost(requestFor(request.body), publisherId)
  const { status, body } = await readResponse(started)
  if (status >= 400) return errorText(body) ?? 'The image did not start.'
  const images = Array.isArray(body?.images) ? body.images : []
  const row = images[0]
  if (!row || typeof row !== 'object') return 'The image did not start.'
  const id = (row as { id?: unknown }).id
  const imageStatus = (row as { status?: unknown }).status
  if (typeof id !== 'string') return 'The image did not start.'
  if (imageStatus === 'failed') return `The image failed.\n${LINK_NOT_READY}\nid: ${id}`
  if (imageStatus === 'completed') {
    const link = await getGenerationLink(publisherId, { kind: 'image', id })
    return `Started. This spent ${creditPhrase(IMAGE_CREDITS_PER_IMAGE)}.\n${link}`
  }
  return `Image started. This spent ${creditPhrase(IMAGE_CREDITS_PER_IMAGE)}.\n${LINK_NOT_READY}\nid: ${id}`
}

export async function startVideo(publisherId: string, prompt: string): Promise<string> {
  const credits = calculateVideoCreditCost(VIDEO_MODEL, VIDEO_SECONDS, '720p')
  const started = await runPublisherVideoPost(requestFor({
    prompt,
    model: VIDEO_MODEL,
    options: {
      duration: VIDEO_SECONDS,
      resolution: '720p',
      ratio: '16:9',
      quantity: 1,
      generateAudio: false,
    },
  }), publisherId)
  const { status, body } = await readResponse(started)
  if (status >= 400) return errorText(body) ?? 'The video did not start.'
  const ids = Array.isArray(body?.ids) ? body.ids.filter((id): id is string => typeof id === 'string') : []
  const id = ids[0]
  if (!id) return 'The video did not start.'
  return withCheckLink(`Video started. This spent ${creditPhrase(credits)}.\n${LINK_NOT_READY}\nid: ${id}`, id)
}

export async function startSoundScene(publisherId: string, prompt: string): Promise<string> {
  const credits = calculateAudioSceneCredits(SOUND_SECONDS)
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
  if (status === 404) return 'Sound Scene is not turned on for this server.'
  if (status >= 400) return errorText(body) ?? 'The sound scene did not start.'
  const generation = body?.generation
  const id = generation && typeof generation === 'object' ? (generation as { id?: unknown }).id : null
  if (typeof id !== 'string') return 'The sound scene did not start.'
  return withCheckLink(`Sound scene started. This spent ${creditPhrase(credits)}.\n${LINK_NOT_READY}\nid: ${id}`, id)
}

export async function getSoundSceneLink(publisherId: string, id: string): Promise<string> {
  const supabase = await createServiceClient()
  const { data, error } = await supabase
    .from('audio_scene_generations')
    .select('*')
    .eq('id', id)
    .maybeSingle()
  if (error) return LINK_NOT_FOUND
  if (!data || data.publisher_id !== publisherId) return LINK_NOT_FOUND
  const scene = await publicAudioScene(supabase, publisherId, data as AudioSceneRow)
  if (scene.outputUrl) return withCheckLink(`Sound scene ready\n${scene.outputUrl}\nid: ${id}`, id)
  if (scene.status === 'failed') return withCheckLink(scene.errorMessage ?? LINK_NOT_READY, id)
  return withCheckLink(`${LINK_NOT_READY}\nid: ${id}`, id)
}
