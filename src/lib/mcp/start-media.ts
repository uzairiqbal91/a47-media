import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { runPublisherAudioScenePost } from '@/app/api/audio-scenes/route'
import { runPublisherImagePost } from '@/app/api/v1/ai-images/route'
import { runPublisherVideoPost } from '@/app/api/v1/ai-videos/route'
import { IMAGE_CREDITS_PER_IMAGE } from '@/lib/ai/ai-image-models'
import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'
import { publicAudioScene, type AudioSceneRow } from '@/lib/ai/audio-scene-api'
import { calculateAudioSceneCredits } from '@/lib/ai/audio-scene-model'
import { createServiceClient } from '@/lib/supabase/server'
import { getGenerationLink, LINK_NOT_FOUND, LINK_NOT_READY } from '@/lib/mcp/b2c-media-links'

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

export async function startImage(publisherId: string, prompt: string): Promise<string> {
  const started = await runPublisherImagePost(requestFor({
    prompt,
    model: IMAGE_MODEL,
    count: 1,
    quality: 'low',
    gpt_size: '1:1',
  }), publisherId)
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
  return `Video started. This spent ${creditPhrase(credits)}.\n${LINK_NOT_READY}\nid: ${id}`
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
  return `Sound scene started. This spent ${creditPhrase(credits)}.\n${LINK_NOT_READY}\nid: ${id}`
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
  if (scene.outputUrl) return `Sound scene ready\n${scene.outputUrl}\nid: ${id}`
  if (scene.status === 'failed') return scene.errorMessage ?? LINK_NOT_READY
  return `${LINK_NOT_READY}\nid: ${id}`
}
