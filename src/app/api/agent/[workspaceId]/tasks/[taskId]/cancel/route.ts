import { z } from 'zod'

import { cancelAgentTask } from '@/lib/agent/durable/cancellation'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const cancelRequestSchema = z.object({
  reason: z.string().trim().min(1).max(1000).optional(),
}).strict()

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

function errorStatus(error: unknown): number {
  const message = error instanceof Error ? error.message : String(error)
  if (/uuid|invalid|reason/i.test(message)) return 400
  if (/not found/i.test(message)) return 404
  if (/not cancellable|status/i.test(message)) return 409
  return 500
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; taskId: string }> },
) {
  const { workspaceId, taskId } = await params
  if (!isUuid(taskId)) return Response.json({ error: 'Invalid task id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = cancelRequestSchema.safeParse(await request.json().catch(() => ({})))
  if (!parsed.success) return Response.json({ error: 'Invalid cancellation request' }, { status: 400 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, {
    requireOnboarded: true,
  })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  // External Mission Control users are blocked. Regular creators and staff can.
  {
    const capabilityDenial = await assertCanGenerate(await createServiceClient(), user.id)
    if (capabilityDenial) return capabilityDenial
  }

  try {
    const result = await cancelAgentTask({
      taskId,
      requestedBy: user.id,
      reason: parsed.data.reason,
    })
    const terminal = result.status === 'cancelled' || result.status === 'failed'
    return Response.json({
      taskId: result.taskId,
      status: result.status,
      cancellationRequested: result.cancellationRequested,
      workflowCancelDelivered: result.workflowCancelDelivered,
    }, { status: terminal ? 200 : 202 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Cancellation failed'
    return Response.json({ error: message }, { status: errorStatus(error) })
  }
}
