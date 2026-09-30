import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import type { z } from 'zod'
import { runPublisherImagePost } from '@/app/api/ai-images/route'
import { runPublisherVideoPost } from '@/app/api/ai-videos/route'
import { runPublisherVoicePost } from '@/app/api/ai-voice/route'
import type { PublisherGenerationKind } from '@/lib/api/v1/generation-status-schemas'
import { readPublisherGeneration } from '@/lib/api/v1/generation-status'
import { v1IdParamSchema } from '@/lib/api/v1/desk-read-schemas'
import {
  forbiddenResponse,
  logV1Request,
  notFoundResponse,
  requestSourceIp,
  serverErrorResponse,
  unauthorizedResponse,
  verifyMachineBearerToken,
} from '@/lib/api/v1/machine-auth'
import {
  INSUFFICIENT_CREDITS_ERROR,
  publisherMediaStartResponseSchema,
  startPublisherImageInputSchema,
  startPublisherVideoInputSchema,
  startPublisherVoiceInputSchema,
} from '@/lib/api/v1/publisher-media-start-schemas'
import { createServiceClient } from '@/lib/supabase/server'
import { forbidIfLimited } from '@/lib/workspace/mc-capability-gates'

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

type StartRunner = (request: NextRequest, publisherId: string) => Promise<NextResponse>

const RUNNERS: Record<PublisherGenerationKind, StartRunner> = {
  image: runPublisherImagePost,
  video: runPublisherVideoPost,
  voice: runPublisherVoicePost,
}

const INPUTS = {
  image: startPublisherImageInputSchema,
  video: startPublisherVideoInputSchema,
  voice: startPublisherVoiceInputSchema,
} as const

/**
 * Bearer start for publisher image, video, and voice.
 * Cookies are ignored. `X-Actor-Id` must be the publisher whose credits are spent.
 * The cookie starters own `deduct_credits` and the existing refunds, so this handler
 * does not insert a credits row and does not call Higgsfield.
 */
export async function handleV1PublisherMediaStart(
  req: NextRequest,
  args: { route: string; kind: PublisherGenerationKind; publisherId: string },
): Promise<NextResponse> {
  const ip = requestSourceIp(req)
  const actorId = req.headers.get('x-actor-id') ?? ''
  const log = (status: number) =>
    logV1Request({
      route: args.route,
      publisher_id: args.publisherId,
      actor_id: actorId || 'none',
      kind: args.kind,
      status,
      ip,
    })

  if (!verifyMachineBearerToken(req)) {
    log(401)
    return unauthorizedResponse()
  }

  if (!v1IdParamSchema.safeParse(args.publisherId).success) {
    log(404)
    return notFoundResponse()
  }

  if (!v1IdParamSchema.safeParse(actorId).success || actorId !== args.publisherId) {
    log(403)
    return forbiddenResponse()
  }

  try {
    const supabase = await createServiceClient()
    const { data: publisher, error: publisherError } = await supabase
      .from('publishers')
      .select('id')
      .eq('id', args.publisherId)
      .maybeSingle()

    if (publisherError) {
      console.error('[api/v1] publisher lookup failed', publisherError)
      log(500)
      return serverErrorResponse()
    }
    if (!publisher) {
      log(404)
      return notFoundResponse()
    }

    // ENG-885: Consumer media generation forbids limited/external users but allows regular creators
    {
      const capabilityDenial = await forbidIfLimited(supabase, args.publisherId)
      if (capabilityDenial) return capabilityDenial
    }

    const raw = await req.json().catch(() => null)
    const parsed = INPUTS[args.kind].safeParse(raw)
    if (!parsed.success || rejectsHiggsfield(parsed.data)) {
      log(400)
      return NextResponse.json({ error: 'invalid_request' }, { status: 400 })
    }

    const prepared = prepareBody(args.kind, parsed.data)
    const inner = new NextRequest(req.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(prepared.body),
    })
    const started = await RUNNERS[args.kind](inner, args.publisherId)
    const payload = await readJson(started)
    const response = await toV1Response(supabase, args.kind, args.publisherId, started, payload, prepared.watchId)
    log(response.status)
    return response
  } catch (err) {
    console.error(`[api/v1] ${args.route} unhandled error`, err)
    log(500)
    return serverErrorResponse()
  }
}

