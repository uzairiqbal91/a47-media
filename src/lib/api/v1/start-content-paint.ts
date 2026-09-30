import { NextRequest, NextResponse } from 'next/server'
import { readContentRenderStatus } from '@/lib/api/v1/generation-status'
import type { ContentRenderStatus } from '@/lib/api/v1/generation-status-schemas'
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
  startContentPaintInputSchema,
  startSlidePaintInputSchema,
  type StartContentPaintInput,
} from '@/lib/api/v1/content-paint-schemas'
import { recordCarouselRenderEvent } from '@/lib/content/carousel-render-events'
import {
  DEFAULT_CAROUSEL_AI_IMAGE_MODEL,
  DEFAULT_CAROUSEL_AI_REFERENCE_MODE,
  DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL,
  type CarouselAiImageModel,
  type CarouselAiReferenceMode,
} from '@/lib/content/carousel-ai-models'
import {
  DEFAULT_CAROUSEL_TYPOGRAPHY_MODE,
  type CarouselTypographyMode,
} from '@/lib/content/carousel-typography-mode'
import {
  DEFAULT_CAROUSEL_RENDER_METHOD,
  GRAPHIC_SPEC_NAME,
  readFormatIntent,
  type CarouselRenderMethod,
} from '@/lib/content/format-intent'
import { renderHtmlCarouselForRun } from '@/lib/content/render-html-carousel'
import { renderCarouselVariantsForRun } from '@/lib/content/render-carousel-variants'
import { CAROUSEL_FORMATS } from '@/lib/wizard/format-config'
import { createServiceClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  type WorkspaceActorResult,
} from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfLimited } from '@/lib/workspace/mc-capability-gates'

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

const INVALID_REQUEST_BODY = { error: 'invalid_request' as const }
const RENDER_FAILED_BODY = { error: 'render_failed' as const }

type PaintKind = 'carousel' | 'graphic'

type PaintTarget = {
  id: string
  runId: string
  workspaceId: string
  kind: PaintKind
  runMetadata: unknown
}

type LoadTargetResult =
  | { ok: true; target: PaintTarget }
  | { ok: false; reason: 'not_found' | 'forbidden' | 'server_error' }

/**
 * Bearer start for agency carousel and Graphic paint (ENG-756).
 * Cookies are ignored. `X-Actor-Id` is the human, re-checked with
 * `resolveWorkspaceActor` (`created_by` or staff) immediately before paint.
 * Graphic is the same machine with `spec_name = 'Graphic'` and does not take
 * carousel HTML or typography picks. No Canva, no publisher credits, no Higgsfield.
 */
