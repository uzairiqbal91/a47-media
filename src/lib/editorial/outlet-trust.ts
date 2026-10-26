import type { SupabaseClient } from '@supabase/supabase-js'

import { pendingOutletsNote } from './morning-validate'
import { HELD_REASONS, WATCH_BEFORE_PUBLISH_FORMATS, needsFinishedVideoApproval, type HeldReason } from './types'

/**
 * ENG-1070 — the workspace owner answers "can this website be trusted?" (Andre, 6 Oct 2026).
 *
 * The answer is remembered for THIS workspace (`editorial_outlet_trust`) and applied at once to the
 * stories waiting on the site — but only on a card that is still OPEN (`proposed`, `confirmed`,
 * `executing`). A story held on a closed card stays held: releasing last Monday's piece because the
 * owner trusted the site on Wednesday would make and post a stale story at once (review, 6 Oct).
 *
 *   - YES: the site leaves the item's `pending_outlets`. When none are left, an item held for this
 *     reason is released through the SAME silence rules the confirm applied: a pick the model itself
 *     flagged, approved by silence, is held for its risk; one past the silence cap is held for the
 *     cap; otherwise it is `queued` and the sweep makes it like any confirmed pick. A flag that
 *     existed only for the site is cleared.
 *   - NO: the site goes into `material.outlet_refused`, which the confirm treats as final — the
 *     story is cancelled whatever its decision says, so a later Keep cannot revive it. A pick is
 *     dropped; one already held is cancelled; a waiting backup is cancelled.
 *
 * Every write is guarded on the row's `updated_at` (a trigger bumps it on every update) and retried
 * on a clash, so two quick clicks, or a click racing the confirm, never overwrite each other.
 */

export interface OutletTrustResult {
  released: number
  dropped: number
  updated: number
}

/** The site was never asked about in this workspace. */
export class OutletNotAskedError extends Error {}

interface PendingOutlet {
  host: string
  publisher: string
  url: string
}

interface ItemRow {
  id: string
  plan_id: string
  kind: string
  format: string | null
  decision: string | null
  decided_by: string | null
  auto_approved: boolean | null
  video_approved_at: string | null
  execution_status: string
  held_reason: string | null
  risk_flag: boolean
  risk_note: string | null
  material: Record<string, unknown> | null
  updated_at: string
}

const ITEM_COLUMNS = 'id, plan_id, kind, format, decision, decided_by, auto_approved, execution_status, held_reason, risk_flag, risk_note, material, video_approved_at, updated_at'
const OPEN_PLAN_STATUSES = new Set(['proposed', 'confirmed', 'executing'])

interface PlanRow {
  id: string
  status: string
  routine_id: string
  plan_date: string
  timezone: string | null
  confirmation_kind: string | null
}

/** Today's date where the plan was made (YYYY-MM-DD). */
export function localToday(timezone: string | null, now: Date): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone || 'UTC' }).format(now)
  } catch {
    return now.toISOString().slice(0, 10)
  }
}

/**
 * Review round 2 (6 Oct): `plan-completion` counts `held` as finished, so a card whose other pieces
 * have all gone out is marked `completed` while a story still waits on the owner — and an
 * open-cards-only rule would then make their Yes a no-op forever. TODAY's card is therefore still
 * answerable when completed (a release reopens it to `executing`); an older card is not, so last
 * Monday's piece is never made and posted on Wednesday.
 */
export function isAnswerable(plan: Pick<PlanRow, 'status' | 'plan_date' | 'timezone'>, now: Date): boolean {
  if (OPEN_PLAN_STATUSES.has(plan.status)) return true
  // ENG-1072 — a refresh can bring a story onto today's EMPTY card (or one whose morning failed
  // after proposing); its website question must be answerable there too.
  return REOPENABLE_TODAY.has(plan.status) && plan.plan_date === localToday(plan.timezone, now)
}

/** Today's card in one of these is reopened to `executing` when a story on it is released. */
export const REOPENABLE_TODAY = new Set(['completed', 'empty', 'failed'])
const ON_THEIR_WAY = ['queued', 'making', 'made', 'scheduled', 'publishing', 'published']
const WRITE_ATTEMPTS = 3

