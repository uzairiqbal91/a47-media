import { NextRequest, NextResponse } from 'next/server'
import type { DeskReadResult } from '@/lib/api/v1/desk-read-schemas'
import {
  deskReadHttpResponse,
  logV1Request,
  notFoundResponse,
  requestSourceIp,
  serverErrorResponse,
  unauthorizedResponse,
  verifyMachineBearerToken,
} from '@/lib/api/v1/machine-auth'
import { readAgentTaskStatus } from '@/lib/api/v1/task-status'
import { taskStatusRequestSchema } from '@/lib/api/v1/task-status-schemas'
import { createServiceClient } from '@/lib/supabase/server'

const ROUTE = '/api/v1/workspaces/[id]/tasks/[taskId]'

function statusFromResult<T>(result: DeskReadResult<T>): number {
  if (result.ok) return 200
  switch (result.reason) {
    case 'not_found':
      return 404
    case 'forbidden':
      return 403
    case 'server_error':
      return 500
    default: {
      const _exhaustive: never = result.reason
      return 500
    }
  }
}

/**
 * Bearer task-status GET (ENG-740).
 * Machine token is `MASTER_LENS_EXPORT_TOKEN`. Cookies are ignored.
 * `X-Actor-Id` is the human (`created_by` or staff). The service role is not
 * the user. A missing actor, an unknown task, and no access share one 404 body.
 */
export async function handleV1TaskGet(
  req: NextRequest,
  ids: { workspaceId: string; taskId: string },
): Promise<NextResponse> {
  const ip = requestSourceIp(req)
  const actorId = req.headers.get('x-actor-id') ?? ''
  const log = (status: number) =>
    logV1Request({
      route: ROUTE,
      workspace_id: ids.workspaceId,
      task_id: ids.taskId,
      actor_id: actorId || 'none',
      status,
      ip,
    })

  if (!verifyMachineBearerToken(req)) {
    log(401)
    return unauthorizedResponse()
  }

  const parsed = taskStatusRequestSchema.safeParse({
    workspaceId: ids.workspaceId,
    taskId: ids.taskId,
    actorId,
  })
  if (!parsed.success) {
    log(404)
    return notFoundResponse()
  }

  try {
    const supabase = await createServiceClient()
    const result = await readAgentTaskStatus(supabase, parsed.data)
    log(statusFromResult(result))
    return deskReadHttpResponse(result)
  } catch (err) {
    console.error(`[api/v1] ${ROUTE} unhandled error`, err)
    log(500)
    return serverErrorResponse()
  }
}
