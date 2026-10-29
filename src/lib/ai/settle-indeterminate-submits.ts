import type { SupabaseClient } from '@supabase/supabase-js'
import { AI_VIDEO_MODELS, isValidModelId } from '@/lib/ai/ai-video-models'
import { listSeedanceTasks, type SeedanceTaskSummary } from '@/lib/ai/ai-video-providers'
import { getKeyForAccount } from '@/lib/ai/byteplus-accounts'
import {
  FRESH_FLAGGED_FILTER,
  SUBMIT_ALERTED_AT,
  SUBMIT_INDETERMINATE_KEY,
  SUBMIT_LOOKUP_HORIZON_MS,
  SUBMIT_NO_JOB_MESSAGE,
  submitIndeterminateMarker,
  withoutSubmitIndeterminate,
  type SubmitIndeterminateMarker,
} from '@/lib/ai/submit-indeterminate'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { syncGenerationFeedRow } from '@/lib/agent/media-bridge'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

/**
 * ENG-1335 — the queue cron's settle step for submits that got no answer.
 *
 * A flagged row is `processing` with no task id. Per row:
 *   - BytePlus: read the account's task list. A task from this user, on this model, created in the
 *     submit window and held by no row is ours: adopt it (save the task id, clear the flag) and the
 *     normal poller finishes it. From NO_JOB_AFTER_MS on, an empty window means BytePlus never
 *     made it: fail once and refund once. Anything else waits.
 *   - Gemini: nothing to ask (one synchronous call, no job id). Alert at once; a person decides.
 *   - FAL and Higgsfield: no way to look a request up without its id. Their callback adopts the
 *     row (`adoptProviderCallback`, ENG-1386); a row no callback claims is alerted like any other.
 *   - Still undecided at ALERT_AFTER_MS: one ops alert per provider per hour, no refund.
 * Nothing here resends a job or refunds a row a provider might still deliver.
 */

/** A real BytePlus job shows in its task list as soon as the POST lands; 10 minutes is ample. */
export const NO_JOB_AFTER_MS = 10 * 60_000
export const ALERT_AFTER_MS = 30 * 60_000
/** The task was created before the submit gave up: up to 4 attempts of 60 s plus backoff. */
const WINDOW_BEFORE_MS = 5 * 60_000
const WINDOW_AFTER_MS = 60_000
const BATCH = 50

export interface FlaggedRow {
  id: string
  publisher_id: string
  model: string
  provider: string
  credit_cost: number
  client_workspace_id: string | null
  account_index: number | null
  options: unknown
  processing_started_at: string | null
  created_at: string
}

export interface SettleResult {
  checked: number
  adopted: number
  refunded: number
  alerted: number
}

const COLUMNS = 'id, publisher_id, model, provider, credit_cost, client_workspace_id, account_index, options, processing_started_at, created_at'

/** The filter chain this read uses. A structural type avoids a recursive Supabase builder instantiation. */
interface FlaggedQuery {
  or(filters: string): FlaggedQuery
  is(column: string, value: null): FlaggedQuery
  gte(column: string, value: string): FlaggedQuery
  order(column: string, options: { ascending: boolean }): FlaggedQuery
  limit(count: number): PromiseLike<{ data: unknown; error: { message: string } | null }>
}

async function readFlagged(
  client: SupabaseClient,
  refine: (query: FlaggedQuery) => FlaggedQuery,
): Promise<FlaggedRow[]> {
  const base = client
    .from('ai_video_generations')
    .select(COLUMNS)
    .eq('status', 'processing')
    .is('external_task_id', null) as unknown as FlaggedQuery
  const { data, error } = await refine(base)
    .order('processing_started_at', { ascending: true })
    .limit(BATCH)
  if (error) {
    console.error('[settle-indeterminate] read failed:', error.message)
    return []
  }
  return (data ?? []) as FlaggedRow[]
}

/**
 * Processing rows with no task id whose submit outcome is unknown.
 * Unalerted rows come first. Alerted BytePlus rows still inside the task-list horizon fill only
 * the leftover slots, so they can still be adopted without blocking a new refund.
 */
