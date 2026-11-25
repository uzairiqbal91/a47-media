import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { checkRateLimit } from '@/lib/api/rate-limit'
import {
  MAX_VIDEO_ROUTER_THUMBNAIL_CHARS, autoVideoInputsSchema, autoVideoReferenceSchema,
  type AutoVideoPlan,
} from '@/lib/ai/ai-video-auto-contracts'
import {
  autoVideoBlockedMixMessage, deterministicAutoVideoPlan, eligibleAutoVideoCapabilities, getAutoVideoModelAvailability,
} from '@/lib/ai/ai-video-auto-plan'
import { ownAiVideoStoragePath, prepareAutoVideoRouterMedia } from '@/lib/ai/ai-video-auto-media'
import { routeAutoVideoPlan } from '@/lib/ai/ai-video-auto-router'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

// Up to twelve sequential five-second media reads plus the eight-second router attempt.
export const maxDuration = 90

const MAX_AUTO_VIDEO_CONFIGURE_BODY_BYTES = 2_000_000
const NO_MAPPING = 'No available model can safely use these inputs. Choose a model manually or change the prompt or references.'
const configureRequestSchema = z.object({
  prompt: autoVideoInputsSchema.shape.prompt,
  references: z.array(autoVideoReferenceSchema.extend({
    routerThumbnail: z.string().max(MAX_VIDEO_ROUTER_THUMBNAIL_CHARS).optional(),
  }).strict()).max(12),
}).strict()

class BodyTooLarge extends Error {}

async function readBoundedJson(request: NextRequest): Promise<unknown> {
  if (!request.body) throw new Error('Missing body')
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let byteLength = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      byteLength += value.byteLength
      if (byteLength > MAX_AUTO_VIDEO_CONFIGURE_BODY_BYTES) throw new BodyTooLarge()
      chunks.push(value)
    }
  } finally {
    try { await reader.cancel() } finally { reader.releaseLock() }
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, byteLength)))
}

export async function POST(request: NextRequest) {
  if (process.env.AI_VIDEO_AUTO_ROUTER_ENABLED !== 'true') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  const startedAt = Date.now()
  const counts = { imageCount: 0, videoCount: 0, audioCount: 0 }
  const log = (outcome: 'configured' | 'authentication_rejected' | 'validation_rejected' | 'rate_limited' | 'media_rejected' | 'no_mapping', plan?: AutoVideoPlan) => {
    console.info('[ai-video-auto-configure]', {
      outcome, durationMs: Date.now() - startedAt, ...counts,
      source: plan?.source ?? null, selectedModel: plan?.model ?? null,
    })
  }
  const reject = (error: string, status = 400, outcome: Parameters<typeof log>[0] = 'validation_rejected') => {
    log(outcome)
    return NextResponse.json({ error }, { status })
  }

  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return reject('Unauthorized', 401, 'authentication_rejected')
  const externalDenial = await forbidExternalUser(user.id, 'own_account')
  if (externalDenial) return externalDenial

  let payload: unknown
  try { payload = await readBoundedJson(request) }
  catch (error) {
    return error instanceof BodyTooLarge
      ? reject('Video configuration request is too large', 413)
      : reject('Invalid request body')
  }
  const requestResult = configureRequestSchema.safeParse(payload)
  if (!requestResult.success) return reject('Invalid video configuration request')
  const { prompt, references } = requestResult.data
  const inputsResult = autoVideoInputsSchema.safeParse({
    prompt, references: references.map(({ routerThumbnail: _thumbnail, ...reference }) => reference),
  })
  if (!inputsResult.success) return reject('Invalid video configuration request. Check the prompt and reference counts.')
  const inputs = inputsResult.data
  counts.imageCount = references.filter(ref => ref.type === 'image').length
  counts.videoCount = references.filter(ref => ref.type === 'video').length
  counts.audioCount = references.filter(ref => ref.type === 'audio').length
  if (references.some(ref => !ownAiVideoStoragePath(ref.url, user.id))) {
    return reject('All references must be from your own video upload storage', 403)
  }
  const thumbnails = references.flatMap(ref => ref.routerThumbnail === undefined ? [] : [{ referenceId: ref.id, dataUrl: ref.routerThumbnail }])
  if (references.some(ref => ref.routerThumbnail !== undefined && ref.type !== 'video') ||
    thumbnails.reduce((total, thumbnail) => total + thumbnail.dataUrl.length, 0) > MAX_VIDEO_ROUTER_THUMBNAIL_CHARS) {
    return reject('Invalid video thumbnails. Use bounded image thumbnails for video references only.')
  }

  const rateLimit = checkRateLimit(`ai-videos:configure:${user.id}`, 10, 60_000)
  if (!rateLimit.allowed) {
    log('rate_limited')
    return NextResponse.json({ error: `Too many video configurations. Try again in ${rateLimit.retryAfterSec} seconds.` }, {
      status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSec) },
    })
  }
  const availability = getAutoVideoModelAvailability()
  const blockedMix = autoVideoBlockedMixMessage(inputs.references)
  if (blockedMix) return reject(blockedMix, 400, 'no_mapping')
  if (eligibleAutoVideoCapabilities(inputs, availability).length === 0) return reject(NO_MAPPING, 400, 'no_mapping')
  const fallbackResponse = (warning: string) => {
    try {
      const fallback = deterministicAutoVideoPlan(inputs, availability)
      const plan = { ...fallback, warnings: [...fallback.warnings, warning] }
      log('configured', plan)
      return NextResponse.json({ plan })
    } catch { return reject(NO_MAPPING, 400, 'no_mapping') }
  }

  if (inputs.references.length) {
    try {
      const serviceClient = await createServiceClient()
      const prepared = await prepareAutoVideoRouterMedia(serviceClient, user.id, inputs.references, thumbnails)
      if (!prepared.ok && prepared.reason === 'analysis_failed') {
        return fallbackResponse('Verified references could not be analyzed. Automatic recommendation fallback was used.')
      }
      if (!prepared.ok) return reject('References could not be verified. Check the uploaded files and video thumbnails, then try again.', 400, 'media_rejected')
    } catch {
      // Preparation includes object and signature checks; an unknown failure cannot prove verification.
      return reject('References could not be verified. Upload them again and retry.', 400, 'media_rejected')
    }
  }

  let plan: AutoVideoPlan
  try { plan = await routeAutoVideoPlan(inputs, availability) }
  catch { return fallbackResponse('Automatic recommendation fallback was used.') }
  log('configured', plan)
  return NextResponse.json({ plan })
}
