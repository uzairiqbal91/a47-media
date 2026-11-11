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
    // ENG-1928 — declared HERE in the change that first writes it (same reason as above). Effect
    // keys that already took a slot, so a retry of the same effect is not a new slot.
    watchVideoClaims: z.array(z.string().trim().min(1).max(200)).max(8).optional(),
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

/**
 * ENG-1928 — `watchVideoCalls` is the one field two steps of the same turn race on: the model's
 * parallel tool calls each run as their own durable step, and each loads the turn state, works for
 * minutes, then saves it. Every write is therefore conditional on the count still being the one this
 * write read (a PostgREST compare-and-swap); a lost race re-reads and tries again.
 */
const WATCH_VIDEO_CALLS_COLUMN = 'input->turnState->urls->>watchVideoCalls'
const MAX_WRITE_ATTEMPTS = 8

function urlsOf(input: TaskInput): { watchVideoCalls?: unknown; watchVideoClaims?: unknown } | null {
  const turnState = input.turnState
  if (!turnState || typeof turnState !== 'object') return null
  const urls = (turnState as { urls?: unknown }).urls
  if (!urls || typeof urls !== 'object') return null
  return urls as { watchVideoCalls?: unknown; watchVideoClaims?: unknown }
}

function storedWatchVideoCalls(input: TaskInput): unknown {
  return urlsOf(input)?.watchVideoCalls
}

function storedWatchClaims(input: TaskInput): string[] {
  const claims = urlsOf(input)?.watchVideoClaims
  if (!Array.isArray(claims)) return []
  return claims.filter((key): key is string => typeof key === 'string' && key.trim().length > 0)
}

function countOf(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0
}

/** Stored keys win over a stale copy, so a late save cannot forget a slot this effect already holds. */
function unionClaims(stored: readonly string[], parsed: readonly string[] | undefined): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const key of [...stored, ...(parsed ?? [])]) {
    const trimmed = key.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
    if (out.length >= 8) break
  }
  return out
}

function withWatchCeiling(
  parsed: z.infer<typeof persistedTurnStateSchema>,
  input: TaskInput,
): z.infer<typeof persistedTurnStateSchema> {
  const storedCount = storedWatchVideoCalls(input)
  const claims = unionClaims(storedWatchClaims(input), parsed.urls.watchVideoClaims)
  if (storedCount === undefined && parsed.urls.watchVideoCalls === undefined && claims.length === 0) return parsed
  return {
    ...parsed,
    urls: {
      ...parsed.urls,
      watchVideoCalls: Math.max(countOf(storedCount), parsed.urls.watchVideoCalls ?? 0),
      ...(claims.length > 0 ? { watchVideoClaims: claims } : {}),
    },
  }
}

/** Write `turnState` only if the stored count is still `storedCount`. True when the row was updated. */
async function writeIfCountUnchanged(
  client: SupabaseClient,
  taskId: string,
  workspaceId: string,
  input: TaskInput,
  turnState: unknown,
  storedCount: unknown,
): Promise<boolean> {
  const update = client
    .from('agent_tasks')
    .update({ input: { ...input, turnState } })
    .eq('id', taskId)
    .eq('workspace_id', workspaceId)
  const guarded = storedCount === undefined || storedCount === null
    ? update.is(WATCH_VIDEO_CALLS_COLUMN, null)
    : update.eq(WATCH_VIDEO_CALLS_COLUMN, String(storedCount))
  const { data, error } = await guarded.select('id')
  if (error) throw new Error('Agent turn state could not be saved.')
  return Array.isArray(data) && data.length > 0
}

/**
 * Save the turn state. The watch count is never lowered: a step that loaded the state before a
 * parallel watch claimed its slot saves the higher of its count and the stored one.
 */
export async function saveAgentTurnState(
  client: SupabaseClient,
  taskId: string,
  workspaceId: string,
  state: PersistedAgentTurnState,
): Promise<void> {
  const parsed = persistedTurnStateSchema.parse(state)
  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt += 1) {
    const input = await loadTaskInput(client, taskId, workspaceId)
    const stored = storedWatchVideoCalls(input)
    const turnState = persistedTurnStateSchema.parse(withWatchCeiling(parsed, input))
    if (await writeIfCountUnchanged(client, taskId, workspaceId, input, turnState, stored)) return
  }
  // A lost race must not fail research or read_attachment, which share this save. One last write
  // still keeps the higher watch count and every claimed key.
  const input = await loadTaskInput(client, taskId, workspaceId)
  const turnState = persistedTurnStateSchema.parse(withWatchCeiling(parsed, input))
  const { error } = await client
    .from('agent_tasks')
    .update({ input: { ...input, turnState } })
    .eq('id', taskId)
    .eq('workspace_id', workspaceId)
  if (error) throw new Error('Agent turn state could not be saved.')
}

/**
 * ENG-1928 — take one of this turn's `watch_video` slots in the database, atomically, before the
 * charge. Parallel watches each claim against the stored count, so at most `max` succeed whatever
 * order their steps run in. `count` is the stored count after the call.
 */
export async function claimTurnWatchVideoSlot(
  client: SupabaseClient,
  taskId: string,
  workspaceId: string,
  max: number,
  effectKey: string,
): Promise<{ claimed: boolean; count: number }> {
  const key = effectKey.trim().slice(0, 200)
  if (!key) throw new Error('Agent turn state could not be saved.')
  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt += 1) {
    const input = await loadTaskInput(client, taskId, workspaceId)
    const stored = storedWatchVideoCalls(input)
    const claims = storedWatchClaims(input)
    const count = countOf(stored)
    // Same effect again (a crash after the charge): the slot is already this key's.
    if (claims.includes(key)) return { claimed: true, count }
    if (count >= max) return { claimed: false, count }
    const state = parseState(input)
    const turnState = persistedTurnStateSchema.parse({
      ...state,
      urls: { ...state.urls, watchVideoCalls: count + 1, watchVideoClaims: unionClaims(claims, [key]) },
    })
    if (await writeIfCountUnchanged(client, taskId, workspaceId, input, turnState, stored)) {
      return { claimed: true, count: count + 1 }
    }
  }
  throw new Error('Agent turn state could not be saved.')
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
