/**
 * ENG-1637 — reads Settings → Usage for one person: one row per job and this week's breakdown.
 * Server only; pass a service client (usage_charges is service-role only) and filter by the
 * signed-in person's id — never an id from the request.
 *
 * Jobs come from `usage_charges` (the weekly/extra split, holds already settled); their titles from
 * the first charge row in `credit_transactions`. Hold returns and settlements are folded into the
 * job, so they are not rows of their own. Extra usage bought or given shows as its own row. A
 * charge with no `usage_charges` row (written while someone had unlimited usage) still shows, as a
 * plain amount, so nothing charged is hidden. Only rows since the switch to usage cents.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { USAGE_CONVERSION_ID } from '@/lib/usage/prices'
import {
  AGENT_DESCRIPTION_PATTERN,
  activityTitle,
  parseChargeRef,
  sumCharge,
  usageCategory,
  type UsageActivityItem,
  type UsageActivityPage,
  type UsageCategory,
  type UsageChargeRow,
  type UsageWeekBreakdown,
} from '@/lib/usage/usage-activity'

type LedgerRow = {
  id: string
  created_at: string
  type: string
  amount: number
  description: string | null
  media_request_id: string | null
  dedupe_id: string | null
  related_run_id: string | null
  balance_after: number | null
}

const CHARGE_COLUMNS = 'ref, created_at, period_start, weekly_cents, extra_cents, returned_weekly, expired_weekly, returned_extra'
const LEDGER_COLUMNS = 'id, created_at, type, amount, description, media_request_id, dedupe_id, related_run_id, balance_after'
/** PostgREST returns at most 1000 rows; every list read pages below that. */
const PAGE = 500
const IN_CHUNK = 100
/** `ref.like` filters per request: each is a full OR branch. */
const LIKE_CHUNK = 40
const WEEK_MS = 7 * 24 * 60 * 60 * 1000
/** A filtered page reads at most this many ledger batches; "Show more" carries on from there. */
const MAX_BATCHES_PER_PAGE = 6

/**
 * When this database switched to usage cents (null: never — every row is old credits). Unlike
 * readUsageSwitchedAt, a failed read throws: an empty list would claim "no activity".
 */
export async function readSwitchedAtStrict(service: SupabaseClient): Promise<string | null> {
  const { data, error } = await service.from('usage_conversions').select('ran_at').eq('id', USAGE_CONVERSION_ID).maybeSingle()
  if (error) throw error
  const ranAt = (data as { ran_at?: unknown } | null)?.ran_at
  return typeof ranAt === 'string' ? ranAt : null
}

function chunks<T>(values: readonly T[], size = IN_CHUNK): T[][] {
  const out: T[][] = []
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size))
  return out
}

async function readAll<T>(read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await read(from, from + PAGE - 1)
    if (error) throw error
    rows.push(...(data ?? []))
    if (!data || data.length < PAGE) return rows
  }
}

/** The first charge row of each job, keyed by its ref, for titles and request details. */
async function ledgerForRefs(service: SupabaseClient, publisherId: string, refs: readonly string[]): Promise<Map<string, LedgerRow>> {
  const byColumn: Record<'media_request_id' | 'dedupe_id' | 'related_run_id', Set<string>> = {
    media_request_id: new Set(), dedupe_id: new Set(), related_run_id: new Set(),
  }
  for (const ref of refs) {
    const { mediaRequestId, dedupeId } = parseChargeRef(ref)
    if (mediaRequestId) byColumn.media_request_id.add(mediaRequestId)
    else if (dedupeId) (ref.startsWith('run:') ? byColumn.related_run_id : byColumn.dedupe_id).add(dedupeId)
  }
  // Earliest charge row per key, in one pass.
  const first = new Map<string, LedgerRow>()
  for (const column of ['media_request_id', 'dedupe_id', 'related_run_id'] as const) {
    for (const ids of chunks([...byColumn[column]])) {
      const { data, error } = await service.from('credit_transactions').select(LEDGER_COLUMNS)
        .eq('publisher_id', publisherId).in('type', ['deduction', 'reservation']).in(column, ids)
        .order('created_at', { ascending: true })
      if (error) throw error
      for (const row of (data ?? []) as LedgerRow[]) {
        const key = `${column}:${row[column]}`
        if (!first.has(key)) first.set(key, row)
      }
    }
  }
  const byRef = new Map<string, LedgerRow>()
  for (const ref of refs) {
    const { mediaRequestId, dedupeId } = parseChargeRef(ref)
    const key = mediaRequestId ? `media_request_id:${mediaRequestId}`
      : ref.startsWith('run:') ? `related_run_id:${dedupeId}` : `dedupe_id:${dedupeId}`
    const row = first.get(key)
    if (row) byRef.set(ref, row)
  }
  return byRef
}

