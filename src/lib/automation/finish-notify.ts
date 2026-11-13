import type { SupabaseClient } from '@supabase/supabase-js'
import type { AgentTurnOutcome } from '@/lib/automation/agent-runner'
import { notifyAutomationOutcome } from '@/lib/automation/notify'

/**
 * The runner returns as soon as the turn is queued, and that is not a finished run.
 * This writes the owner's bell once the task actually reaches completed or failed.
 * The caller must invoke it only when that status change won, so a retry does not write a second row.
 */

export async function draftIdForAgentTask(
  client: SupabaseClient,
  taskId: string,
): Promise<string | null> {
  const { data: runs, error } = await client
    .from('runs')
    .select('id')
    .eq('metadata->>agent_task_id', taskId)
    .order('created_at', { ascending: false })
    .limit(5)
  if (error || !runs?.length) return null
  const ids = runs
    .map((row) => (row as { id?: unknown }).id)
    .filter((id): id is string => typeof id === 'string')
  if (ids.length === 0) return null
  const { data: outputs } = await client
    .from('content_outputs')
    .select('id')
    .in('run_id', ids)
    .eq('is_current', true)
    .order('created_at', { ascending: false })
    .limit(1)
  const id = (outputs?.[0] as { id?: unknown } | undefined)?.id
  return typeof id === 'string' ? id : null
}

function finishOutcome(input: {
  status: 'completed' | 'failed'
  draftId: string | null
  errorMessage: string | null
  stopReason: string | null
  taskId: string
  conversationId: string
}): AgentTurnOutcome {
  if (input.status === 'failed') {
    return {
      ok: false,
      reason: 'infra_error',
      message: input.errorMessage?.trim() || 'The run failed.',
    }
  }
  return {
    ok: true,
    status: 'completed',
    draftProduced: Boolean(input.draftId),
    ...(input.stopReason ? { failureReason: input.stopReason } : {}),
    taskId: input.taskId,
    conversationId: input.conversationId,
  }
}

export async function notifyFinishedAutomationTurn(
  client: SupabaseClient,
  taskId: string,
): Promise<void> {
  try {
    const { data: task, error } = await client
      .from('agent_tasks')
      .select('input, conversation_id, last_error_message, output, status')
      .eq('id', taskId)
      .single()
    if (error || !task) return
    const row = task as {
      input?: unknown
      conversation_id?: string | null
      last_error_message?: string | null
      output?: unknown
      status?: string
    }
    const stored = row.input && typeof row.input === 'object' && !Array.isArray(row.input)
      ? row.input as Record<string, unknown>
      : null
    const automationId = typeof stored?.automationId === 'string' ? stored.automationId : ''
    if (!automationId) return
    if (row.status !== 'completed' && row.status !== 'failed') return

    const { data: automation } = await client
      .from('automations')
      .select('name, publisher_id')
      .eq('id', automationId)
      .maybeSingle()
    const ownerUserId = (automation as { publisher_id?: unknown } | null)?.publisher_id
    if (typeof ownerUserId !== 'string') return
    const automationName = (automation as { name?: unknown } | null)?.name
    const output = row.output && typeof row.output === 'object' && !Array.isArray(row.output)
      ? row.output as Record<string, unknown>
      : null
    const stopReason = typeof output?.stopReason === 'string' ? output.stopReason : null
    const draftId = row.status === 'completed' ? await draftIdForAgentTask(client, taskId) : null
    await notifyAutomationOutcome(client, {
      automationId,
      ownerUserId,
      automationName: typeof automationName === 'string' ? automationName : 'Automation',
      outcome: finishOutcome({
        status: row.status,
        draftId,
        errorMessage: typeof row.last_error_message === 'string' ? row.last_error_message : null,
        stopReason,
        taskId,
        conversationId: typeof row.conversation_id === 'string' ? row.conversation_id : taskId,
      }),
    })
  } catch (error) {
    console.error('[notifyFinishedAutomationTurn] failed', error)
  }
}