function pendingOf(item: ItemRow): PendingOutlet[] {
  const pending = item.material?.pending_outlets
  return Array.isArray(pending) ? (pending as PendingOutlet[]) : []
}

export async function recordOutletTrust(
  client: SupabaseClient,
  input: { workspaceId: string; host: string; trusted: boolean; actorUserId: string },
): Promise<OutletTrustResult> {
  const { data: rows, error: readError } = await client
    .from('daily_plan_items')
    .select(ITEM_COLUMNS)
    .eq('client_workspace_id', input.workspaceId)
    .contains('material', { pending_outlets: [{ host: input.host }] })
  if (readError) throw new Error(`pending items read failed: ${readError.message}`)
  const items = (rows ?? []) as ItemRow[]
  // Only a site we actually asked about may be answered: a trusted host counts as reputable for
  // every rule in this workspace, so the route must not become a way to trust anything at all.
  if (items.length === 0) throw new OutletNotAskedError(`no story in this workspace waits on ${input.host}`)

  const sample = items.flatMap(pendingOf).find((outlet) => outlet.host === input.host)?.url ?? null
  const { error: trustError } = await client.from('editorial_outlet_trust').upsert(
    {
      client_workspace_id: input.workspaceId,
      host: input.host,
      trusted: input.trusted,
      decided_by: input.actorUserId,
      sample_url: sample?.slice(0, 2000) ?? null,
      decided_at: new Date().toISOString(),
    },
    { onConflict: 'client_workspace_id,host' },
  )
  if (trustError) throw new Error(`trust write failed: ${trustError.message}`)

  const planIds = [...new Set(items.map((item) => item.plan_id))]
  const { data: planRows, error: planError } = await client
    .from('daily_plans')
    .select('id, status, routine_id, plan_date, timezone, confirmation_kind')
    .in('id', planIds)
  if (planError) throw new Error(`plans read failed: ${planError.message}`)
  const plans = new Map(((planRows ?? []) as PlanRow[]).map((p) => [p.id, p]))
  const now = new Date()
  // Review round 3: a PAUSED routine's held story must not be released — the sweep skips paused
  // routines, so it would sit `queued` and be made and posted at once, late, on resume.
  const routineIds = [...new Set([...plans.values()].map((p) => p.routine_id))]
  const { data: routineRows } = await client.from('editorial_routines').select('id, status').in('id', routineIds)
  const activeRoutines = new Set(((routineRows ?? []) as { id: string; status: string }[]).filter((r) => r.status === 'active').map((r) => r.id))

  const result: OutletTrustResult = { released: 0, dropped: 0, updated: 0 }
  for (const first of items) {
    const plan = plans.get(first.plan_id)
    if (!plan || !isAnswerable(plan, now)) continue

    let item: ItemRow | null = first
    for (let attempt = 1; item && attempt <= WRITE_ATTEMPTS; attempt += 1) {
      const outcome = await applyAnswer(client, item, plan, input, activeRoutines.has(plan.routine_id))
      if (outcome === 'skipped') break
      if (outcome !== 'clash') {
        result.updated += 1
        if (outcome === 'released') {
          result.released += 1
          // A released piece on a card the completion sweep already closed: reopen it, so the
          // sweep follows the piece out and closes the card again afterwards.
          if (REOPENABLE_TODAY.has(plan.status)) {
            await client.from('daily_plans').update({ status: 'executing' }).eq('id', plan.id).in('status', [...REOPENABLE_TODAY])
          }
        }
        if (outcome === 'dropped') result.dropped += 1
        break
      }
      // Someone else wrote the row since we read it: read it again and decide again.
      const { data } = await client.from('daily_plan_items').select(ITEM_COLUMNS).eq('id', first.id).maybeSingle()
      item = (data as ItemRow | null) ?? null
    }
  }
  return result
}

type Outcome = 'released' | 'dropped' | 'updated' | 'skipped' | 'clash'

