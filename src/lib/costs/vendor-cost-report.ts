import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'

import { GRAPHIC_SPEC_NAME } from '@/lib/content/format-intent'
import { CAROUSEL_FORMATS } from '@/lib/wizard/format-config'

/**
 * ENG-1141 — the staff cost report: what each action really cost us, median and 90th percentile,
 * over a window. The maths runs in `staff_vendor_cost_report` (one SQL pass, so no 1,000-row page
 * of PostgREST can clip it); this file names the inputs and shapes the rows.
 *
 * ENG-1609 — what is deliberately NOT tied to an action (no run or plan item on its row), so it
 * shows only under `vendor_call`, never in a piece / morning / research figure: background
 * overhead that serves a workspace or the whole platform rather than one piece. Chiefly
 * `chat.preference-distill` (habit learning from chats; it names its workspace), the shared feed's
 * `classify.article-topics` and `embed.feed-articles` (no workspace at all), and the learning that
 * runs after a rejection (`learning.propose-rule`, `learning.lesson-rewrite*`), not inside a piece.
 *
 * ENG-1806 — one exception: a reel's vendor calls are made before its run exists (the run is written
 * with its content output at the end), so a row with no run that the reel lists in
 * `editorial_reels.cost_refs` counts toward that reel's piece (`video`).
 */

/** The windows the report offers, in days. */
export const COST_REPORT_WINDOWS = [1, 7, 30, 90] as const
export const DEFAULT_COST_REPORT_DAYS = 7

/** An account read is one Apify run of these. */
export const ACCOUNT_READ_OPERATIONS = ['instagram_account_posts', 'tiktok_account_posts'] as const

export type CostReportAction = 'piece' | 'morning_run' | 'research_search' | 'account_read' | 'vendor_call'

export interface CostReportRow {
  action: CostReportAction
  label: string
  actions: number
  medianUsd: number
  p90Usd: number
  totalUsd: number
}

export function costReportDays(raw: string | string[] | undefined): number {
  const value = Number(Array.isArray(raw) ? raw[0] : raw)
  return (COST_REPORT_WINDOWS as readonly number[]).includes(value) ? value : DEFAULT_COST_REPORT_DAYS
}

export async function loadVendorCostReport(
  service: SupabaseClient,
  days: number,
  now: Date = new Date(),
): Promise<CostReportRow[]> {
  const { data, error } = await service.rpc('staff_vendor_cost_report', {
    p_since: new Date(now.getTime() - days * 86_400_000).toISOString(),
    p_until: now.toISOString(),
    p_carousel_specs: CAROUSEL_FORMATS,
    p_graphic_spec: GRAPHIC_SPEC_NAME,
    p_account_read_operations: [...ACCOUNT_READ_OPERATIONS],
  })
  if (error) throw new Error(`cost report read failed: ${error.message}`)
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    action: row.action as CostReportAction,
    label: String(row.label ?? ''),
    actions: Number(row.actions ?? 0),
    medianUsd: Number(row.median_usd ?? 0),
    p90Usd: Number(row.p90_usd ?? 0),
    totalUsd: Number(row.total_usd ?? 0),
  }))
}