export async function loadFlaggedRows(client: SupabaseClient, now: number = Date.now()): Promise<FlaggedRow[]> {
  const fresh = await readFlagged(client, query =>
    query.or(FRESH_FLAGGED_FILTER).is(SUBMIT_ALERTED_AT, null),
  )
  if (fresh.length >= BATCH) return fresh
  const horizon = new Date(now - SUBMIT_LOOKUP_HORIZON_MS).toISOString()
  const retry = await readFlagged(client, query =>
    query
      .or(`and(options->${SUBMIT_INDETERMINATE_KEY}->>provider.eq.byteplus,options->${SUBMIT_INDETERMINATE_KEY}->>alertedAt.not.is.null)`)
      .gte('processing_started_at', horizon),
  )
  const seen = new Set(fresh.map(row => row.id))
  return [...fresh, ...retry.filter(row => !seen.has(row.id))].slice(0, BATCH)
}

/** When the unanswered submit happened. Legacy flags carry no time; the attempt clock stands in. */
function submittedAtMs(row: FlaggedRow, marker: SubmitIndeterminateMarker): number {
  const stamp = marker.at || row.processing_started_at || row.created_at
  return new Date(stamp).getTime()
}

function safetyIdentifierFor(publisherId: string): string {
  return publisherId.replace(/-/g, '').slice(0, 64)
}

function providerModelId(model: string): string | null {
  return isValidModelId(model) ? AI_VIDEO_MODELS[model].modelId : null
}

interface Group {
  accountIndex: number | null
  modelId: string
  rows: Array<{ row: FlaggedRow; marker: SubmitIndeterminateMarker; atMs: number }>
}

/**
 * Adopts a task for a still-flagged row. CAS'd so whichever of the webhook and this step comes first wins.
 * Restarts processing_started_at: the 30-minute sweep ages a render from that clock, which until now
 * was the unanswered submit. Leaving it would fail and refund a video the provider is still making.
 */
async function adopt(client: SupabaseClient, row: FlaggedRow, task: Pick<SeedanceTaskSummary, 'id'>, accountIndex: number | null): Promise<boolean> {
  const { data } = await client
    .from('ai_video_generations')
    .update({
      external_task_id: task.id,
      processing_started_at: new Date().toISOString(),
      ...(accountIndex !== null ? { account_index: accountIndex } : {}),
      options: withoutSubmitIndeterminate(row.options),
    })
    .eq('id', row.id)
    .eq('status', 'processing')
    .is('external_task_id', null)
    .select('id')
    .maybeSingle()
  if (data) console.log(`[settle-indeterminate] ${row.id} adopted ${row.provider} task ${task.id}`)
  return Boolean(data)
}

async function loadAdoptable(client: SupabaseClient, rowId: string): Promise<{ row: FlaggedRow; marker: SubmitIndeterminateMarker } | null> {
  const { data, error } = await client
    .from('ai_video_generations')
    .select(`${COLUMNS}, status, external_task_id`)
    .eq('id', rowId)
    .maybeSingle()
  if (error || !data) return null
  const row = data as FlaggedRow & { status: string; external_task_id: string | null }
  if (row.status !== 'processing' || row.external_task_id) return null
  const marker = submitIndeterminateMarker(row.options)
  return marker ? { row, marker } : null
}

/**
 * A BytePlus callback named this row (`?row=` on the callback address) and carries the task id our
 * submit never received. Claims it only for a row still flagged byteplus with no task id, and only
 * when the callback's model and user match the row. Returns whether the row was adopted.
 */
export async function adoptCallbackTask(
  client: SupabaseClient,
  rowId: string,
  task: { id: string; model?: string; safetyIdentifier?: string },
): Promise<boolean> {
  const found = await loadAdoptable(client, rowId)
  if (found?.marker.provider !== 'byteplus') return false
  const { row, marker } = found
  const modelId = providerModelId(row.model)
  if (task.model && modelId && task.model !== modelId) return false
  if (task.safetyIdentifier && task.safetyIdentifier !== safetyIdentifierFor(row.publisher_id)) return false
  return adopt(client, row, task, marker.accountIndex ?? row.account_index)
}

/**
 * ENG-1386 — a FAL or Higgsfield callback whose address names this row carries the request id our
 * submit never received. The caller has already proved the address is ours (a token only we can
 * sign) and that the provider knows the request. Claims it only for a row still flagged for that
 * provider, on that provider, with no task id. Returns whether the row was adopted.
 */
