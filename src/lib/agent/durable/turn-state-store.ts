import type { SupabaseClient } from '@supabase/supabase-js'
import { marksEvergreenBeat } from '@/lib/automation/evergreen-beat'
import { z } from 'zod'

import {
  createTurnRecencyState,
  createTurnResearchState,
  createTurnUrlState,
  type AgentToolContext,
  type TurnRecencyState,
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
    // ENG-83 — declared HERE in the change that first writes it, for the reason on `articleId`
    // below: an undeclared key fails the save and a rejected load wipes the turn. Optional so a row
    // persisted before the field existed still loads. Counts `watch_video` charges this turn.
    watchVideoCalls: z.number().int().min(0).max(1_000).optional(),
    // ENG-1936 — declared HERE in the change that first writes it (same reason as above): counts
    // `find_video_stills` charges this turn.
    videoStillsCalls: z.number().int().min(0).max(1_000).optional(),
    // ENG-792 — declared HERE in the change that first writes it (same reason as above). X threads
    // read this turn, keyed on the head tweet id; bounded like the thread itself is.
    xThreads: z.record(
      z.string().regex(/^\d{1,25}$/),
      z.strictObject({
        tweets: z.array(z.strictObject({
          id: z.string().max(25),
          text: z.string().max(10_000),
          createdAt: z.string().max(100).nullable(),
          outboundLinks: z.array(z.string().max(4_000)).max(100),
        })).max(30),
        truncated: z.boolean(),
        dropped: z.number().int().min(0).max(10_000),
        lookup: z.enum(['ok', 'throttled', 'failed', 'not_attempted']),
      }),
    ).optional(),
  }),
  research: z.strictObject({
    outcome: z.enum(['factual', 'unverified']).nullable(),
    // ENG-334 — declared HERE in the same change that writes it. This schema is the strict validator
    // on BOTH ends of `agent_tasks.input.turnState`: the save `.parse()` throws on an undeclared key
    // (which fails the research step in production), and the load `.safeParse()` falls back to a
    // FRESH state on a reject — silently wiping the turn's recorded research outcome. Optional and
    // nullable so a row persisted before this field existed still loads with its outcome intact.
    articleId: z.string().trim().min(1).max(500).nullable().optional(),
    // ENG-893 — declared HERE in the change that first writes it (see `articleId` above for why an
    // undeclared key is an outage). Set by `reframe_as_opinion` on confirm; optional so an older row
    // still loads.
    opinionReframed: z.boolean().optional(),
    // ENG-893 — the latest research call's own result (not sticky); written by both producers.
    latest: z.strictObject({
      articleId: z.string().trim().min(1).max(500).nullable(),
      verified: z.boolean(),
    }).nullable().optional(),
  }),
  // ENG-335 — declared HERE, in the same commit that first writes it, for the reason spelled out on
  // `articleId` above: this schema validates BOTH ends of `agent_tasks.input.turnState`, so an
  // undeclared key fails the save and a rejected load silently wipes the turn. Optional at the top
  // level so a row persisted before the field existed still loads with its urls and research intact.
  recency: z.strictObject({
    timeWordsPresent: z.boolean(),
    // Bounded at a decade: `requestedDays` is derived from the operator's own phrase ("since 1990"),
    // so it is attacker-influenced arithmetic, not a fixed enum.
    requestedDays: z.number().int().min(1).max(3_650).nullable(),
    matchedPhrase: z.string().trim().max(200).nullable().optional(),
    timezone: z.string().trim().min(1).max(100),
    // `null` is UNBOUNDED (the ladder's last rung); absent is "no research has run yet". Both are
    // real states and the schema must admit each — see `TurnRecencyState`.
    effectiveDays: z.number().int().min(1).max(3_650).nullable().optional(),
    // ENG-848 — declared HERE in the change that first writes them (see `articleId` above for why
    // an undeclared key is an outage). Optional so a row persisted before them still loads.
    olderCoverageAsked: z.boolean().optional(),
    // ENG-1359 — optional for the same reason; re-derived below when absent.
    evergreenBeat: z.boolean().optional(),
    thinSearchSeen: z.boolean().optional(),
  }).optional(),
})

type TaskInput = Record<string, unknown> & {
  message?: unknown
  /**
   * The workspace's IANA timezone, stamped onto the task's input at turn creation (KTD1).
   *
   * It lives beside `message` rather than being read here so `initialState` stays synchronous and
   * client-free, and so a schema-fallback re-derivation resolves the SAME zone the turn started in
   * — re-reading `publishers.timezone` at fallback time would silently re-date a turn if the
   * workspace changed zone mid-run.
   */
  timezone?: unknown
  turnState?: unknown
}

export type PersistedAgentTurnState = Readonly<{
  urls: TurnUrlState
  research: TurnResearchState
  recency: TurnRecencyState
}>

function messageMarksEvergreenBeat(input: TaskInput): boolean {
  return marksEvergreenBeat(typeof input.message === 'string' ? input.message : '')
}

function initialState(input: TaskInput): PersistedAgentTurnState {
  const message = typeof input.message === 'string' ? input.message : ''
  return {
    urls: createTurnUrlState(message),
    research: createTurnResearchState(),
    recency: createTurnRecencyState(
      message,
      typeof input.timezone === 'string' ? input.timezone : null,
    ),
  }
}

function parseState(input: TaskInput): PersistedAgentTurnState {
  const parsed = persistedTurnStateSchema.safeParse(input.turnState)
  if (!parsed.success) return initialState(input)
  // A row persisted before ENG-335 carries no `recency` at all. Re-derive it from the SAME stamped
  // input the turn started with rather than leaving it absent: a missing window would silently
  // return the tool to its pre-ticket unbounded behaviour, which is the bug, not a safe default.
  if (!parsed.data.recency) return { ...parsed.data, recency: initialState(input).recency }
  // ENG-848 — a row persisted before `olderCoverageAsked` existed: derive it from the SAME stamped
  // message, never default it to false, which would strip a widen the operator explicitly asked for.
  if (parsed.data.recency.olderCoverageAsked === undefined) {
    return {
      ...parsed.data,
      recency: {
        ...parsed.data.recency,
        olderCoverageAsked: initialState(input).recency.olderCoverageAsked,
        ...(parsed.data.recency.evergreenBeat === undefined ? { evergreenBeat: messageMarksEvergreenBeat(input) } : {}),
      },
    } as PersistedAgentTurnState
  }
  // ENG-1359 — a turn saved before `evergreenBeat` existed: read the one flag from the stamped message.
  if (parsed.data.recency.evergreenBeat === undefined) {
    return {
      ...parsed.data,
      recency: { ...parsed.data.recency, evergreenBeat: messageMarksEvergreenBeat(input) },
    } as PersistedAgentTurnState
  }
  return parsed.data as PersistedAgentTurnState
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
    recency: state.recency,
  }
}
