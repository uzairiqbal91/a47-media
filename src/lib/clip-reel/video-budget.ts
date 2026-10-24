/**
 * ENG-1041 — the per-client-per-day video cap (Andre, 5 Oct: $2; ENG-1617, 23 Oct: $2.50, so the wider
 * clean-copy hunt does not crowd out videos), enforced from RECORDED costs.
 *
 * Every video's row names the ledger entries it caused (`editorial_reels.cost_refs`: the Apify
 * download run, the watch and copy calls, the compose time). The day's spend is the ledger's own
 * figure for those entries — never the figure the code saw during the call, which Phase 0 measured
 * LOW (an Instagram download showed $0.001 at the call and $0.0033 in the ledger).
 *
 * A cost that is not (yet) in the ledger is counted at what the call reported; a cost nobody could
 * read at all (a call that timed out) is counted at {@link UNKNOWN_CALL_ESTIMATE_USD}, so an unknown
 * is never a zero. "Per day" is the client's own day: the plans' `plan_date`.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export const VIDEO_DAILY_CAP_USD = 2.5
/** Above the worst whole video Phase 0 measured ($0.016), for one call whose cost is unknown. */
export const UNKNOWN_CALL_ESTIMATE_USD = 0.05

export interface VideoSpend {
  totalUsd: number
  fromLedgerUsd: number
  reportedUsd: number
  unknownCalls: number
}

/** ENG-1032 review — the calls that CHOOSE a morning's videos belong to its video spend too. */
/** ENG-1197 — a slideshow the morning offered (and a person accepted): it counts toward the day's cap. */
export const MORNING_SLIDESHOW_OPERATION = 'morning_slideshow_compose'

/** ENG-1198 — a video carousel the morning offered (a person accepted): it counts toward the day's cap. */
export const MORNING_VIDEO_CAROUSEL_OPERATION = 'morning_video_carousel_compose'

export const VIDEO_CHOICE_OPERATIONS = ['reel_pick', 'reel_candidate_screen', 'reel_choose', 'reel_search', MORNING_SLIDESHOW_OPERATION, MORNING_VIDEO_CAROUSEL_OPERATION] as const

export async function videoSpendForDay(
  service: SupabaseClient,
  workspaceId: string,
  planDate: string,
  now: Date = new Date(),
): Promise<VideoSpend> {
  // ENG-1171 — a reel and the candidate it was made from each name only the costs THEY caused (a
  // reel never copies its candidate's), so the two sets are added, never double-counted.
  // ENG-1181 — a chat reel has no plan date, so it never counts here (chat reels are charged to the
  // client's usage instead, Andre 9 Oct); its paid steps never use the morning's ledger operations.
  const [reels, candidates] = await Promise.all(['editorial_reels', 'editorial_video_candidates'].map((table) => service
    .from(table)
    .select('cost_refs')
    .eq('client_workspace_id', workspaceId)
    .eq('plan_date', planDate)))
  for (const { error } of [reels, candidates]) if (error) throw new Error(`video spend read failed: ${error.message}`)
  const refs = ([...(reels.data ?? []), ...(candidates.data ?? [])] as Array<{ cost_refs: Array<{ provider: string; external_id: string | null; cost_usd: number | null }> | null }>)
    .flatMap((row) => row.cost_refs ?? [])

  const keyed = refs.filter((ref) => ref.external_id)
  const ledger = new Map<string, number>()
  for (const provider of new Set(keyed.map((ref) => ref.provider))) {
    const ids = keyed.filter((ref) => ref.provider === provider).map((ref) => ref.external_id as string)
    const { data: rows, error: ledgerError } = await service
      .from('workspace_cost_ledger')
      .select('external_id, cost_usd')
      .eq('provider', provider)
      .in('external_id', ids)
    if (ledgerError) throw new Error(`video spend ledger read failed: ${ledgerError.message}`)
    for (const row of (rows ?? []) as Array<{ external_id: string; cost_usd: number | string }>) {
      ledger.set(`${provider}:${row.external_id}`, Number(row.cost_usd))
    }
  }

  // The choosing calls carry no reel; they are read from the ledger over the last 24 hours.
  const { data: choiceRows, error: choiceError } = await service
    .from('workspace_cost_ledger')
    .select('cost_usd')
    .eq('client_workspace_id', workspaceId)
    .in('operation', [...VIDEO_CHOICE_OPERATIONS])
    .gte('created_at', new Date(now.getTime() - 24 * 3_600_000).toISOString())
  if (choiceError) throw new Error(`video spend ledger read failed: ${choiceError.message}`)

  let fromLedgerUsd = ((choiceRows ?? []) as Array<{ cost_usd: number | string }>).reduce((sum, row) => sum + Number(row.cost_usd), 0)
  let reportedUsd = 0
  let unknownCalls = 0
  for (const ref of refs) {
    const recorded = ref.external_id ? ledger.get(`${ref.provider}:${ref.external_id}`) : undefined
    if (recorded !== undefined) fromLedgerUsd += recorded
    else if (typeof ref.cost_usd === 'number') reportedUsd += ref.cost_usd
    else unknownCalls += 1
  }
  return {
    totalUsd: fromLedgerUsd + reportedUsd + unknownCalls * UNKNOWN_CALL_ESTIMATE_USD,
    fromLedgerUsd,
    reportedUsd,
    unknownCalls,
  }
}

export function overVideoBudget(spend: Pick<VideoSpend, 'totalUsd'>): boolean {
  return spend.totalUsd >= VIDEO_DAILY_CAP_USD
}
