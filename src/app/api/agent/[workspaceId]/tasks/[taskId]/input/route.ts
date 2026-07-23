import { resumeHook } from 'workflow/api'
import { z } from 'zod'

import { createApprovalStore } from '@/lib/agent/durable/approval-store'
import { resumeTaskAfterInput } from '@/lib/agent/durable/waits'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const taskInputSchema = z
  .object({
    clientRequestId: z.string().uuid(),
    waitSequence: z.number().int().min(1).max(1000),
    message: z.string().trim().min(1).max(10_000),
  })
  .strict()

export async function POST(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; taskId: string }> },
) {
  const { workspaceId, taskId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = taskInputSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'Invalid task input' }, { status: 400 })

  const service = await createServiceClient()
  const actor = await resolveWorkspaceActor(workspaceId, user.id, service, { requireOnboarded: true })
  if (!actor.ok) return Response.json({ error: 'Workspace not found or access denied' }, { status: 404 })

  const { data: task, error } = await service
    .from('agent_tasks')
    .select('id, workspace_id, triggered_by, status, wait_sequence')
    .eq('id', taskId)
    .eq('workspace_id', workspaceId)
    .maybeSingle()
  if (error) return Response.json({ error: 'Task lookup failed' }, { status: 500 })
  if (!task) return Response.json({ error: 'Task not found' }, { status: 404 })
  if (task.triggered_by !== user.id) {
    return Response.json({ error: 'Only the human who started this task may continue it' }, { status: 403 })
  }
  if (task.status !== 'waiting' || task.wait_sequence !== parsed.data.waitSequence) {
    return Response.json({ error: 'Task is not waiting for this input' }, { status: 409 })
  }

  try {
    const result = await resumeTaskAfterInput({
      store: createApprovalStore(service),
      resumeHook,
      input: {
        workspaceId,
        taskId,
        actorUserId: user.id,
        clientRequestId: parsed.data.clientRequestId,
        waitSequence: parsed.data.waitSequence,
        content: { message: parsed.data.message },
      },
    })
    return Response.json({ success: true, result })
  } catch (resumeError) {
    const message = resumeError instanceof Error ? resumeError.message : 'Task input failed'
    return Response.json({ error: message }, { status: 409 })
  }
}
