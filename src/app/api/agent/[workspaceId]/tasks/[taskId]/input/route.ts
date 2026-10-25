import { resumeHook } from 'workflow/api'
import { z } from 'zod'

import { clarifyingAnswerSetSchema } from '@/lib/agent/clarifying-questions'
import { createApprovalStore } from '@/lib/agent/durable/approval-store'
import { resumeTaskAfterInput } from '@/lib/agent/durable/waits'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'
import { durableDisplayLinks } from '@/lib/storage/durable-display-links'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * `message` stays REQUIRED for every caller.
 *
 * ENG-478's clarifying answers arrive as `answers` AND as prose in `message` — the prose is what
 * the model reads when the task wakes up, the structured set is what D9 measures. Making `answers`
 * an alternative to `message` would have let a clarifying reply land with nothing for the model to
 * read. The bare textarea that has shipped since July still posts `message` alone and is unchanged.
 */
const taskInputSchema = z
  .object({
    clientRequestId: z.string().uuid(),
    waitSequence: z.number().int().min(1).max(1000),
    message: z.string().trim().min(1).max(10_000),
    answers: clarifyingAnswerSetSchema.optional(),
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

  // ENG-588 — an answer quoting a signed picture link is saved with the stored pointer.
  const parsed = taskInputSchema.safeParse(durableDisplayLinks(await request.json().catch(() => null)))
  if (!parsed.success) return Response.json({ error: 'Invalid task input' }, { status: 400 })

  const service = await createServiceClient()
  const actor = await resolveWorkspaceActor(workspaceId, user.id, service, { requireOnboarded: true })
  if (!actor.ok) return Response.json({ error: 'Workspace not found or access denied' }, { status: 404 })

  // External Mission Control users are blocked. Regular creators and staff can.
  {
    const capabilityDenial = await assertCanGenerate(await createServiceClient(), user.id)
    if (capabilityDenial) return capabilityDenial
  }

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
        content: parsed.data.answers
          ? { message: parsed.data.message, answers: parsed.data.answers }
          : { message: parsed.data.message },
      },
    })
    return Response.json({ success: true, result })
  } catch (resumeError) {
    const message = resumeError instanceof Error ? resumeError.message : 'Task input failed'
    return Response.json({ error: message }, { status: 409 })
  }
}
