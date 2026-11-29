/**
 * Durable unattended agent dispatch.
 *
 * Automations create the same server-owned WorkflowAgent turn as interactive chat, attributed to
 * the automation owner, then dispatch it and return. The workflow survives the cron/request that
 * started it; workspace compute-slot enforcement happens inside the durable runtime.
 */

import { backgroundWorkGate, recordStaffConfirmedTurn } from '@/lib/usage/workspace-billing'
import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { createServiceClient } from '@/lib/supabase/server'
import { TaskNotDispatchableError, dispatchAgentTask } from '@/lib/agent/durable/dispatcher'
import { createTaskStore } from '@/lib/agent/durable/task-store'
import { HEADLESS_FORBIDDEN_TOOLS } from '@/lib/agent/tool-registry'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { clientVisibleUserContent } from '@/lib/automation/client-visible-instruction'
import { withEvergreenBeatNote } from '@/lib/automation/evergreen-beat'
import { loadRecentRunConcepts, withVarietyNote } from '@/lib/automation/variety'
import type { AutomationStartedBy } from '@/lib/automation/started-by'

export { HEADLESS_FORBIDDEN_TOOLS }

export interface AgentTurnCaps {
  maxWallClockMs: number
}

/** Compatibility budget used by the cron claimant; dispatch itself normally completes in seconds. */
export const DEFAULT_AGENT_TURN_CAPS: AgentTurnCaps = {
  maxWallClockMs: 30_000,
}

export type AgentTurnOutcome =
  | {
      ok: true
      status: 'queued' | 'completed' | 'incomplete' | 'paused' | 'cancelled'
      draftProduced: boolean
      failureReason?: string
      taskId: string
      conversationId: string
    }
  | {
      ok: false
      reason:
        | 'no_instruction'
        | 'not_onboarded'
        | 'not_authorized'
        | 'workspace_not_found'
        | 'infra_error'
        | 'concurrency_limit'
        /** ENG-1144 — the client account is out of usage; the next scheduled run asks again. */
        | 'out_of_usage'
        /**
         * ENG-1292 — the turn's task waits for a person (`needs_reconciliation`) or is already over:
         * retrying can never start it, so the caller sets the work aside instead of looping.
         */
        | 'task_needs_attention'
      message: string
      /**
       * Set when a task row exists. `task_needs_attention` always has one.
       * `infra_error` has one only after the turn was created, so the finish bell can own that outcome.
       */
      taskId?: string
    }

export interface RunWorkspaceAgentTurnParams {
  workspaceId: string
  ownerUserId: string
  instruction: string
  caps?: Partial<AgentTurnCaps>
  serviceClient?: SupabaseClient
  clientRequestId?: string
  dispatchTask?: typeof dispatchAgentTask
  /**
   * ENG-1144 — the staff member who chose "run anyway on A47" while the client was out of usage.
   * Only a route that verified they are staff may set it.
   */
  runOnA47ConfirmedBy?: string
  /** ENG-1359 — the automation's "Evergreen beat" switch (`evergreen-beat.ts`). */
  evergreenBeat?: boolean
  /** ENG-2396 — the automation's "variety" switch: generate a fresh idea each run. */
  variety?: boolean
  /** Stored on the task at the start of the run so the finish bell and the result tool can find it. */
  automationId?: string
  /** ENG-2451: the schedule, Run now or MCP, and who. Stored on the task with `automationId`. */
  startedBy?: AutomationStartedBy
}

/**
 * The standing order every unattended turn carries, on top of the operator's own instruction.
 *
 * The research-first clause is not a style note. It is the fix for a nine-hour production outage
 * (Shahroz Personal Branding, 2026-08-30, 02:46–10:52 MYT, nine consecutive hourly runs, zero
 * drafts). `generate` refuses when no article has been researched in the message and says exactly
 * how to recover — `articleNotFoundGuidance` in `src/lib/agent/article-id-rescue.ts`. Headless, the
 * agent ignored that: it reissued the identical call, got the identical refusal, and then told the
 * client "I'm experiencing a technical failure with the content generation system." Nothing had
 * failed. It repeated that, on the hour, nine times.
 *
 * The same client asking for the same post in CHAT succeeds every time, because a human answers
 * "which topic?" and the agent then researches. Nothing here can ask — `Do not ask clarifying
 * questions` sees to that — so the standing order has to supply what the human would have.
 *
 * ─── Why the recovery is stated here and not only at the refusal ───
 *
 * It already IS stated at the refusal, and that was not enough: `articleNotFoundGuidance` was
 * itself written to stop an earlier instance of this exact loop, and its own comment records the
 * agent "retried the identical wrong id twice and then invented 'a backend issue' for the
 * operator." A rule that only arrives after the mistake has to beat a model that is already
 * committed to a plan. Arriving with the instruction, it shapes the plan instead.
 *
 * Do NOT convert this into an automatic server-side research call when generation finds no
 * article. ENG-176 settled that: a silent search fallback makes the run look successful while
 * citing a query nobody asked for.
 */