/** Media kinds and the library item each media request made (the first image or video). */
export async function mediaForRequests(service: SupabaseClient, publisherId: string, mediaIds: readonly string[]) {
  const kinds = new Map<string, string>()
  const results = new Map<string, string>()
  for (const ids of chunks(mediaIds)) {
    const [requests, images, videos] = await Promise.all([
      service.from('media_generation_requests').select('id, kind').eq('publisher_id', publisherId).in('id', ids),
      service.from('ai_image_generations').select('id, media_request_id, created_at, status').eq('publisher_id', publisherId).in('media_request_id', ids).order('created_at', { ascending: true }),
      service.from('ai_video_generations').select('id, media_request_id, created_at, status').eq('publisher_id', publisherId).in('media_request_id', ids).order('created_at', { ascending: true }),
    ])
    for (const result of [requests, images, videos]) if (result.error) throw result.error
    for (const row of (requests.data ?? []) as Array<{ id: string; kind: string }>) kinds.set(row.id, row.kind)
    for (const row of [...(images.data ?? []), ...(videos.data ?? [])] as Array<{ id: string; media_request_id: string; status?: string | null }>) {
      // ENG-1639 — a job that didn't finish has nothing in the Library to open.
      if (row.status === 'failed' || row.status === 'cancelled') continue
      if (!results.has(row.media_request_id)) results.set(row.media_request_id, row.id)
    }
  }
  return { kinds, results }
}

function groupByRef(rows: readonly UsageChargeRow[]): Map<string, UsageChargeRow[]> {
  const byRef = new Map<string, UsageChargeRow[]>()
  for (const row of rows) byRef.set(row.ref, [...(byRef.get(row.ref) ?? []), row])
  return byRef
}

function jobItem(
  ref: string,
  rows: readonly UsageChargeRow[],
  ledger: LedgerRow | undefined,
  media: { kinds: Map<string, string>; results: Map<string, string> },
): UsageActivityItem {
  const total = sumCharge(rows)
  const { mediaRequestId } = parseChargeRef(ref)
  const kind = mediaRequestId ? media.kinds.get(mediaRequestId) ?? null : null
  const category = usageCategory(ledger?.description, kind)
  const { title, detail } = activityTitle(ledger?.description, 'Usage')
  const result = mediaRequestId ? media.results.get(mediaRequestId) : undefined
  return {
    id: ref,
    at: total.at,
    kind: 'job',
    category,
    title,
    detail,
    weeklyCents: total.weeklyCents,
    extraCents: total.extraCents,
    unsplitCents: 0,
    returnedInFull: total.heldCents > 0 && total.weeklyCents === 0 && total.extraCents === 0,
    resultHref: result ? `/dashboard/library?item=${result}` : null,
    ledgerId: ledger?.id ?? null,
    hasRequestDetails: !!ledger?.media_request_id,
  }
}

const ADMIN_ADJUSTMENT = /^admin adjustment/i
/** One-off conversions wrote amount = new cents − old credits; the usage they left is balance_after. */
const CONVERSION = /^(?:switch to usage|unlimited usage ended)\b/i

function ledgerItem(row: LedgerRow): UsageActivityItem | null {
  // Top-ups, gifts and staff adjustments move extra usage directly (signed); anything else that
  // charged with no usage_charges row was recorded while the person had unlimited usage.
  const added = row.type === 'purchase' || row.type === 'bonus' || ADMIN_ADJUSTMENT.test(row.description ?? '')
  if (added && row.amount === 0 && !(CONVERSION.test(row.description ?? '') && (row.balance_after ?? 0) > 0)) return null
  const { title, detail } = activityTitle(row.description, added ? 'Extra usage added' : 'Usage')
  return {
    id: row.id,
    at: row.created_at,
    kind: added ? 'added' : 'job',
    category: added ? null : usageCategory(row.description),
    title,
    detail,
    weeklyCents: 0,
    extraCents: !added ? 0 : CONVERSION.test(row.description ?? '') && row.balance_after != null ? row.balance_after : row.amount,
    unsplitCents: added ? 0 : Math.max(0, -row.amount),
    returnedInFull: false,
    resultHref: null,
    ledgerId: row.id,
    hasRequestDetails: !!row.media_request_id,
  }
}

