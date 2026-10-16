/**
 * ENG-1131 — a story that failed because its article could not be opened is replaced by a backup
 * that WAITS for a person's Approve (Andre, 7 Oct).
 *
 * berita ks lost three of five pieces on 7 Oct to one website that blocks every reader, and the card
 * had five unused backups. A client should not end a day with nothing made because one site said no.
 * But nobody chose the backup, so it never posts on its own: it goes on the card exactly as a
 * refreshed story does (`refresh_awaiting_approval`, no posting time), and is made only after
 * Approve — the same Approve / Skip, slot and silence rules (ENG-1072). `material.replaces_unreadable`
 * is what tells the card to say "replaces …" instead of "new from your refresh".
 *
 * Only for a failure ABOUT the planned link: the run records every link it could not read on its own
 * turn state (`input.turnState.urls`, state `refused`, the "I could not read" refusal), and only a
 * refused link that is one of the pick's planned sources counts. An outage, a format mismatch or a
 * writer that declined is not a reason to swap. A replacement that fails is not replaced again.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { notifyRoutine } from '@/lib/editorial/notify'
import { ITEM_COLUMNS, hasRefusedOutlet, recordEvent } from '@/lib/editorial/plan-store'
import { localDateFor } from '@/lib/editorial/time'
import { HELD_REASONS, needsFinishedVideoApproval } from '@/lib/editorial/types'
import type { DailyPlanItemRow } from '@/types/database'

import type { SweepContext, SweepItem } from './sweep-context'

/** The refusal sentence every unreadable pinned link carries (`describePinnedReadFailure`). */
const UNREADABLE_REFUSAL = /I could not read (?:this link|these links)/
/**
 * One line per link that failed: `- <url> — <why>`. A research call that fails marks EVERY link it
 * was given as refused with the same text, read ones included (review of PR 1488), so the failing
 * links are taken from these lines, never from which entry comes first.
 */
const FAILED_LINK_LINE = /^- (\S+) — (.*)$/gm
/**
 * Reasons that are not about the page (`PINNED_FAILURE_MESSAGES` in research-topic.ts): the shared
 * reading allowance ran out ("the page itself is fine"), or a reader ran out of time. A swap waits
 * for Approve either way, but a story whose page is fine is not replaced.
 */
const PASSING_FAILURE = /ran out of reading allowance|did not respond in time|did not finish in time/i

export interface ReplacesUnreadable {
  item_id: string
  headline: string
  url: string
  at: string
}

export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return null
  }
}

/** The same link, compared without `www.`, query, fragment or a trailing slash. */
function linkKey(url: string): string | null {
  try {
    const u = new URL(url)
    return `${u.hostname.toLowerCase().replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}`
  } catch {
    return null
  }
}

function plannedUrls(item: DailyPlanItemRow): string[] {
  const sources = Array.isArray(item.sources) ? (item.sources as { url?: unknown }[]) : []
  return sources.map((source) => source?.url).filter((url): url is string => typeof url === 'string' && url.length > 0)
}

/**
 * The pick's planned sources the run could not read, or [] when the failure was about something
 * else. Read lazily, on a failure only: `input` carries the whole turn state.
 */
export async function unreadablePlannedSources(
  service: SupabaseClient,
  item: DailyPlanItemRow,
  taskId: string,
): Promise<string[]> {
  const planned = new Map(plannedUrls(item).map((url) => [linkKey(url), url] as const))
  if (planned.size === 0) return []
  const { data, error } = await service.from('agent_tasks').select('input').eq('id', taskId).maybeSingle()
  if (error || !data) return []
  const urls = (data as { input?: { turnState?: { urls?: { urls?: unknown } } } }).input?.turnState?.urls?.urls
  if (!Array.isArray(urls)) return []
  const failed = new Set<string>()
  for (const entry of urls as { state?: unknown; detail?: unknown }[]) {
    if (entry?.state !== 'refused' || typeof entry.detail !== 'string' || !UNREADABLE_REFUSAL.test(entry.detail)) continue
    for (const [, url, why] of entry.detail.matchAll(FAILED_LINK_LINE)) {
      if (PASSING_FAILURE.test(why)) continue
      const match = planned.get(linkKey(url))
      if (match) failed.add(match)
    }
  }
  return [...failed]
}

/**
 * A backup that may replace the failed pick: never made, swapped in, used or set aside by a refresh;
 * not from a blocked site; not behind a website the owner refused (Approve would refuse it); not a
 * video (its prepared video belongs to the backup's own row, so the new row would have none to watch).
 */
export function replacementCandidate(items: readonly DailyPlanItemRow[], blockedHosts: ReadonlySet<string>): DailyPlanItemRow | null {
  return [...items]
    .filter((item) =>
      item.kind === 'backup'
      && !item.content_output_id
      && !item.agent_task_id
      && !item.swapped_from_item_id
      && !(item.material as { used_as_replacement_for?: unknown } | null)?.used_as_replacement_for
      // A backup a refresh replaced was set aside on purpose; it does not come back this way.
      && !(item.material as { replaced_by_refresh_at?: unknown } | null)?.replaced_by_refresh_at
      && !hasRefusedOutlet(item)
      && !needsFinishedVideoApproval(item.format)
      && !plannedUrls(item).some((url) => blockedHosts.has(hostOf(url) ?? '')),
    )
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0] ?? null
}

