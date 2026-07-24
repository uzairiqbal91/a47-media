/**
 * Headless agent-turn runner — the durable-ready run-step interface (dashboard-consolidation Phase 2,
 * U9 / KTD1–KTD3, KTD7).
 *
 * `runWorkspaceAgentTurn` drives the SAME `runAgentLoop` the interactive chat uses, but headless: it
 * replicates the chat route's PRE-FLIGHT (onboarding-gated actor resolve, the per-workspace
 * concurrency guard, the agent_conversations + agent_tasks insert) — NOT the loop — then feeds the
 * loop a no-op SSE sink. It is the ONLY new execution surface, and the one thing a later durable
 * runtime (Trigger.dev) swaps in behind an unchanged signature (KTD2).
 *
 * Load-bearing invariants:
 *  - Runs AS THE OWNER (`automations.publisher_id`): `agent_conversations.started_by` and
 *    `agent_tasks.triggered_by` are the owner, so `runs.publisher_id` / `deduct_credits.p_user_id` /
 *    `compliance_pieces.created_by` all inherit a real person (KTD7). Never the cron's service identity.
 *  - `trigger_type: 'automation'` marks the produced draft for feed triage (R21/U14).
 *  - `publish_content` stays OFF (gated allowlist, re-checked per tool call) — nothing auto-publishes.
 *  - Bounded: iteration ceiling is the loop's own MAX_ITERATIONS (15); a wall-clock cap well under the
 *    300s function budget is enforced via an AbortSignal; a dynamic paid-tool budget refuses to start a
 *    render that cannot finish in time (see `paidToolExceedsDeadline`).
 *  - HONEST terminal state (KTD3): `runAgentLoop` self-writes `completed` even on iteration-exhaustion
 *    (with `output.completed=false`) and leaves a `paused` row when the agent asks a question. A cron
 *    run has no human to resume, so after the loop returns we re-read `agent_tasks` and rewrite a
 *    non-success terminal status for both cases instead of trusting the loop's optimistic status.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/lib/supabase/server'
import { runAgentLoop, type SSEWriter } from '@/lib/agent/agent-loop'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

/** Per-workspace concurrent-task ceiling — mirrors the chat route's guard. */
export const MAX_CONCURRENT_TASKS = 3

/**
 * Tools HARD-STRIPPED from an unattended run regardless of the workspace's `enabledTools`, because no
 * human is present to catch a bad action. `publish_content` is the load-bearing one: even for a
 * non-regulated workspace that legitimately enabled publishing for interactive chat, a scheduled
 * automation must never post to the client's real social account autonomously (plan AE4 — "nothing is
 * posted to any social account"). `reframe_as_opinion` (U6) is the other: reframing an unverifiable
 * piece as opinion needs the operator's explicit consent, and an unattended run has no human to give
 * it — so it must fail with a reason rather than silently convert unverifiable fact into opinion (plan
 * R11/R17). The headless prompt also steers the agent away from both, but that is a hint; this is the
 * boundary — enforced both by omitting the tool from the model's context AND by refusing it at
 * execution (a model can call a name it was never offered).
 */
export const HEADLESS_FORBIDDEN_TOOLS: readonly string[] = ['publish_content', 'reframe_as_opinion']

/** Caps for one headless turn. Wall-clock is sized well under the 300s function budget so the cron's
 *  sequential loop over multiple due automations makes progress. */
export interface AgentTurnCaps {
  /** Hard wall-clock ceiling for the whole turn, in ms. */
  maxWallClockMs: number
}

export const DEFAULT_AGENT_TURN_CAPS: AgentTurnCaps = {
  // 210s: comfortably under the 300s function ceiling, leaving headroom for the pre/post-flight DB
  // work and for the cron to move on to the next due automation.
  maxWallClockMs: 210_000,
}

export type AgentTurnOutcome =
  | {
      ok: true
      /** Honest terminal state of the turn. */
      status: 'completed' | 'incomplete' | 'paused' | 'cancelled'
      /** True only when the turn completed and produced a draft. */
      draftProduced: boolean
      /**
       * Operator-readable reason a non-success turn ended the way it did, read from `agent_tasks.error`
       * (e.g. the U6 no-survivors failure, or the iteration/paused reconcile reasons). Carried so the
       * owner notification (notify.ts) and the Mission Control exception lane surface WHY, not just that
       * a run failed. Absent on a produced-draft success.
       */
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
      message: string
    }

