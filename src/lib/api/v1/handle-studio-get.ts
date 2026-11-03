import { NextRequest, NextResponse } from 'next/server'
import type { DeskReadResult } from '@/lib/api/v1/desk-read-schemas'
import { v1IdParamSchema } from '@/lib/api/v1/desk-read-schemas'
import {
  deskReadHttpResponse,
  logV1Request,
  notFoundResponse,
  requestSourceIp,
  serverErrorResponse,
  unauthorizedResponse,
  verifyMachineBearerToken,
} from '@/lib/api/v1/machine-auth'
import { createServiceClient } from '@/lib/supabase/server'

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

/** Same denial as cookie `requireStudioStaff` when the caller is not staff. */
const STUDIO_STAFF_DENIED_BODY = { error: 'Studio is for the A47 team only.' as const }
const STUDIO_STAFF_CHECK_ERROR_BODY = { error: 'Could not verify access.' as const }

function staffDenied(): NextResponse {
  return NextResponse.json(STUDIO_STAFF_DENIED_BODY, { status: 403 })
}

/**
 * Bearer Studio GET (ENG-738).
 * Phase 1 machine Bearer (`MASTER_LENS_EXPORT_TOKEN`). Cookies are ignored.
 * The token is not a person: staff is the `is_staff` RPC on `X-Actor-Id`
 * (publisher uuid), the same check as the cookie Studio routes. The service
 * role is not authorization.
 */
export async function handleV1StudioGet<T>(
  req: NextRequest,
  args: {
    route: string
    id: string
    read: (supabase: ServiceClient, id: string) => Promise<DeskReadResult<T>>
  },
): Promise<NextResponse> {
  const ip = requestSourceIp(req)
  const actorId = req.headers.get('x-actor-id') ?? ''
  const log = (status: number) =>
    logV1Request({
      route: args.route,
      job_id: args.id,
      actor_id: actorId || 'none',
      status,
      ip,
    })

  if (!verifyMachineBearerToken(req)) {
    log(401)
    return unauthorizedResponse()
  }

  if (!v1IdParamSchema.safeParse(actorId).success) {
    log(403)
    return staffDenied()
  }

  try { // rpc-trycatch-ok: handler-wide error boundary; the is_staff inside checks { error }
    const supabase = await createServiceClient()
    const { data: isStaff, error: staffError } = await supabase.rpc('is_staff', { uid: actorId })
    if (staffError) {
      console.error('[api/v1] studio is_staff failed', staffError)
      log(500)
      return NextResponse.json(STUDIO_STAFF_CHECK_ERROR_BODY, { status: 500 })
    }
    if (!isStaff) {
      log(403)
      return staffDenied()
    }

    if (!v1IdParamSchema.safeParse(args.id).success) {
      log(404)
      return notFoundResponse()
    }

    const result = await args.read(supabase, args.id)
    log(result.ok ? 200 : result.reason === 'not_found' ? 404 : 500)
    return deskReadHttpResponse(result)
  } catch (err) {
    console.error(`[api/v1] ${args.route} unhandled error`, err)
    log(500)
    return serverErrorResponse()
  }
}