export async function handleV1ContentPaintStart(
  req: NextRequest,
  args: {
    route: string
    contentOutputId: string
    mode: 'render' | 'slide'
    maxDurationSeconds: number
  },
): Promise<NextResponse> {
  const ip = requestSourceIp(req)
  const actorId = req.headers.get('x-actor-id') ?? ''
  const log = (status: number) =>
    logV1Request({
      route: args.route,
      content_output_id: args.contentOutputId,
      actor_id: actorId || 'none',
      mode: args.mode,
      status,
      ip,
    })

  if (!verifyMachineBearerToken(req)) {
    log(401)
    return unauthorizedResponse()
  }

  if (!v1IdParamSchema.safeParse(args.contentOutputId).success) {
    log(404)
    return notFoundResponse()
  }

  if (!v1IdParamSchema.safeParse(actorId).success) {
    log(403)
    return forbiddenResponse()
  }

  try {
    const supabase = await createServiceClient()
    const loaded = await loadPaintTarget(supabase, args.contentOutputId)
    if (!loaded.ok) {
      const status = loaded.reason === 'not_found' ? 404 : loaded.reason === 'forbidden' ? 403 : 500
      log(status)
      return loaded.reason === 'not_found'
        ? notFoundResponse()
        : loaded.reason === 'forbidden'
          ? forbiddenResponse()
          : serverErrorResponse()
    }

    const actor = await resolveWorkspaceActor(loaded.target.workspaceId, actorId, supabase)
    if (!actor.ok) {
      const response = actorFailure(actor)
      log(response.status)
      return response
    }
    
    // ENG-885: Content render forbids limited/external but allows regular creators
    {
      const capabilityDenial = await forbidIfLimited(supabase, actorId)
      if (capabilityDenial) return capabilityDenial
    }

    const raw = await readJsonBody(req)
    if (args.mode === 'slide') {
      const parsed = startSlidePaintInputSchema.safeParse(raw)
      if (!parsed.success) {
        log(400)
        return invalidRequest()
      }
      if (loaded.target.kind === 'graphic') {
        log(400)
        return invalidRequest()
      }
      const response = await startSlide(supabase, loaded.target, parsed.data.slideIndex, args.maxDurationSeconds)
      log(response.status)
      return response
    }

    const parsed = startContentPaintInputSchema.safeParse(raw)
    if (!parsed.success) {
      log(400)
      return invalidRequest()
    }
    const response = await startRender(
      supabase,
      loaded.target,
      actor.actorUserId,
      parsed.data,
      args.maxDurationSeconds,
    )
    log(response.status)
    return response
  } catch (err) {
    console.error(`[api/v1] ${args.route} unhandled error`, err)
    log(500)
    return serverErrorResponse()
  }
}

async function readJsonBody(req: NextRequest): Promise<unknown> {
  try {
    return await req.json()
  } catch {
    return {}
  }
}

function invalidRequest(): NextResponse {
  return NextResponse.json(INVALID_REQUEST_BODY, { status: 400 })
}

function renderFailed(): NextResponse {
  return NextResponse.json(RENDER_FAILED_BODY, { status: 422 })
}

function actorFailure(result: Exclude<WorkspaceActorResult, { ok: true }>): NextResponse {
  switch (result.reason) {
    case 'not_authorized':
    case 'workspace_not_found':
    case 'not_onboarded':
      return forbiddenResponse()
    case 'infra_error':
      console.error('[api/v1] content paint actor check failed', result.error)
      return serverErrorResponse()
    default: {
      const _exhaustive: never = result
      return _exhaustive
    }
  }
}

type Nested<T> = T | T[] | null | undefined

function firstRel<T>(value: Nested<T>): T | null {
  if (!value) return null
  return Array.isArray(value) ? (value[0] ?? null) : value
}

function paintKind(specName: string): PaintKind | null {
  if (specName === GRAPHIC_SPEC_NAME) return 'graphic'
  if (CAROUSEL_FORMATS.includes(specName)) return 'carousel'
  return null
}

async function loadPaintTarget(
  supabase: ServiceClient,
  contentOutputId: string,
): Promise<LoadTargetResult> {
  const { data, error } = await supabase
    .from('content_outputs')
    .select('id, run_id, client_workspace_id, runs!inner(metadata, format_specs!runs_format_spec_id_fkey(spec_name))')
    .eq('id', contentOutputId)
    .eq('is_current', true)
    .maybeSingle()

  if (error) {
    console.error('[api/v1] content paint lookup failed', error)
    return { ok: false, reason: 'server_error' }
  }
  if (!data?.id || !data.run_id) return { ok: false, reason: 'not_found' }

  const run = firstRel(data.runs as Nested<{ metadata?: unknown; format_specs?: Nested<{ spec_name?: unknown }> }>)
  const spec = firstRel(run?.format_specs)
  const specName = typeof spec?.spec_name === 'string' ? spec.spec_name : ''
  const kind = paintKind(specName)
  if (!kind) return { ok: false, reason: 'not_found' }
  if (typeof data.client_workspace_id !== 'string' || data.client_workspace_id.length === 0) {
    return { ok: false, reason: 'forbidden' }
  }

  return {
    ok: true,
    target: {
      id: String(data.id),
      runId: String(data.run_id),
      workspaceId: data.client_workspace_id,
      kind,
      runMetadata: run?.metadata,
    },
  }
}

