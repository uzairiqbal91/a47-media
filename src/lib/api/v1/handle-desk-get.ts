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

export async function handleV1DeskGet<T>(
  req: NextRequest,
  args: {
    route: string
    id: string
    idField: string
    read: (supabase: ServiceClient, id: string) => Promise<DeskReadResult<T>>
  },
): Promise<NextResponse> {
  const ip = requestSourceIp(req)
  const log = (status: number) =>
    logV1Request({ route: args.route, [args.idField]: args.id, status, ip })

  if (!verifyMachineBearerToken(req)) {
    log(401)
    return unauthorizedResponse()
  }

  if (!v1IdParamSchema.safeParse(args.id).success) {
    log(404)
    return notFoundResponse()
  }

  try {
    const supabase = await createServiceClient()
    const result = await args.read(supabase, args.id)
    log(result.ok ? 200 : result.reason === 'not_found' ? 404 : 500)
    return deskReadHttpResponse(result)
  } catch (err) {
    console.error(`[api/v1] ${args.route} unhandled error`, err)
    log(500)
    return serverErrorResponse()
  }
}
