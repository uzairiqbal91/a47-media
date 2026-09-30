import { NextRequest, NextResponse } from 'next/server'
import type { ZodType } from 'zod'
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
import { createServiceClient } from '@/lib/supabase/server'
import type { WorkspaceActorResult } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'

export { forbiddenResponse, notFoundResponse, serverErrorResponse, unauthorizedResponse }

export type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

export const INVALID_REQUEST_BODY = { error: 'invalid_request' as const }

type OpenedActor = {
  ok: true
  supabase: ServiceClient
  actorId: string
  log: (status: number, extra?: Record<string, string>) => void
}

type ClosedActor = { ok: false; response: NextResponse }

/**
 * Bearer gate for side-effecting `/api/v1` routes.
 * Cookies are ignored. `X-Actor-Id` is the human, checked as a uuid here and
 * re-checked as workspace owner or staff by the caller before any write.
 */
export async function openV1Actor(
  req: NextRequest,
  args: { route: string; resourceId: string; resourceField: string },
): Promise<OpenedActor | ClosedActor> {
  const ip = requestSourceIp(req)
  const actorId = req.headers.get('x-actor-id') ?? ''
  const log = (status: number, extra?: Record<string, string>) =>
    logV1Request({
      route: args.route,
      [args.resourceField]: args.resourceId,
      actor_id: actorId || 'none',
      status,
      ip,
      ...extra,
    })

  if (!verifyMachineBearerToken(req)) {
    log(401)
    return { ok: false, response: unauthorizedResponse() }
  }
  if (!v1IdParamSchema.safeParse(args.resourceId).success) {
    log(404)
    return { ok: false, response: notFoundResponse() }
  }
  if (!v1IdParamSchema.safeParse(actorId).success) {
    log(403)
    return { ok: false, response: forbiddenResponse() }
  }

  try {
    const supabase = await createServiceClient()
    return { ok: true, supabase, actorId, log }
  } catch (err) {
    console.error(`[api/v1] ${args.route} client failed`, err)
    log(500)
    return { ok: false, response: serverErrorResponse() }
  }
}

/**
 * ENG-925 — an external (allowlisted, non-staff) `X-Actor-Id` may approve or reject, nothing else.
 * Call on every side-effecting Bearer route that is not a review decision.
 */
export async function refuseExternalV1Actor(opened: OpenedActor): Promise<NextResponse | null> {
  const denial = await forbidIfExternal(opened.supabase, opened.actorId)
  if (!denial) return null
  opened.log(403)
  return denial
}

export function jsonOut<T>(schema: ZodType<T>, data: T, status = 200): NextResponse {
  const parsed = schema.safeParse(data)
  if (!parsed.success) {
    console.error('[api/v1] response failed schema', parsed.error.issues)
    return serverErrorResponse()
  }
  return NextResponse.json(parsed.data, { status })
}

export function invalidRequest(): NextResponse {
  return NextResponse.json(INVALID_REQUEST_BODY, { status: 400 })
}

export function actorFailure(result: Exclude<WorkspaceActorResult, { ok: true }>): NextResponse {
  switch (result.reason) {
    case 'not_authorized':
    case 'workspace_not_found':
    case 'not_onboarded':
      return forbiddenResponse()
    case 'infra_error':
      console.error('[api/v1] workspace actor check failed', result.error)
      return serverErrorResponse()
    default: {
      const _exhaustive: never = result
      return _exhaustive
    }
  }
}

export async function readJsonBody(req: NextRequest): Promise<unknown> {
  try {
    return await req.json()
  } catch {
    return {}
  }
}

/** Cookie gate responses carry `code` when they have one. Bearer answers use only `{ error }`. */
export async function v1ErrorFromCookie(res: Response): Promise<NextResponse> {
  const body: unknown = await res.json().catch(() => null)
  const rec = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  const coded = typeof rec.code === 'string' && rec.code.length > 0 ? rec.code : null
  const error = coded ?? fallbackError(res.status)
  return NextResponse.json({ error }, { status: res.status })
}

function fallbackError(status: number): string {
  switch (status) {
    case 400:
      return 'invalid_request'
    case 401:
      return 'Unauthorized'
    case 403:
      return 'Forbidden'
    case 404:
      return 'not_found'
    case 409:
      return 'conflict'
    case 422:
      return 'unprocessable'
    case 502:
      return 'provider_error'
    default:
      return 'server_error'
  }
}