function carouselMethod(target: PaintTarget, input: StartContentPaintInput): CarouselRenderMethod {
  if (input.method) return input.method
  return readFormatIntent(target.runMetadata)?.carouselRenderMethod ?? DEFAULT_CAROUSEL_RENDER_METHOD
}

function carouselImageModel(input: StartContentPaintInput, referenceMode: CarouselAiReferenceMode): CarouselAiImageModel {
  if (input.imageModel) return input.imageModel
  return referenceMode === 'raw' ? DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL : DEFAULT_CAROUSEL_AI_IMAGE_MODEL
}

async function startRender(
  supabase: ServiceClient,
  target: PaintTarget,
  actorUserId: string,
  input: StartContentPaintInput,
  maxDurationSeconds: number,
): Promise<NextResponse> {
  const referenceMode = input.referenceMode ?? DEFAULT_CAROUSEL_AI_REFERENCE_MODE
  const imageModel = carouselImageModel(input, referenceMode)
  const isGraphic = target.kind === 'graphic'
  const method = isGraphic ? undefined : carouselMethod(target, input)
  const typographyMode: CarouselTypographyMode | undefined = isGraphic
    ? undefined
    : input.typographyMode ?? DEFAULT_CAROUSEL_TYPOGRAPHY_MODE

  const result = await renderCarouselVariantsForRun({
    runId: target.runId,
    client: supabase,
    expectedWorkspaceId: target.workspaceId,
    actorUserId,
    // ENG-917 — a machine start has no operator in chat to ask: a "no illustrations" slide no real
    // photo passed for is painted as artwork with a review note, as automation's are. Decided by
    // this route, never by a request field.
    unattended: true,
    imageModel,
    referenceMode,
    deadlineAt: Date.now() + maxDurationSeconds * 1_000,
    ...(method ? { method } : {}),
    ...(typographyMode ? { typographyMode } : {}),
  })

  if (result.qa && result.qaSnapshot) {
    const generatedAt = typeof result.qaSnapshot.generatedAt === 'string'
      ? result.qaSnapshot.generatedAt
      : new Date().toISOString()
    await recordCarouselRenderEvent({
      client: supabase,
      workspaceId: target.workspaceId,
      runId: target.runId,
      contentOutputId: target.id,
      origin: 'render_all',
      generatedAt,
      qa: result.qa,
    })
  }

  if (!result.ok) return renderFailed()
  return watchResponse(supabase, target.id)
}

async function startSlide(
  supabase: ServiceClient,
  target: PaintTarget,
  slideIndex: number,
  maxDurationSeconds: number,
): Promise<NextResponse> {
  const result = await renderHtmlCarouselForRun(target.runId, supabase, target.workspaceId, {
    deadlineAt: Date.now() + maxDurationSeconds * 1_000,
    // ENG-917 — as `startRender`: no operator in chat, so artwork with a review note.
    unattended: true,
  })
  if (result.qa && result.qaSnapshot) {
    await recordCarouselRenderEvent({
      client: supabase,
      workspaceId: target.workspaceId,
      runId: target.runId,
      contentOutputId: target.id,
      origin: 'retry_slide',
      generatedAt: result.qaSnapshot.generatedAt,
      qa: result.qa,
    })
  }
  if (!result.ok) return renderFailed()
  if (slideIndex >= result.imageUrls.length) return invalidRequest()
  return watchResponse(supabase, target.id)
}

async function watchResponse(supabase: ServiceClient, contentOutputId: string): Promise<NextResponse> {
  const read = await readContentRenderStatus(supabase, contentOutputId)
  if (!read.ok) return serverErrorResponse()
  return NextResponse.json(read.data, { status: httpStatus(read.data) })
}

function httpStatus(data: ContentRenderStatus): 200 | 202 {
  if (data.status === 'queued' || data.status === 'running') return 202
  return 200
}