export const HEADLESS_DIRECTIVE = [
  '[Automated run — no human is watching.',
  'Produce exactly one on-brand draft for later review, then call complete_task.',
  'Do not ask clarifying questions.',
  'Never publish. Leave the draft awaiting approval. Do not approve it.',
  'If sources cannot be verified, stop rather than reframing the request as opinion.',
  'Every piece is generated FROM a researched article, so call research_topic BEFORE generate.',
  'If this instruction names no story, that is still a research task and never a reason to skip'
  + ' straight to generate: choose one specific topic this brand is credible on and research that.',
  'A refusal telling you to research first is an instruction to follow, not a fault to report.',
  // ENG-568 — an unattended run can now watch a video and cite it, so it needs the same rule the
  // chat has: a video is a SOURCE only when the instruction itself supplied it. Without this line
  // "cover what is trending" could reach a video the run found on its own, spend 3 credits watching
  // it, and cite one account's clip as the evidence for a piece nobody reviewed before it published.
  'A video is a source only if THIS instruction pasted its link; never go looking for one to cite,'
  + ' and remember a video-only piece stays unverified and cannot publish.',
  'Never reissue an identical failing call, and never tell the operator a backend, system or'
  + ' technical fault has occurred unless a tool actually reported one.]',
].join(' ')

function buildHeadlessMessage(instruction: string): string {
  return `${instruction}\n\n${HEADLESS_DIRECTIVE}`
}

/**
 * Best-effort. A missing id costs the finish bell, not the turn.
 * A failed or empty read must not write `{ automationId }` on its own: that replaces
 * the instruction and timezone already stored on the task.
 */
async function stampAutomationId(
  client: SupabaseClient,
  taskId: string,
  automationId: string,
  startedBy?: AutomationStartedBy,
): Promise<void> {
  try {
    const { data: task, error: readError } = await client
      .from('agent_tasks')
      .select('input')
      .eq('id', taskId)
      .maybeSingle()
    if (readError || !task) return
    const raw = task.input
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return
    const input = raw as Record<string, unknown>
    if (input.automationId === automationId && (!startedBy || input.startedBy)) return
    const { error } = await client
      .from('agent_tasks')
      .update({ input: { ...input, automationId, ...(startedBy ? { startedBy } : {}) } })
      .eq('id', taskId)
    if (error) {
      console.warn('[automation] automation id not stamped on the task', { taskId, startedBy, error: error.message })
    }
  } catch (error) {
    console.warn('[automation] automation id not stamped on the task', {
      taskId,
      startedBy,
      error: error instanceof Error ? error.message : 'unknown_error',
    })
  }
}

/**
 * ENG-492 — the agent still receives `fullInstruction` on `agent_tasks.input.message`.
 * The user bubble is rewritten to the brief only, plus `metadata.fromAutomation` for chrome.
 * Failure here must not block dispatch: the messages API strips at render for history.
 */
async function persistClientVisibleUserMessage(
  client: SupabaseClient,
  messageId: string,
  fullInstruction: string,
  automationId?: string,
): Promise<void> {
  const visible = clientVisibleUserContent(fullInstruction)
  if (!visible.fromAutomation) return
  try {
    const { data: row } = await client
      .from('agent_messages')
      .select('metadata')
      .eq('id', messageId)
      .maybeSingle()
    const existing = row?.metadata
    const metadata = {
      ...(existing && typeof existing === 'object' && !Array.isArray(existing)
        ? existing as Record<string, unknown>
        : {}),
      fromAutomation: true,
      ...(automationId ? { automationId } : {}),
    }
    const { error } = await client
      .from('agent_messages')
      .update({ content: visible.content, metadata })
      .eq('id', messageId)
    if (error) {
      console.warn('[automation] client-visible instruction persist failed; render-time strip remains', {
        messageId,
        error: error.message,
      })
    }
  } catch (error) {
    console.warn('[automation] client-visible instruction persist failed; render-time strip remains', {
      messageId,
      error: error instanceof Error ? error.message : 'unknown_error',
    })
  }
}

