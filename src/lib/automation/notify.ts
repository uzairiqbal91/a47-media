import type { SupabaseClient } from '@supabase/supabase-js'
import type { AgentTurnOutcome } from './agent-runner'

/**
 * Write an owner-facing notification for an automation run's outcome so a failing UNATTENDED run isn't
 * silent. The retired `executeAutomation` engine wrote `automation_complete`/`automation_failed` rows
 * (surfaced via the dashboard NotificationBell); the agent-driven runner dropped that, so a scheduled
 * run that failed notified no one and the automation card looked identical to a healthy one. This
 * restores the signal, attributed to the OWNER (`publisher_id`).
 *
 * Only DEFINITIVE outcomes notify:
 *   - produced a draft           → automation_complete
 *   - ran but produced no draft  → automation_failed   (iteration-exhausted / paused / timed out)
 *   - a real infra error         → automation_failed
 * Benign non-runs (concurrency_limit, not_onboarded, no_instruction, already-claimed) do NOT notify —
 * they are expected or transient, not something the owner must act on.
 *
 * Best-effort: never throws (a failed notification must never fail the run).
 *
 * A start that parks the task at needs_reconciliation never reaches completed or failed,
 * so this bell is the one the owner hears. `preview_data.agentTaskId` lets the finish
 * bell stay quiet if that task is marked terminal later.
 */
export async function notifyAutomationOutcome(
  client: SupabaseClient,
  params: {
    automationId: string
    ownerUserId: string
    automationName: string
    outcome: AgentTurnOutcome
  },
): Promise<void> {
  const { automationId, ownerUserId, automationName, outcome } = params
  const name = automationName?.trim() || 'Automation'

  let type: 'automation_complete' | 'automation_failed' | null = null
  let title = ''
  let message = ''

  if (outcome.ok && outcome.status === 'queued') {
    return
  } else if (outcome.ok && outcome.draftProduced) {
    type = 'automation_complete'
    title = 'New automated draft ready'
    message = `"${name}" produced a new draft in the workspace feed for review.`
  } else if (outcome.ok && !outcome.draftProduced) {
    // Ran but produced nothing usable (iteration-exhausted, paused-for-input, timed out, or a task
    // failure such as U6's no-survivors stop). Surface the task's own reason when it carried one, so a
    // "could not verify sources" failure reaches the owner rather than a bare "(incomplete)".
    type = 'automation_failed'
    title = 'Automation produced no draft'
    message = outcome.failureReason
      ? `"${name}" ran but did not produce a draft: ${outcome.failureReason}`
      : `"${name}" ran but did not produce a draft (${outcome.status}). Review its instruction and try again.`
  } else if (!outcome.ok && (outcome.reason === 'infra_error' || outcome.reason === 'task_needs_attention')) {
    type = 'automation_failed'
    title = 'Automation run failed'
    message = `"${name}" could not run: ${outcome.message}`
  }

  if (!type) return // benign non-run — nothing worth notifying

  const taskId = !outcome.ok ? outcome.taskId : undefined
  try {
    const { error } = await client.from('notifications').insert({
      publisher_id: ownerUserId,
      type,
      title,
      message,
      related_automation_id: automationId,
      ...(typeof taskId === 'string' && taskId.length > 0
        ? { preview_data: { agentTaskId: taskId } }
        : {}),
    })
    if (error) {
      console.error('[notifyAutomationOutcome] failed to write notification:', error)
    }
  } catch (err) {
    console.error('[notifyAutomationOutcome] threw writing notification:', err)
  }
}
