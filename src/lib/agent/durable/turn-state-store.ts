import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

import {
  createTurnResearchState,
  createTurnUrlState,
  type AgentToolContext,
  type TurnResearchState,
  type TurnUrlState,
} from '@/lib/agent/agent-tools'

const persistedTurnStateSchema = z.strictObject({
  urls: z.strictObject({
    urls: z.array(z.strictObject({
      url: z.string().trim().min(1).max(4_000),
      state: z.enum(['unresolved', 'read', 'refused', 'reference_routed', 'asked']),
      detail: z.string().trim().max(1_000).optional(),
    })).max(20),
  }),
  research: z.strictObject({
    outcome: z.enum(['factual', 'unverified']).nullable(),
    // ENG-334 — declared HERE in the same change that writes it. This schema is the strict validator
    // on BOTH ends of `agent_tasks.input.turnState`: the save `.parse()` throws on an undeclared key
    // (which fails the research step in production), and the load `.safeParse()` falls back to a
    // FRESH state on a reject — silently wiping the turn's recorded research outcome. Optional and
    // nullable so a row persisted before this field existed still loads with its outcome intact.
    articleId: z.string().trim().min(1).max(500).nullable().optional(),
  }),
})

type TaskInput = Record<string, unknown> & {
  message?: unknown
  turnState?: unknown
}

export type PersistedAgentTurnState = Readonly<{
  urls: TurnUrlState
  research: TurnResearchState
}>

function initialState(input: TaskInput): PersistedAgentTurnState {
  return {
    urls: createTurnUrlState(typeof input.message === 'string' ? input.message : ''),
    research: createTurnResearchState(),
  }
}

function parseState(input: TaskInput): PersistedAgentTurnState {
  const parsed = persistedTurnStateSchema.safeParse(input.turnState)
  return parsed.success ? parsed.data : initialState(input)
}

async function loadTaskInput(
  client: SupabaseClient,
  taskId: string,
  workspaceId: string,
): Promise<TaskInput> {
  const { data, error } = await client
    .from('agent_tasks')
    .select('input')
    .eq('id', taskId)
    .eq('workspace_id', workspaceId)
    .single()
  if (error || !data) throw new Error('Agent turn state could not be loaded.')
  return data.input && typeof data.input === 'object' && !Array.isArray(data.input)
    ? data.input as TaskInput
    : {}
}

export async function loadAgentTurnState(
  client: SupabaseClient,
  taskId: string,
  workspaceId: string,
): Promise<PersistedAgentTurnState> {
  return parseState(await loadTaskInput(client, taskId, workspaceId))
}

export async function saveAgentTurnState(
  client: SupabaseClient,
  taskId: string,
  workspaceId: string,
  state: PersistedAgentTurnState,
): Promise<void> {
  const parsed = persistedTurnStateSchema.parse(state)
  const input = await loadTaskInput(client, taskId, workspaceId)
  const { error } = await client
    .from('agent_tasks')
    .update({
      input: {
        ...input,
        turnState: parsed,
      },
    })
    .eq('id', taskId)
    .eq('workspace_id', workspaceId)
  if (error) throw new Error('Agent turn state could not be saved.')
}

export function agentToolContextFromTurnState(
  taskId: string,
  state: PersistedAgentTurnState,
  toolCallId?: string | null,
): AgentToolContext {
  return {
    agentTaskId: taskId,
    toolCallId: toolCallId ?? null,
    urls: state.urls,
    research: state.research,
  }
}