export interface RunWorkspaceAgentTurnParams {
  workspaceId: string
  /** The owning human — `automations.publisher_id`. Everything downstream attributes to this actor. */
  ownerUserId: string
  /** The saved natural-language instruction. */
  instruction: string
  caps?: Partial<AgentTurnCaps>
  /** Injected for tests; defaults to a fresh service client. */
  serviceClient?: SupabaseClient
}

/** A no-op SSE sink — the headless run has no client to stream to. Collects nothing (KTD1). */
const NOOP_WRITER: SSEWriter = { write() {} }

/**
 * Steering wrapper for the headless instruction: a cron run has no human to answer a clarifying
 * question, so the agent is told to make one best attempt and finish, and to prefer async render
 * formats so long paid work runs out-of-request where possible (KTD7).
 */
function buildHeadlessMessage(instruction: string): string {
  return (
    `${instruction}\n\n` +
    `[Automated run — no human is watching. Produce exactly ONE on-brand draft for later review, ` +
    `then call complete_task. Do NOT ask clarifying questions; make your best attempt with the ` +
    `workspace's own brand identity. If you cannot verify any sources for the topic, do NOT reframe ` +
    `the piece as opinion and do NOT ask — there is no one to consent; stop, and this run is recorded ` +
    `as failed. Prefer async submit-then-render video formats over synchronous renders. Never publish.]`
  )
}