export async function runWorkspaceAgentTurn(
  params: RunWorkspaceAgentTurnParams,
): Promise<AgentTurnOutcome> {
  const instruction = (params.instruction ?? '').trim()
  if (!instruction) {
    return { ok: false, reason: 'no_instruction', message: 'Automation has no instruction.' }
  }

  const serviceClient = params.serviceClient ?? await createServiceClient()
  const actor = await resolveWorkspaceActor(
    params.workspaceId,
    params.ownerUserId,
    serviceClient,
    { requireOnboarded: true },
  )
  if (!actor.ok) {
    return {
      ok: false,
      reason: actor.reason,
      message: actor.reason === 'not_onboarded'
        ? 'Workspace is not live yet — its Master Lens has not reached Definitive. Automation skipped.'
        : actor.reason === 'infra_error'
          ? actor.error
          : `Automation actor not resolved: ${actor.reason}.`,
    }
  }

  // ENG-1144 — a scheduled run is paid by the workspace's client account. When it is out of usage the
  // run is skipped with the reason; the next scheduled run asks again, so it resumes by itself.
  // A staff member who chose "run anyway on A47" (checked by the route) skips the check; the turn is
  // recorded as A47-paid before it is dispatched.
  if (!params.runOnA47ConfirmedBy) {
    const gate = await backgroundWorkGate(serviceClient, {
      workspaceId: params.workspaceId,
      actorUserId: params.ownerUserId,
      cents: 1,
      action: 'scheduled runs',
    })
    if (!gate.run) return { ok: false, reason: 'out_of_usage', message: gate.message }
  }

  let createdTaskId: string | undefined
  try {
    let enrichedInstruction = instruction
    if (params.evergreenBeat) enrichedInstruction = withEvergreenBeatNote(enrichedInstruction)
    if (params.variety) {
      const recent = await loadRecentRunConcepts(serviceClient, {
        workspaceId: params.workspaceId,
        automationId: params.automationId,
      })
      enrichedInstruction = withVarietyNote(enrichedInstruction, recent)
    }
    const fullInstruction = buildHeadlessMessage(enrichedInstruction)
    const task = await createTaskStore(serviceClient as never).createAgentTurn({
      workspaceId: params.workspaceId,
      actorUserId: params.ownerUserId,
      clientRequestId: params.clientRequestId ?? randomUUID(),
      instruction: fullInstruction,
      triggerType: 'automation',
      forbiddenTools: HEADLESS_FORBIDDEN_TOOLS,
    })
    createdTaskId = task.id
    await persistClientVisibleUserMessage(serviceClient, task.messageId, fullInstruction, params.automationId)
    if (params.automationId) await stampAutomationId(serviceClient, task.id, params.automationId, params.startedBy)
    if (params.runOnA47ConfirmedBy) {
      await recordStaffConfirmedTurn(serviceClient, {
        workspaceId: params.workspaceId,
        taskId: task.id,
        actorUserId: params.runOnA47ConfirmedBy,
        billingPublisherId: null,
      })
    }
    await (params.dispatchTask ?? dispatchAgentTask)(task.id)
    return {
      ok: true,
      status: 'queued',
      draftProduced: false,
      taskId: task.id,
      conversationId: task.conversationId,
    }
  } catch (error) {
    if (error instanceof TaskNotDispatchableError) {
      return { ok: false, reason: 'task_needs_attention', message: `Its agent task (${error.taskId}) needs a person: ${error.status}.`, taskId: error.taskId }
    }
    return {
      ok: false,
      reason: 'infra_error',
      message: error instanceof Error ? error.message : 'Failed to dispatch automation.',
      ...(createdTaskId ? { taskId: createdTaskId } : {}),
    }
  }
}