function rejectsHiggsfield(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false
  const record = data as { model?: unknown; voice?: { model?: unknown } }
  const names = [record.model, record.voice?.model]
  return names.some((name) => typeof name === 'string' && name.toLowerCase().includes('higgsfield'))
}

function prepareBody(
  kind: PublisherGenerationKind,
  data: z.infer<(typeof INPUTS)[PublisherGenerationKind]>,
): { body: unknown; watchId?: string } {
  switch (kind) {
    case 'image':
    case 'video':
      return { body: data }
    case 'voice': {
      const voice = data as z.infer<typeof startPublisherVoiceInputSchema>
      const generationId = voice.generationId ?? randomUUID()
      return { body: { ...voice, generationId }, watchId: generationId }
    }
    default: {
      const _exhaustive: never = kind
      return _exhaustive
    }
  }
}

async function readJson(res: NextResponse): Promise<unknown> {
  try {
    return await res.json()
  } catch {
    return null
  }
}

function errorText(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object' || !('error' in payload)) return null
  const error = (payload as { error: unknown }).error
  return typeof error === 'string' && error.length > 0 ? error : null
}

function idsFromPayload(kind: PublisherGenerationKind, payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return []
  const body = payload as Record<string, unknown>
  switch (kind) {
    case 'image':
      if (!Array.isArray(body.images)) return []
      return body.images.flatMap((row) => {
        if (!row || typeof row !== 'object') return []
        const id = (row as { id?: unknown }).id
        return typeof id === 'string' ? [id] : []
      })
    case 'video':
      if (!Array.isArray(body.ids)) return []
      return body.ids.filter((id): id is string => typeof id === 'string')
    case 'voice': {
      const generation = body.generation
      if (!generation || typeof generation !== 'object') return []
      const id = (generation as { id?: unknown }).id
      return typeof id === 'string' ? [id] : []
    }
    default: {
      const _exhaustive: never = kind
      return _exhaustive
    }
  }
}

async function loadGenerations(
  supabase: ServiceClient,
  kind: PublisherGenerationKind,
  publisherId: string,
  ids: string[],
): Promise<NextResponse> {
  const generations = []
  for (const id of ids) {
    const read = await readPublisherGeneration(supabase, kind, id)
    if (!read.ok || read.data.publisher_id !== publisherId) return serverErrorResponse()
    generations.push(read.data)
  }
  const parsed = publisherMediaStartResponseSchema.safeParse({ generations })
  if (!parsed.success) return serverErrorResponse()
  const waiting = parsed.data.generations.some((row) => row.status === 'queued' || row.status === 'running')
  return NextResponse.json(parsed.data, { status: waiting ? 202 : 200 })
}

async function toV1Response(
  supabase: ServiceClient,
  kind: PublisherGenerationKind,
  publisherId: string,
  started: NextResponse,
  payload: unknown,
  watchId: string | undefined,
): Promise<NextResponse> {
  const ids = idsFromPayload(kind, payload)
  const watchIds = ids.length > 0 ? ids : watchId ? [watchId] : []

  if (started.status >= 200 && started.status < 300) {
    if (watchIds.length === 0) return serverErrorResponse()
    return loadGenerations(supabase, kind, publisherId, watchIds)
  }

  if (started.status === 402) {
    const message = errorText(payload) ?? ''
    if (message.includes(INSUFFICIENT_CREDITS_ERROR)) {
      return NextResponse.json({ error: INSUFFICIENT_CREDITS_ERROR }, { status: 402 })
    }
    return serverErrorResponse()
  }

  if (started.status === 400 || started.status === 409 || started.status === 429) {
    const retryAfter = started.headers.get('retry-after')
    return NextResponse.json(
      { error: errorText(payload) ?? 'invalid_request' },
      { status: started.status, headers: retryAfter ? { 'Retry-After': retryAfter } : undefined },
    )
  }

  if (started.status === 404) return notFoundResponse()

  if ((started.status === 500 || started.status === 502) && watchIds.length > 0) {
    const loaded = await loadGenerations(supabase, kind, publisherId, watchIds)
    if (loaded.status < 500) return loaded
  }

  return serverErrorResponse()
}