export async function runWorkspaceAgentTurn(
  params: RunWorkspaceAgentTurnParams,
): Promise<AgentTurnOutcome> {
  const { workspaceId, ownerUserId } = params
  const instruction = (params.instruction ?? '').trim()
  const caps: AgentTurnCaps = { ...DEFAULT_AGENT_TURN_CAPS, ...params.caps }

  if (!instruction) {
    return { ok: false, reason: 'no_instruction', message: 'Automation has no instruction.' }
  }

  const serviceClient = params.serviceClient ?? (await createServiceClient())

  // Pre-flight 1 — resolve the actor AS THE OWNER, with the onboarding gate folded in. An
  // un-onboarded workspace has no approved brand voice, so its automation must not run.
  const actor = await resolveWorkspaceActor(workspaceId, ownerUserId, serviceClient, {
    requireOnboarded: true,
  })
  if (!actor.ok) {
    const message =
      actor.reason === 'not_onboarded'
        ? 'Workspace is not onboarded — automation skipped.'
        : actor.reason === 'infra_error'
          ? actor.error
          : `Automation actor not resolved: ${actor.reason}.`
    return { ok: false, reason: actor.reason, message }
  }

  // Pre-flight 2 — the per-workspace concurrency guard (mirrors the chat route). Prevents a backlog of
  // due automations (or an overlapping manual "Run now") from stacking runs on one workspace.
  const { count: activeTasks } = await serviceClient
    .from('agent_tasks')
    .select('*', { count: 'exact', head: true })
    .eq('workspace_id', workspaceId)
    .in('status', ['pending', 'processing', 'executing'])

  if ((activeTasks ?? 0) >= MAX_CONCURRENT_TASKS) {
    return {
      ok: false,
      reason: 'concurrency_limit',
      message: `Workspace already has ${activeTasks} active task(s) — automation skipped this tick.`,
    }
  }

  // Pre-flight 3 — insert the conversation + task, attributed to the OWNER.
  const { data: conv, error: convError } = await serviceClient
    .from('agent_conversations')
    .insert({ workspace_id: workspaceId, started_by: ownerUserId })
    .select('id')
    .single()

  if (convError || !conv) {
    return { ok: false, reason: 'infra_error', message: 'Failed to create conversation.' }
  }
  const conversationId = conv.id as string

  const { data: task, error: taskError } = await serviceClient
    .from('agent_tasks')
    .insert({
      workspace_id: workspaceId,
      triggered_by: ownerUserId,
      trigger_type: 'automation',
      conversation_id: conversationId,
      status: 'processing',
      task_type: 'chat_response',
      input: { message: instruction },
    })
    .select('id')
    .single()

  if (taskError || !task) {
    // Compensating delete: the conversation was inserted a step earlier and is NOT transactional with
    // the task, so without this a task-insert failure strands a phantom empty "New conversation" in the
    // workspace's conversation list. Best-effort — a failed cleanup is a rare, harmless orphan.
    await serviceClient.from('agent_conversations').delete().eq('id', conversationId)
    return { ok: false, reason: 'infra_error', message: 'Failed to create task.' }
  }
  const taskId = task.id as string

  // Wall-clock cap — the loop honours `signal.aborted` at each iteration boundary (sets 'cancelled').
  const abortController = new AbortController()
  const timer = setTimeout(() => abortController.abort(), caps.maxWallClockMs)

  try {
    await runAgentLoop({
      workspaceId,
      userId: ownerUserId,
      conversationId,
      taskId,
      userMessage: buildHeadlessMessage(instruction),
      serviceClient,
      writer: NOOP_WRITER,
      signal: abortController.signal,
      caps: { deadlineAt: Date.now() + caps.maxWallClockMs },
      forbiddenTools: HEADLESS_FORBIDDEN_TOOLS,
    })
  } catch {
    // The loop persists its own 'failed' status on a thrown error; the reconcile below normalizes it.
  } finally {
    clearTimeout(timer)
  }

  // KTD3 — re-read the task and write an HONEST terminal status. The loop optimistically writes
  // 'completed' even when it merely exhausted its iterations, and leaves a stranded 'paused' row when
  // the agent asked a question no human will answer. Neither is a real success for an unattended run.
  const { data: finalTask } = await serviceClient
    .from('agent_tasks')
    .select('status, output, error')
    .eq('id', taskId)
    .single()

  const rawStatus = (finalTask?.status as string | undefined) ?? 'failed'
  const completed = Boolean((finalTask?.output as { completed?: boolean } | null)?.completed)
  // Whatever error the loop itself recorded on the task — written only when the loop CAUGHT a thrown
  // exception. NOTE: a U6 no-survivors research result is a tool-result failure, NOT a throw, so the
  // loop does not record its specific reason here today; that reason reaching `agent_tasks.error` is
  // a documented follow-up (agent-loop semantics). Carried through when present so notify + the
  // exception lane show the real reason instead of a generic one.
  const recordedFailureReason = (finalTask?.error as string | null | undefined) ?? undefined

  // Iteration-exhausted: loop self-marked 'completed' but output.completed=false → not a real success.
  if (rawStatus === 'completed' && !completed) {
    const reason = 'Automation run ended without a draft (iteration limit reached).'
    await serviceClient
      .from('agent_tasks')
      .update({ status: 'failed', error: reason })
      .eq('id', taskId)
    return { ok: true, status: 'incomplete', draftProduced: false, failureReason: reason, taskId, conversationId }
  }

  // Paused-for-input: no human to resume a headless run → rewrite to an honest non-success status so
  // the row is not left stranded as 'paused'.
  if (rawStatus === 'paused') {
    const reason = 'Automation run paused for input, but no human is present to answer.'
    await serviceClient
      .from('agent_tasks')
      .update({ status: 'failed', error: reason })
      .eq('id', taskId)
    return { ok: true, status: 'paused', draftProduced: false, failureReason: reason, taskId, conversationId }
  }

  // Wall-clock abort: the loop wrote 'cancelled' — an honest non-success we leave as-is.
  if (rawStatus === 'cancelled') {
    return { ok: true, status: 'cancelled', draftProduced: false, failureReason: recordedFailureReason, taskId, conversationId }
  }

  if (rawStatus === 'completed' && completed) {
    return { ok: true, status: 'completed', draftProduced: true, taskId, conversationId }
  }

  // Defensive: the loop should always have written a terminal status, but if a DOUBLE DB-write
  // failure (the finalize UPDATE threw AND the catch-block 'failed' UPDATE threw) left the row in a
  // NON-terminal active state, it would strand — permanently consuming a workspace concurrency slot
  // (the guard counts pending/processing/executing) and never surfacing on the failed-task exception
  // lane (which filters status='failed'), i.e. silent on the exact unattended path with no human
  // watching. Rewrite it to a terminal 'failed' so the slot frees and the operator sees it. (KTD3 is
  // precisely "do not trust the loop's status"; this closes the residual it didn't cover.)
  if (rawStatus === 'pending' || rawStatus === 'processing' || rawStatus === 'executing') {
    const reason = recordedFailureReason ?? 'Automation run ended in a non-terminal state.'
    await serviceClient
      .from('agent_tasks')
      .update({ status: 'failed', error: reason })
      .eq('id', taskId)
    return { ok: true, status: 'incomplete', draftProduced: false, failureReason: reason, taskId, conversationId }
  }

  // Any other terminal state (e.g. 'failed' — including the U6 no-survivors failure, when the loop
  // caught a thrown error) — non-success, no draft. Carry the task's own error as the reason.
  return { ok: true, status: 'incomplete', draftProduced: false, failureReason: recordedFailureReason, taskId, conversationId }
}