export async function adoptProviderCallback(
  client: SupabaseClient,
  rowId: string,
  provider: 'fal' | 'higgsfield',
  requestId: string,
): Promise<boolean> {
  const found = await loadAdoptable(client, rowId)
  if (!found || found.marker.provider !== provider || found.row.provider !== provider) return false
  return adopt(client, found.row, { id: requestId }, null)
}

/** BytePlus has no task for this row: fail it once and refund it once. */
async function failNoJob(client: SupabaseClient, row: FlaggedRow): Promise<boolean> {
  const { data } = await client
    .from('ai_video_generations')
    .update({ status: 'failed', error_message: SUBMIT_NO_JOB_MESSAGE, options: withoutSubmitIndeterminate(row.options) })
    .eq('id', row.id)
    .eq('status', 'processing')
    .is('external_task_id', null)
    .select('id')
    .maybeSingle()
  if (!data) return false
  await refundVideoCredits(client, row.id, row.publisher_id, row.credit_cost, 'provider confirmed no job after an unanswered submit')
  if (row.client_workspace_id) {
    await syncGenerationFeedRow(client, {
      table: 'ai_video_generations',
      id: row.id,
      workspaceId: row.client_workspace_id,
      actorUserId: row.publisher_id,
    }).catch(err => console.warn('[settle-indeterminate] feed sync miss', row.id, err instanceof Error ? err.message : err))
  }
  console.log(`[settle-indeterminate] ${row.id}: BytePlus has no task; failed and refunded once`)
  return true
}

/**
 * Settles one account+model group. Only tasks from the right user, inside a row's submit window,
 * that no row already holds are candidates. One candidate per row, matched in time order, is
 * adopted; zero candidates past NO_JOB_AFTER_MS is a refund; anything ambiguous waits.
 */
async function settleByteplusGroup(client: SupabaseClient, group: Group, now: number): Promise<{ adopted: number; refunded: number }> {
  const earliest = Math.min(...group.rows.map(entry => entry.atMs)) - WINDOW_BEFORE_MS
  let listing: Awaited<ReturnType<typeof listSeedanceTasks>>
  try {
    listing = await listSeedanceTasks(getKeyForAccount(group.accountIndex), group.modelId, earliest)
  } catch (err) {
    console.error('[settle-indeterminate] task list failed:', err instanceof Error ? err.message : err)
    return { adopted: 0, refunded: 0 }
  }

  const candidateIds = listing.tasks.map(task => task.id)
  const held = new Set<string>()
  if (candidateIds.length > 0) {
    const { data, error } = await client
      .from('ai_video_generations')
      .select('external_task_id')
      .in('external_task_id', candidateIds)
    if (error) return { adopted: 0, refunded: 0 }
    for (const entry of data ?? []) {
      if (typeof entry.external_task_id === 'string') held.add(entry.external_task_id)
    }
  }
  const orphans = listing.tasks.filter(task => !held.has(task.id))

  let adopted = 0
  let refunded = 0
  const byPublisher = new Map<string, Group['rows']>()
  for (const entry of group.rows) {
    const list = byPublisher.get(entry.row.publisher_id) ?? []
    list.push(entry)
    byPublisher.set(entry.row.publisher_id, list)
  }

  for (const [publisherId, entries] of byPublisher) {
    const identifier = safetyIdentifierFor(publisherId)
    const sorted = [...entries].sort((a, b) => a.atMs - b.atMs)
    const windowStart = sorted[0].atMs - WINDOW_BEFORE_MS
    const windowEnd = sorted[sorted.length - 1].atMs + WINDOW_AFTER_MS
    const inWindow = orphans
      .filter(task => task.createdAtMs >= windowStart && task.createdAtMs <= windowEnd)
      .sort((a, b) => a.createdAtMs - b.createdAtMs)
    // A task with no user id cannot be ruled out as ours. "None match" would refund a real job.
    if (inWindow.some(task => !task.safetyIdentifier)) continue
    const mine = inWindow.filter(task => task.safetyIdentifier === identifier)

    if (mine.length === sorted.length && mine.length > 0) {
      for (let i = 0; i < sorted.length; i++) {
        if (await adopt(client, sorted[i].row, mine[i], group.accountIndex)) adopted++
      }
      continue
    }
    if (mine.length === 0 && listing.complete) {
      for (const entry of sorted) {
        if (now - entry.atMs < NO_JOB_AFTER_MS) continue
        if (await failNoJob(client, entry.row)) refunded++
      }
    }
    // More or fewer tasks than rows: cannot pair them safely. The 30-minute alert covers it.
  }
  return { adopted, refunded }
}

