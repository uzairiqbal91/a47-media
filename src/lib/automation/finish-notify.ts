import type { SupabaseClient } from '@supabase/supabase-js'
import { NOTHING_NEW_REASON, taskFoundNothingNew } from '@/lib/agent/automation-finish-line'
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
  const read = await readDraftIdForAgentTask(client, taskId)
  return read.ok ? read.draftId : null
}

/**
 * ENG-2094: the same lookup, but a failed read is `ok: false`, never "no draft". A caller that says
 * "no draft was saved" must only do so when the lookup actually answered.
 */
export async function readDraftIdForAgentTask(
  client: SupabaseClient,
  taskId: string,
): Promise<{ ok: true; draftId: string | null } | { ok: false }> {
  const { data: runs, error } = await client
    .from('runs')
    .select('id')
    .eq('metadata->>agent_task_id', taskId)
    .order('created_at', { ascending: false })
    .limit(5)
  if (error) return { ok: false }
  if (!runs?.length) return { ok: true, draftId: null }
  const ids = runs
    .map((row) => (row as { id?: unknown }).id)
    .filter((id): id is string => typeof id === 'string')
  if (ids.length === 0) return { ok: true, draftId: null }
  const { data: outputs, error: outputError } = await client
    .from('content_outputs')
    .select('id')
    .in('run_id', ids)
    .eq('is_current', true)
    .order('created_at', { ascending: false })
    .limit(1)
  if (outputError) return { ok: false }
  const id = (outputs?.[0] as { id?: unknown } | undefined)?.id
  return { ok: true, draftId: typeof id === 'string' ? id : null }
}

async function automationIdOnMessages(
  client: SupabaseClient,
  conversationId: string,
): Promise<string> {
  const { data, error } = await client
    .from('agent_messages')
    .select('metadata')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(8)
  if (error || !data) return ''
  for (const message of data) {
    const metadata = (message as { metadata?: unknown }).metadata
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) continue
    const id = (metadata as Record<string, unknown>).automationId
    if (typeof id === 'string' && id.length > 0) return id
  }
  return ''
}

async function parkedBellAlreadySent(
  client: SupabaseClient,
  automationId: string,
  taskId: string,
): Promise<boolean> {
  const { data, error } = await client
    .from('notifications')
    .select('id')
    .eq('related_automation_id', automationId)
    .contains('preview_data', { agentTaskId: taskId })
    .limit(1)
  if (error) return false
  return Array.isArray(data) && data.length > 0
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
    const stamped = typeof stored?.automationId === 'string' ? stored.automationId : ''
    const conversationId = typeof row.conversation_id === 'string' ? row.conversation_id : ''
    const automationId = stamped || (conversationId ? await automationIdOnMessages(client, conversationId) : '')
    if (!automationId) return
    if (row.status !== 'completed' && row.status !== 'failed') return
    if (await parkedBellAlreadySent(client, automationId, taskId)) return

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
    const stopReason = typeof output?.stopReason === 'string'
      ? output.stopReason
      : taskFoundNothingNew(row) ? NOTHING_NEW_REASON : null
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