/** Page cursor: the last row shown, as "created_at~id" (rows written in one transaction share a time). */
export type ActivityCursor = { at: string; id: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Postgres / ISO timestamps only: nothing that could break out of the quoted or() filter. */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/

export function encodeActivityCursor(row: { created_at: string; id: string }): string {
  return `${row.created_at}~${row.id}`
}

/** Null for anything that is not a cursor this module wrote. */
export function decodeActivityCursor(value: string | null | undefined): ActivityCursor | null {
  if (!value) return null
  const [at, id, ...rest] = value.split('~')
  if (rest.length > 0 || !at || !id || !UUID.test(id) || !TIMESTAMP.test(at) || !Number.isFinite(Date.parse(at))) return null
  return { at, id }
}

/** The usage_charges rows of every job these ledger rows charged, matched by key, never by time. */
async function chargesForLedger(service: SupabaseClient, publisherId: string, rows: readonly LedgerRow[]): Promise<Map<string, UsageChargeRow[]>> {
  const exact = new Set<string>()
  const dedupeIds = new Set<string>()
  for (const row of rows) {
    if (row.media_request_id) exact.add(`mr:${row.media_request_id}`)
    if (row.related_run_id) exact.add(`run:${row.related_run_id}`)
    if (row.dedupe_id && UUID.test(row.dedupe_id)) dedupeIds.add(row.dedupe_id)
  }
  const found: UsageChargeRow[] = []
  for (const ids of chunks([...exact])) {
    const { data, error } = await service.from('usage_charges').select(CHARGE_COLUMNS).eq('publisher_id', publisherId).in('ref', ids)
    if (error) throw error
    found.push(...((data ?? []) as UsageChargeRow[]))
  }
  // Dedupe refs carry many prefixes (dd, il, mu, se, …): match the id after the prefix.
  for (const ids of chunks([...dedupeIds], LIKE_CHUNK)) {
    const { data, error } = await service.from('usage_charges').select(CHARGE_COLUMNS).eq('publisher_id', publisherId)
      .or(ids.map((id) => `ref.like.*:${id}`).join(','))
    if (error) throw error
    found.push(...((data ?? []) as UsageChargeRow[]))
  }
  const unique = new Map(found.map((row) => [`${row.ref}|${row.period_start}`, row]))
  return groupByRef([...unique.values()])
}

/** The job a ledger charge row belongs to: its media request, its dedupe id (any prefix), or its run. */
function refFor(row: LedgerRow, byRef: ReadonlyMap<string, unknown>, refBySuffix: ReadonlyMap<string, string>): string | undefined {
  if (row.media_request_id && byRef.has(`mr:${row.media_request_id}`)) return `mr:${row.media_request_id}`
  if (row.dedupe_id && refBySuffix.has(row.dedupe_id)) return refBySuffix.get(row.dedupe_id)
  // A run ref only for a row with no key of its own: a dedupe charge made while unlimited must not
  // fold into an unrelated job of the same run.
  if (!row.media_request_id && !row.dedupe_id && row.related_run_id && byRef.has(`run:${row.related_run_id}`)) return `run:${row.related_run_id}`
  return undefined
}

/**
 * One page of the Activity list, newest first. `before` is the previous page's `nextBefore`.
 *
 * The ledger drives the timeline (every charge and every top-up writes a row); `usage_charges`
 * gives each job its final weekly/extra split. A job with several charge rows shows once, at its
 * newest; one that straddles two pages can appear on both, and the browser drops the repeat.
 */
export async function loadUsageActivity(
  service: SupabaseClient,
  publisherId: string,
  options: { before?: ActivityCursor | null; limit?: number; category?: UsageCategory | null; switchedAt?: string | null } = {},
): Promise<Omit<UsageActivityPage, 'week'>> {
  const limit = Math.min(100, Math.max(1, options.limit ?? 20))
  const switchedAt = options.switchedAt !== undefined ? options.switchedAt : await readSwitchedAtStrict(service)
  if (!switchedAt) return { items: [], nextBefore: null }

  // Unfiltered pages need about one ledger row per item; a type filter reads further at a time.
  const batch = options.category ? PAGE : Math.min(PAGE, limit * 2 + 10)
  const items: UsageActivityItem[] = []
  const emitted = new Set<string>()
  let cursor = options.before ?? null
  for (let batches = 0; ; batches++) {
    // A rare type on a long history: stop and let "Show more" carry on, rather than time out.
    if (batches >= MAX_BATCHES_PER_PAGE && cursor) return { items, nextBefore: encodeActivityCursor({ created_at: cursor.at, id: cursor.id }) }
    let query = service.from('credit_transactions').select(LEDGER_COLUMNS)
      .eq('publisher_id', publisherId).in('type', ['purchase', 'bonus', 'deduction', 'reservation'])
      .gte('created_at', switchedAt)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(batch)
    if (cursor) query = query.or(`created_at.lt."${cursor.at}",and(created_at.eq."${cursor.at}",id.lt.${cursor.id})`)
    const { data, error } = await query
    if (error) throw error
    const rows = (data ?? []) as LedgerRow[]
    if (rows.length === 0) return { items, nextBefore: null }

    const isCharge = (row: LedgerRow) => row.type === 'deduction' || row.type === 'reservation'
    const byRef = await chargesForLedger(service, publisherId, rows.filter(isCharge))
    const refBySuffix = new Map([...byRef.keys()].map((ref) => [ref.slice(ref.indexOf(':') + 1), ref] as const))
    const media = await mediaForRequests(service, publisherId,
      [...new Set([...byRef.keys()].map((ref) => parseChargeRef(ref).mediaRequestId).filter((id): id is string => !!id))])

    for (const row of rows) {
      cursor = { at: row.created_at, id: row.id }
      const ref = isCharge(row) ? refFor(row, byRef, refBySuffix) : undefined
      const key = ref ?? row.id
      if (emitted.has(key)) continue
      emitted.add(key)
      const item = ref ? { ...jobItem(ref, byRef.get(ref)!, row, media), at: row.created_at } : ledgerItem(row)
      if (!item || (options.category && item.category !== options.category)) continue
      items.push(item)
      if (items.length >= limit) return { items, nextBefore: encodeActivityCursor(row) }
    }
    if (rows.length < batch) return { items, nextBefore: null }
  }
}

/**
 * Whether the person has any Mission Control charge since the switch, at any age: the filter for it
 * shows only then (most people never use Mission Control). Media requests are filed by their own kind.
 */
export async function hasAgentActivity(service: SupabaseClient, publisherId: string): Promise<boolean> {
  const switchedAt = await readSwitchedAtStrict(service)
  if (!switchedAt) return false
  const { data, error } = await service.from('credit_transactions').select('id')
    .eq('publisher_id', publisherId).in('type', ['deduction', 'reservation'])
    .gte('created_at', switchedAt).is('media_request_id', null)
    .filter('description', 'imatch', AGENT_DESCRIPTION_PATTERN)
    .limit(1)
  if (error) throw error
  return (data ?? []).length > 0
}

/** Where this week went: the weekly share per type, and extra usage spent since the week started. */
export async function loadWeekBreakdown(service: SupabaseClient, publisherId: string): Promise<UsageWeekBreakdown | null> {
  const { data: allowance, error } = await service.from('usage_allowances').select('period_start')
    .eq('publisher_id', publisherId).maybeSingle()
  if (error) throw error
  const periodStart = (allowance as { period_start?: string } | null)?.period_start
  if (!periodStart) return null
  // The stored week rolls on the next charge; one that already ended has nothing in this week.
  if (Date.parse(periodStart) + WEEK_MS <= Date.now()) return { rows: [], extraSpentCents: 0 }

  const weekRows = await readAll<UsageChargeRow>((from, to) => service.from('usage_charges').select(CHARGE_COLUMNS)
    .eq('publisher_id', publisherId).eq('period_start', periodStart)
    // ref is unique within a person's week (primary key), so offset pages never repeat or skip a row.
    .order('ref', { ascending: true }).range(from, to))
  const byRef = groupByRef(weekRows)
  const refs = [...byRef.keys()]
  const titles = await ledgerForRefs(service, publisherId, refs)
  const media = await mediaForRequests(service, publisherId,
    [...new Set(refs.map((ref) => parseChargeRef(ref).mediaRequestId).filter((id): id is string => !!id))])

  const totals = new Map<UsageCategory, { jobs: number; weeklyCents: number }>()
  let extraSpentCents = 0
  for (const [ref, rows] of byRef) {
    const item = jobItem(ref, rows, titles.get(ref), media)
    extraSpentCents += item.extraCents
    if (item.weeklyCents <= 0) continue
    const category = item.category ?? 'other'
    const current = totals.get(category) ?? { jobs: 0, weeklyCents: 0 }
    totals.set(category, { jobs: current.jobs + 1, weeklyCents: current.weeklyCents + item.weeklyCents })
  }
  return {
    rows: [...totals].map(([category, total]) => ({ category, ...total })).sort((a, b) => b.weeklyCents - a.weeklyCents),
    extraSpentCents,
  }
}