/** Stamps alertedAt so a row is reported once. Leaves the row otherwise untouched. */
async function stampAlerted(client: SupabaseClient, row: FlaggedRow, marker: SubmitIndeterminateMarker, nowIso: string): Promise<void> {
  const nextMarker: SubmitIndeterminateMarker = { ...marker, at: marker.at || new Date(submittedAtMs(row, marker)).toISOString(), alertedAt: nowIso }
  await client
    .from('ai_video_generations')
    .update({ options: { ...withoutSubmitIndeterminate(row.options), [SUBMIT_INDETERMINATE_KEY]: nextMarker } })
    .eq('id', row.id)
    .eq('status', 'processing')
    .is('external_task_id', null)
}

/** One alert per provider per hour; each row adds its own key to the alert's context. */
async function alertUndecided(
  client: SupabaseClient,
  entries: Array<{ row: FlaggedRow; marker: SubmitIndeterminateMarker }>,
  now: number,
): Promise<number> {
  if (entries.length === 0) return 0
  const nowIso = new Date(now).toISOString()
  const hour = nowIso.slice(0, 13)
  const byProvider = new Map<string, typeof entries>()
  for (const entry of entries) {
    const list = byProvider.get(entry.marker.provider) ?? []
    list.push(entry)
    byProvider.set(entry.marker.provider, list)
  }
  let alerted = 0
  for (const [provider, list] of byProvider) {
    const context: Record<string, unknown> = { provider }
    for (const { row, marker } of list) {
      context[`row:${row.id}`] = {
        publisherId: row.publisher_id,
        model: row.model,
        accountIndex: marker.accountIndex,
        submittedAt: new Date(submittedAtMs(row, marker)).toISOString(),
        creditCost: row.credit_cost,
        reason: marker.reason,
      }
    }
    const result = await reportOpsAlert(client, {
      kind: 'video_submit_indeterminate',
      dedupeKey: `${provider}:${hour}`,
      message: `${list.length} AI video submit(s) to ${provider} got no answer and can't be confirmed automatically. `
        + 'Each is held, not refunded. Check the provider for each row in the context: if the video exists, save its task id on the row; '
        + 'if it does not, fail the row and refund it.',
      context,
    })
    if (result.outcome === 'dropped') continue
    for (const { row, marker } of list) await stampAlerted(client, row, marker, nowIso)
    alerted += list.length
  }
  return alerted
}

export async function settleIndeterminateSubmits(client: SupabaseClient, now: number = Date.now()): Promise<SettleResult> {
  const rows = await loadFlaggedRows(client, now)
  const result: SettleResult = { checked: rows.length, adopted: 0, refunded: 0, alerted: 0 }
  if (rows.length === 0) return result

  const groups = new Map<string, Group>()
  for (const row of rows) {
    const marker = submitIndeterminateMarker(row.options)
    if (!marker || marker.provider !== 'byteplus') continue
    const atMs = submittedAtMs(row, marker)
    if (!Number.isFinite(atMs) || now - atMs > SUBMIT_LOOKUP_HORIZON_MS) continue
    const modelId = providerModelId(row.model)
    if (!modelId) continue
    const accountIndex = marker.accountIndex ?? row.account_index
    const key = `${accountIndex ?? 'default'}:${modelId}`
    const group = groups.get(key) ?? { accountIndex, modelId, rows: [] }
    group.rows.push({ row, marker, atMs })
    groups.set(key, group)
  }
  for (const group of groups.values()) {
    const outcome = await settleByteplusGroup(client, group, now)
    result.adopted += outcome.adopted
    result.refunded += outcome.refunded
  }

  // Whatever is still flagged after the lookups and has waited long enough goes to a person.
  const remaining = result.adopted + result.refunded > 0 ? await loadFlaggedRows(client, now) : rows
  const toAlert: Array<{ row: FlaggedRow; marker: SubmitIndeterminateMarker }> = []
  for (const row of remaining) {
    const marker = submitIndeterminateMarker(row.options)
    if (!marker || marker.alertedAt) continue
    const waitedMs = now - submittedAtMs(row, marker)
    const due = marker.provider === 'google' || waitedMs >= ALERT_AFTER_MS
    if (due) toAlert.push({ row, marker })
  }
  result.alerted = await alertUndecided(client, toAlert, now)
  return result
}
