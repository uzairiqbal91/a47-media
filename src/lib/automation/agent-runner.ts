/**
 * Durable unattended agent dispatch.
 *
 * Automations create the same server-owned WorkflowAgent turn as interactive chat, attributed to
 * the automation owner, then dispatch it and return. The workflow survives the cron/request that
 * started it; workspace compute-slot enforcement happens inside the durable runtime.
 */

import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { createServiceClient } from '@/lib/supabase/server'
import { dispatchAgentTask } from '@/lib/agent/durable/dispatcher'
import { createTaskStore } from '@/lib/agent/durable/task-store'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

export const HEADLESS_FORBIDDEN_TOOLS: readonly string[] = [
  'publish_content',
  'reframe_as_opinion',
  'remember_desk_habit',
]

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
      message: string
    }

export interface RunWorkspaceAgentTurnParams {
  workspaceId: string
  ownerUserId: string
  instruction: string
  caps?: Partial<AgentTurnCaps>
  serviceClient?: SupabaseClient
  clientRequestId?: string
  dispatchTask?: typeof dispatchAgentTask
}

function buildHeadlessMessage(instruction: string): string {
  return (
    `${instruction}\n\n` +
    '[Automated run — no human is watching. Produce exactly one on-brand draft for later review, ' +
    'then call complete_task. Do not ask clarifying questions. Never publish. If sources cannot be ' +
    'verified, stop rather than reframing the request as opinion.]'
  )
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

  try {
    const task = await createTaskStore(serviceClient as never).createAgentTurn({
      workspaceId: params.workspaceId,
      actorUserId: params.ownerUserId,
      clientRequestId: params.clientRequestId ?? randomUUID(),
      instruction: buildHeadlessMessage(instruction),
      triggerType: 'automation',
      forbiddenTools: HEADLESS_FORBIDDEN_TOOLS,
    })
    await (params.dispatchTask ?? dispatchAgentTask)(task.id)
    return {
      ok: true,
      status: 'queued',
      draftProduced: false,
      taskId: task.id,
      conversationId: task.conversationId,
    }
  } catch (error) {
    return {
      ok: false,
      reason: 'infra_error',
      message: error instanceof Error ? error.message : 'Failed to dispatch automation.',
    }
  }
}
