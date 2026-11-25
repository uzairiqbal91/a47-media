/**
 * ENG-2374: the queue sends a row to a paid vendor only when its charge is on record.
 *
 * Every path that writes a `pending` row charges first: the video route and the 1080p promote charge the
 * media request, the agent scenes charge under the row's own id, and a fallback or requeue keeps its row's
 * charge. The one free path is an A47-paid ad remake (ENG-2321): cost 0, with its price on the claim.
 * A row with neither is not failed or refunded, because what it is cannot be known here. It is marked,
 * left pending out of the queue, and staff are alerted. A read that fails decides nothing: the rows wait
 * for the next run. To send a held row anyway, remove `chargeHeldAt` from its options after a charge exists.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { A47_PAID_CENTS } from '@/lib/ads/a47-pays-remake'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

const CHARGE_HELD_OPTION = 'chargeHeldAt'

/** PostgREST column for `.is(column, null)`: keeps held rows out of the queue window. */
export const CHARGE_HELD_FILTER_COLUMN = `options->>${CHARGE_HELD_OPTION}`

export const QUEUE_CHARGE_MISSING_KIND = 'video_charge_missing'

type QueuedRow = {
  id: string
  publisher_id: string
  media_request_id?: string | null
  credit_cost: number | null
}

function optionsOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** Waiting for a person: no timer may fail or refund it. */
export function isChargeHeld(options: unknown): boolean {
  return typeof optionsOf(options)[CHARGE_HELD_OPTION] === 'string'
}

/** The ids of `rows` the ledger shows as charged or known free. Null when it could not be read. */
async function chargedRowIds(client: SupabaseClient, rows: QueuedRow[]): Promise<Set<string> | null> {
  const charged = new Set<string>()
  const owners = [...new Set(rows.map(row => row.publisher_id))]
  const requestIds = [...new Set(rows.flatMap(row => row.media_request_id ? [row.media_request_id] : []))]

  if (requestIds.length > 0) {
    const { data, error } = await client
      .from('credit_transactions')
      .select('publisher_id, media_request_id')
      .eq('type', 'deduction')
      .in('publisher_id', owners)
      .in('media_request_id', requestIds)
    if (error || !data) return null
    const found = new Set(data.map(tx => `${tx.publisher_id}:${tx.media_request_id}`))
    for (const row of rows) {
      if (row.media_request_id && found.has(`${row.publisher_id}:${row.media_request_id}`)) charged.add(row.id)
    }
  }

  const unmatched = rows.filter(row => !charged.has(row.id))
  if (unmatched.length > 0) {
    const { data, error } = await client
      .from('credit_transactions')
      .select('publisher_id, dedupe_id')
      .eq('type', 'deduction')
      .in('dedupe_id', unmatched.map(row => row.id))
    if (error || !data) return null
    const found = new Set(data.map(tx => `${tx.publisher_id}:${tx.dedupe_id}`))
    for (const row of unmatched) {
      if (found.has(`${row.publisher_id}:${row.id}`)) charged.add(row.id)
    }
  }

  const free = unmatched.filter(row => !charged.has(row.id) && row.credit_cost === 0 && row.media_request_id)
  if (free.length > 0) {
    const { data, error } = await client
      .from('media_generation_requests')
      .select('id, publisher_id, settings')
      .in('id', free.map(row => row.media_request_id))
    if (error || !data) return null
    const paidByA47 = new Set(data.flatMap(request => {
      const cents = optionsOf(request.settings)[A47_PAID_CENTS]
      return typeof cents === 'number' && cents > 0 ? [`${request.publisher_id}:${request.id}`] : []
    }))
    for (const row of free) {
      if (paidByA47.has(`${row.publisher_id}:${row.media_request_id}`)) charged.add(row.id)
    }
  }
  return charged
}

async function holdRow(client: SupabaseClient, row: QueuedRow): Promise<void> {
  // Read again, so a queue run that just wrote this row's options is not overwritten with an older copy.
  const { data: current, error: readError } = await client
    .from('ai_video_generations')
    .select('options')
    .eq('id', row.id)
    .maybeSingle()
  if (readError || !current) {
    console.error(`[queue-charge] could not read ${row.id} to hold it:`, readError?.message ?? 'no row')
    return
  }
  const { data: held, error } = await client
    .from('ai_video_generations')
    .update({ options: { ...optionsOf(current.options), [CHARGE_HELD_OPTION]: new Date().toISOString() } })
    .eq('id', row.id)
    .eq('status', 'pending')
    .is('external_task_id', null)
    .select('id')
    .maybeSingle()
  if (error || !held) {
    // Not sent either way. The next run sees it again.
    if (error) console.error(`[queue-charge] could not hold ${row.id}:`, error.message)
    return
  }
  console.error(`[queue-charge] ${row.id} has no recorded charge; held, not sent`)
  await reportOpsAlert(client, {
    kind: QUEUE_CHARGE_MISSING_KIND,
    dedupeKey: row.id,
    message: 'A queued video has no recorded charge. It was held, not made, failed or refunded.',
    context: {
      table: 'ai_video_generations',
      publisherId: row.publisher_id,
      mediaRequestId: row.media_request_id ?? null,
      creditCost: row.credit_cost,
    },
  })
}

/** The rows that may be sent to a vendor. The rest stay pending; a proven uncharged one is held for staff. */
export async function admitChargedRows<Row extends QueuedRow>(client: SupabaseClient, rows: Row[]): Promise<Row[]> {
  if (rows.length === 0) return rows
  let charged: Set<string> | null = null
  try {
    charged = await chargedRowIds(client, rows)
  } catch (error) {
    console.error('[queue-charge] ledger read threw:', error instanceof Error ? error.message : error)
  }
  if (!charged) {
    console.error(`[queue-charge] ledger could not be read; ${rows.length} queued videos wait for the next run`)
    return []
  }
  const admitted: Row[] = []
  for (const row of rows) {
    if (charged.has(row.id)) admitted.push(row)
    else await holdRow(client, row)
  }
  return admitted
}