/**
 * After a pick failed on an unreadable source: put the first usable backup on the card, waiting for
 * Approve. Returns the new item, or null when nothing was swapped. Never throws — a swap that cannot
 * be made leaves the failure exactly as it was.
 */
export async function replaceUnreadablePick(
  ctx: SweepContext,
  entry: SweepItem,
  taskId: string,
  /** The pick's unreadable planned links when the caller already read them (ENG-1357). */
  knownUnreadable?: readonly string[],
): Promise<DailyPlanItemRow | null> {
  const { item: failed, plan, routine } = entry
  try {
    if (failed.kind !== 'pick' || (failed.material as { replaces_unreadable?: unknown } | null)?.replaces_unreadable) return null
    if (plan.status === 'cancelled' || plan.status === 'planning') return null
    // Approve only works on today's card: a swap onto a day that has ended would be a dead end.
    if (localDateFor(routine, ctx.now) !== plan.plan_date) return null
    const failedUrls = knownUnreadable ? [...knownUnreadable] : await unreadablePlannedSources(ctx.service, failed, taskId)
    if (failedUrls.length === 0) return null
    const url = failedUrls[0]

    const { data: rows, error } = await ctx.service.from('daily_plan_items').select(ITEM_COLUMNS).eq('plan_id', plan.id)
    if (error) throw new Error(error.message)
    const items = (rows ?? []) as unknown as DailyPlanItemRow[]
    const blockedHosts = new Set(failedUrls.map(hostOf).filter((host): host is string => Boolean(host)))
    const backup = replacementCandidate(items, blockedHosts)
    if (!backup) return null

    // Claim the backup first, so two failures in one sweep can never both take it.
    const claimedMaterial = { ...((backup.material ?? {}) as Record<string, unknown>), used_as_replacement_for: failed.id }
    const { data: claimed, error: claimError } = await ctx.service
      .from('daily_plan_items')
      .update({ material: claimedMaterial })
      .eq('id', backup.id)
      .eq('updated_at', backup.updated_at)
      .select('id')
      .maybeSingle()
    if (claimError || !claimed) return null

    const position = Math.max(0, ...items.map((item) => item.position ?? 0)) + 1
    const replaces: ReplacesUnreadable = { item_id: failed.id, headline: failed.headline, url, at: ctx.now.toISOString() }
    const { data: inserted, error: insertError } = await ctx.service
      .from('daily_plan_items')
      .insert({
        plan_id: plan.id,
        client_workspace_id: plan.client_workspace_id,
        kind: 'pick',
        position,
        headline: backup.headline,
        angle: backup.angle ?? null,
        bucket: backup.bucket ?? null,
        format: backup.format ?? failed.format ?? null,
        slide_count: backup.slide_count ?? null,
        // Given at Approve, as a refreshed story's is: a time chosen now may have passed by then.
        slot_time: null,
        slot_at: null,
        sources: backup.sources ?? [],
        reason: backup.reason,
        scores: backup.scores ?? null,
        risk_flag: backup.risk_flag ?? false,
        risk_note: backup.risk_note ?? null,
        material: { ...((backup.material ?? {}) as Record<string, unknown>), replaces_unreadable: replaces, from_backup_id: backup.id },
        execution_status: 'held',
        held_reason: HELD_REASONS.refreshAwaitingApproval,
      })
      .select(ITEM_COLUMNS)
      .single()
    if (insertError || !inserted) {
      // Release the claim, so a later failure can still use this backup.
      await ctx.service.from('daily_plan_items').update({ material: backup.material ?? {} }).eq('id', backup.id)
      throw new Error(insertError?.message ?? 'no row returned')
    }

    await recordEvent(ctx.service, {
      planId: plan.id,
      itemId: (inserted as { id: string }).id,
      workspaceId: plan.client_workspace_id,
      eventType: 'replacement_proposed',
      actorKind: 'system',
      payload: { replaces: failed.id, failed_headline: failed.headline, unreadable_url: url, backup_id: backup.id, headline: backup.headline },
    })
    await notifyRoutine(ctx.service, {
      ownerUserId: routine.owner_user_id,
      type: 'system',
      title: 'A backup is waiting for your Approve',
      message: `“${failed.headline}” couldn’t be made: its article couldn’t be opened. `
        + `“${backup.headline}” can replace it. It is made only if you approve it on Today.`,
      href: `/w/${plan.client_workspace_id}/today`,
      planId: plan.id,
    })
    return inserted as unknown as DailyPlanItemRow
  } catch (err) {
    console.error('[editorial-sweep] replacing an unreadable pick failed', {
      itemId: failed.id,
      error: err instanceof Error ? err.message : String(err),
    })
    return null
  }
}