async function applyAnswer(
  client: SupabaseClient,
  item: ItemRow,
  plan: PlanRow,
  input: { host: string; trusted: boolean },
  /** False while the routine is paused: the answer is recorded, nothing is released. */
  routineActive: boolean,
): Promise<Outcome> {
  const pending = pendingOf(item)
  if (!pending.some((outlet) => outlet.host === input.host)) return 'skipped'
  const waitingForThis = item.execution_status === 'held' && item.held_reason === HELD_REASONS.outletTrustPending
  if (item.execution_status !== 'pending' && !waitingForThis) return 'skipped'

  const left = pending.filter((outlet) => outlet.host !== input.host)
  const material: Record<string, unknown> = { ...(item.material ?? {}) }
  if (left.length > 0) material.pending_outlets = left
  else delete material.pending_outlets

  const patch: Record<string, unknown> = { material }
  let outcome: Outcome = 'updated'
  if (input.trusted) {
    if (left.length === 0) {
      const modelFlagged = item.risk_flag && material.outlet_flag_only !== true
      if (material.outlet_flag_only === true) {
        patch.risk_flag = false
        patch.risk_note = null
        delete material.outlet_flag_only
      } else if (item.risk_note) {
        patch.risk_note = item.risk_note.replace(pendingOutletsNote(pending), '').trim() || null
      }
      if (waitingForThis && routineActive) {
        // ENG-1030 — a video still waits for a person to watch it; an approved one had a person.
        const video = needsFinishedVideoApproval(item.format)
        const hold = video
          ? (item.video_approved_at == null ? HELD_REASONS.videoNotWatched : null)
          : await silenceHold(client, item, plan, modelFlagged)
        patch.execution_status = hold ? 'held' : 'queued'
        patch.held_reason = hold
        if (!hold) outcome = 'released'
      }
    } else if (item.risk_note) {
      patch.risk_note = item.risk_note.replace(pendingOutletsNote(pending), pendingOutletsNote(left))
    }
  } else {
    const refused = Array.isArray(material.outlet_refused) ? (material.outlet_refused as string[]) : []
    material.outlet_refused = [...new Set([...refused, input.host])]
    if (item.kind === 'pick') patch.decision = 'drop'
    if (waitingForThis || item.kind !== 'pick') {
      patch.execution_status = 'cancelled'
      patch.held_reason = null
    }
    outcome = 'dropped'
  }

  const { data, error } = await client
    .from('daily_plan_items')
    .update(patch)
    .eq('id', item.id)
    .eq('updated_at', item.updated_at)
    .select('id')
  if (error) throw new Error(`item ${item.id} update failed: ${error.message}`)
  return (data ?? []).length === 0 ? 'clash' : outcome
}

/**
 * The confirm's own silence rules, applied at release (review, 6 Oct — rounds 1 and 2): on a card
 * confirmed by SILENCE, a pick the model flagged that no person touched is held for its risk, and any
 * piece past the routine's silence cap is held for the cap — counting every piece already on its way
 * out, exactly as `decideConfirmation` does. A card a person confirmed has no silence rules.
 */
async function silenceHold(
  client: SupabaseClient,
  item: ItemRow,
  plan: PlanRow,
  modelFlagged: boolean,
): Promise<HeldReason | null> {
  if (plan.confirmation_kind !== 'silence') return null
  // ENG-1072 — a person approved this story themselves after a refresh; no silence rule applies.
  if ((item.material as { approved_after_refresh_at?: unknown } | null)?.approved_after_refresh_at) return null
  if (modelFlagged && item.decided_by === null) return HELD_REASONS.riskFlaggedOnSilence
  const [{ data: routine }, { count }] = await Promise.all([
    client.from('editorial_routines').select('silence_cap').eq('id', plan.routine_id).maybeSingle(),
    client
      .from('daily_plan_items')
      .select('id', { count: 'exact', head: true })
      .eq('plan_id', plan.id)
      .in('execution_status', ON_THEIR_WAY)
      // ENG-1030 — videos never spend a silence slot (as in `decideConfirmation`).
      .or(`format.is.null,format.not.in.(${WATCH_BEFORE_PUBLISH_FORMATS.join(',')})`),
  ])
  const cap = (routine as { silence_cap?: number } | null)?.silence_cap
  return typeof cap === 'number' && (count ?? 0) >= cap ? HELD_REASONS.silenceCap : null
}
