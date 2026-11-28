'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'

import { BottomSheet } from '@/components/dashboard/BottomSheet'
import { useViewport } from '@/hooks/useIsPhoneViewport'
import type { DailyPlanItemRow } from '@/types/database'

import { TodayPickCard, type PickDecision } from './TodayPickCard'
import { TodaySwapSheet } from './TodaySwapSheet'
import { TodaySwapInline } from './TodaySwapInline'
import { storyPicture } from './story-picture'
import { TodayWeeklyReview } from './TodayWeeklyReview'
import { TODAY_DATE_PARAM, todayHref, todaySetupHref } from './today-date-param'
import { TodaySources } from './TodaySources'
import {
  PASSED_OVER_CAVEAT,
  planDateHeading,
  pickApprovalLine,
  takenBackLine,
  planDateShort,
  rejectionGateLabel,
  countThinRun,
  SOURCE_LABELS,
  shortTime,
  THIN_RUN_BEFORE_WARNING,
  readAudienceRegion,
  readUnverifiedSocialCount,
  statusLine,
  countHeldForNoApproval,
  feedsFallbackNote,
  clockAt,
  refreshButtonState,
  refreshNote,
} from './today-copy'
import { readThinReason } from '@/lib/editorial/morning-pack'
import { HELD_REASONS, resolveDeadlineSilenceAction } from '@/lib/editorial/types'
import { plainReason } from '@/lib/editorial/plain-reason'
import { useTodayPlan } from './useTodayPlan'
import { TodayResearchReceipt } from './TodayResearchReceipt'
import { TodayUnreportedStories } from './TodayUnreportedStories'
import { TodayVideoHuntNote } from './TodayVideoHuntNote'

/** ENG-1503 — the item statuses whose video can still be changed (`video-review.ts`'s OPEN_STATUSES). */
const VIDEO_CHANGEABLE = new Set(['pending', 'queued', 'held'])
import { MAX_BACKUPS } from '@/lib/editorial/types'

/**
 * ENG-533 (ENG-529 U3) — the morning card: `/w/[workspaceId]/today`.
 *
 * ─── The shape, and where it comes from ───
 *
 * Tiimo's Today screen for the date header and the week strip; Apple Fitness's grouped cards with
 * ONE sticky primary button for the picks and the Confirm; Future Pro's selectable alternatives for
 * the swap sheet; and the leads panel in `ChatMessage.tsx` for the always-on caveat above the
 * passed-over list.
 *
 * ─── Three empties are three screens ───
 *
 * "Nothing worth posting today", "your feeds could not be read" and "you have no routine yet" are
 * different facts and each gets its own screen with its own next action. This is the scan panel's
 * lesson at page scale: collapsing a read failure into "nothing found" asserts something about the
 * world that nobody established, and here it would also hide the one thing the client could fix.
 *
 * ─── One Confirm, in a sticky bar ───
 *
 * `PhoneDecisionBar`'s positioning rules: `fixed`, `above-mobile-nav-flush` on a phone so it sits
 * on top of the tab bar rather than a strip above it, and NO `safe-bottom-inset` (the tab bar is
 * the element flush with the screen edge and it carries the inset — adding it here counts the safe
 * area twice). On desktop the same bar is sticky at the bottom of the scroll column.
 *
 * ─── Never `null` on desktop ───
 *
 * The workspace layout's page column is `empty:hidden`, so a page that returns null collapses the
 * column and the chat panel silently takes the whole width. The unresolved-viewport frame therefore
 * renders a `hidden lg:block` spacer rather than nothing.
 */

const DECISIONS_LOCKED = 'Today’s plan is already locked in.'

/**
 * The clearance used until the bar has been measured, and where `ResizeObserver` does not exist.
 *
 * 160px, not 96: the measured band on a 390×844 iPhone is ~153px (an 89px two-line bar sitting 64px
 * up from the bottom edge on `above-mobile-nav-flush`). The first value shipped here was 96 and it
 * trapped the pause switch under the bar with no way to scroll it out — over-reserving costs a
 * little scroll, under-reserving costs a control.
 */
export const FALLBACK_CLEARANCE_PX = 160

/** ENG-1072 — when a refresh replaced this story, or null. */
function replacedAt(item: DailyPlanItemRow): string | null {
  const at = (item.material as { replaced_by_refresh_at?: unknown } | null)?.replaced_by_refresh_at
  return typeof at === 'string' ? at : null
}

/** ENG-1072 — a refreshed story a person has approved. */
function approvedAfterRefresh(item: DailyPlanItemRow): boolean {
  return Boolean((item.material as { approved_after_refresh_at?: unknown } | null)?.approved_after_refresh_at)
}

/** ENG-1072 — a story a refresh brought in that waits for a person's Approve. */
function awaitsRefreshApproval(item: DailyPlanItemRow): boolean {
  return item.execution_status === 'held' && item.held_reason === HELD_REASONS.refreshAwaitingApproval
}

/** ENG-1131 — the headline a waiting backup replaces (its article could not be opened), or null. */
function replacesHeadline(item: DailyPlanItemRow): string | null {
  const replaces = (item.material as { replaces_unreadable?: { headline?: unknown } } | null)?.replaces_unreadable
  return typeof replaces?.headline === 'string' ? replaces.headline : null
}

export function TodayCard({
  workspaceId,
  date,
  reviewWeek = null,
}: {
  workspaceId: string
  /** `null` is the live card; a `YYYY-MM-DD` is a past one, which is read-only. */
  date: string | null
  /**
   * ENG-539 — the `?review=` week the weekly-review section opens at, or `null` for the latest.
   *
   * It reaches the section unchanged. The `weekly_review_ready` notification links here with a
   * week, and a link whose destination never reads it is a button that has never done anything —
   * `?prompt=first-piece`'s lesson, which is why `today-review-param-has-a-reader.test.ts` asserts
   * this exact hand-off.
   */
  reviewWeek?: string | null
}) {
  const { isPhone, isResolved } = useViewport()
  const { view, loading, error, refresh } = useTodayPlan(workspaceId, date)

  const [busyItemId, setBusyItemId] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  /**
   * What a successful action DID, when that is not obvious from the card afterwards.
   *
   * Separate from `refusal` on purpose: a pause that leaves one piece publishing is not an error,
   * and rendering it in the destructive banner would teach a client to read a correct outcome as a
   * fault. Cleared by the next action, like the refusal is.
   */
  const [notice, setNotice] = useState<string | null>(null)
  const [swapFor, setSwapFor] = useState<string | null>(null)
  const [refreshBusy, setRefreshBusy] = useState(false)
  const [pauseOpen, setPauseOpen] = useState(false)
  const [pauseReason, setPauseReason] = useState('')
  const [pauseBusy, setPauseBusy] = useState(false)

  /**
   * How much of the page the fixed bar covers, measured rather than assumed.
   *
   * `FALLBACK_CLEARANCE_PX` is only the pre-measurement and no-ResizeObserver value; the effect
   * below replaces it with the real band on the first frame the bar exists. It is deliberately
   * generous — under-reserving traps the last control, over-reserving costs a little scroll.
   */
  const barRef = useRef<HTMLDivElement | null>(null)
  const [occludedPx, setOccludedPx] = useState(FALLBACK_CLEARANCE_PX)

  const items = view?.today?.items ?? []
  const plan = view?.today?.plan ?? null
  const routine = view?.routine ?? null

  // ENG-1072 — a story a refresh replaced keeps its kind in the record; on the card it moves to its
  // own short list, labelled with the refresh's time, rather than standing among today's picks.
  const replaced = useMemo(() => items.filter(replacedAt), [items])
  const picks = useMemo(() => items.filter((item) => item.kind === 'pick' && !replacedAt(item)), [items])
  const backups = useMemo(() => items.filter((item) => item.kind === 'backup' && !replacedAt(item)), [items])
  const rejected = useMemo(() => items.filter((item) => item.kind === 'rejected'), [items])
  const parked = useMemo(() => items.filter((item) => item.kind === 'parked'), [items])
  const byId = useMemo(() => new Map(items.map((item) => [item.id, item])), [items])
  const rejectedItemIds = useMemo(() => new Set(view?.today?.rejectedItemIds ?? []), [view?.today?.rejectedItemIds])
  // ENG-642 — the region this plan was judged under. Off the plan, not the routine.
  const planRegion = readAudienceRegion(plan?.context)

  /** Which pick holds each backup, for the swap sheet's "already standing in for…" line. */
  const picksByBackupId = useMemo(() => {
    const map = new Map<string, string>()
    for (const backup of backups) {
      if (!backup.swapped_from_item_id) continue
      const pick = byId.get(backup.swapped_from_item_id)
      if (pick) map.set(backup.id, pick.headline)
    }
    return map
  }, [backups, byId])

  const heldOnSilence = useMemo(
    () => new Set(view?.preview?.heldItemIds ?? []),
    [view?.preview?.heldItemIds],
  )

  // ANSWERABLE means "the plan is proposed AND this is the live card AND the routine is running".
  // A past card is read-only, and a paused routine's card must not offer decisions it will not act
  // on — a control that does nothing is worse than one that is not there.
  const answerable =
    !view?.historical && plan?.status === 'proposed' && routine?.status === 'active'

  const deadline = routine ? shortTime(routine.deadline_time) : null

  const post = useCallback(
    async (
      url: string,
      body?: unknown,
      init?: RequestInit,
      // The success body, for the one route that has something to tell the client rather than only
      // something to do. Optional so no other caller has to care.
    ): Promise<{ ok: boolean; error?: string; conflict?: boolean; data?: Record<string, unknown> }> => {
      try {
        const res = await fetch(url, {
          method: 'POST',
          ...(body === undefined
            ? {}
            : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
          ...init,
        })
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string }
          // A 409 is not a failure of the client's tap; it means the day moved on. Re-reading is the
          // only honest response — a retry would ask the server to do something it has refused for a
          // reason that has not gone away.
          if (res.status === 409) {
            await refresh()
            // ENG-1006 — the day LOCKED (the two routes' own codes) is not the person's failure;
            // a taken backup is, and keeps the red banner.
            const locked = data.code === 'not_proposed' || data.code === 'plan_not_proposed'
            return { ok: false, conflict: locked, error: data.error || 'That did not go through.' }
          }
          return { ok: false, error: data.error || 'That did not go through.' }
        }
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
        await refresh()
        return { ok: true, data }
      } catch {
        return { ok: false, error: 'Could not reach the server. Check your connection.' }
      }
    },
    [refresh],
  )

  /**
   * ENG-1006 — a lock 409 means the day was locked before the tap landed (usually the deadline
   * approved it). `post` has already re-read the card, so the header now says how it was approved; the
   * sentence goes in the neutral notice, not the red banner, because nothing the person did failed.
   */
  const showRefusal = useCallback((result: { error?: string; conflict?: boolean }) => {
    if (result.conflict) setNotice(result.error ?? null)
    else setRefusal(result.error ?? null)
  }, [])

  const decide = useCallback(
    async (item: DailyPlanItemRow, decision: PickDecision, swappedWithItemId?: string) => {
      if (!plan) return { ok: false, error: DECISIONS_LOCKED }
      setBusyItemId(item.id)
      setRefusal(null)
      setNotice(null)
      const result = await post(`/api/w/${workspaceId}/today/decide`, {
        planId: plan.id,
        itemId: item.id,
        decision,
        swappedWithItemId: swappedWithItemId ?? null,
      })
      setBusyItemId(null)
      if (!result.ok) showRefusal(result)
      return result
    },
    [plan, post, showRefusal, workspaceId],
  )

  /** One swap, from the phone's sheet or the desk's inline list (ENG-1486). */
  const swapIn = useCallback(
    async (pick: DailyPlanItemRow, backupId: string): Promise<{ ok: boolean; error?: string }> => {
      const result = await decide(pick, 'swap', backupId)
      // ENG-1006 — the day locked under the open swap. The card behind has already re-read and
      // says how; a swap list left open would offer swaps that can only fail again.
      if (result.conflict) {
        setSwapFor(null)
        return { ok: true }
      }
      return result
    },
    [decide],
  )

  /** ENG-1072 — start a refresh. The card then shows "Refreshing…" from the plan row until it lands. */
  const startRefresh = useCallback(async () => {
    setRefreshBusy(true)
    setRefusal(null)
    setNotice(null)
    const result = await post(`/api/w/${workspaceId}/today/refresh`)
    setRefreshBusy(false)
    if (!result.ok) showRefusal(result)
  }, [post, showRefusal, workspaceId])

  const approveRefreshed = useCallback(
    async (item: DailyPlanItemRow) => {
      setBusyItemId(item.id)
      setRefusal(null)
      setNotice(null)
      const result = await post(`/api/w/${workspaceId}/today/items/${item.id}/approve`)
      setBusyItemId(null)
      if (!result.ok) showRefusal(result)
      else if (result.data && result.data.slotAt === null && result.data.waitingFor === 'nothing') {
        setNotice('Approved. No posting time is left today, so it will be made and wait in the Content Library for you to post.')
      }
    },
    [post, showRefusal, workspaceId],
  )

  const confirm = useCallback(async () => {
    if (!plan) return
    setConfirming(true)
    setRefusal(null)
    setNotice(null)
    const result = await post(`/api/w/${workspaceId}/today/confirm`, { planId: plan.id })
    setConfirming(false)
    if (!result.ok) showRefusal(result)
  }, [plan, post, showRefusal, workspaceId])

  const supplyFootage = useCallback(
    async (itemId: string, input: { clipUrl?: string; file?: File; ownerHandle?: string }) => {
      const url = `/api/w/${workspaceId}/today/items/${itemId}/footage`
      if (input.file) {
        const form = new FormData()
        form.append('file', input.file)
        // The upload arm carries the handle too, and needs it MORE than the paste does: a file names
        // nobody, and a clip we cannot credit is a clip we may not use (D15).
        if (input.ownerHandle) form.append('ownerHandle', input.ownerHandle)
        return post(url, undefined, { body: form })
      }
      return post(url, {
        clipUrl: input.clipUrl,
        ...(input.ownerHandle ? { ownerHandle: input.ownerHandle } : {}),
      })
    },
    [post, workspaceId],
  )

  /**
   * Publish the real occluded band while the bar is on screen.
   *
   * `innerHeight - top` rather than the bar's own height: the bar is lifted off the bottom edge by
   * the tab bar and the home indicator, and that lift is part of what the page cannot scroll into.
   * Re-measured on resize because the bar has taller states — a refusal above it, a wrapped
   * deadline sentence at 320px — and a number captured once would be wrong in exactly those.
   */
  useEffect(() => {
    const el = barRef.current
    if (!isPhone || !el) return
    const measure = () => {
      const { top } = el.getBoundingClientRect()
      const band = Math.round(window.innerHeight - top)
      if (band > 0) setOccludedPx(band)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
    // `view` is in the deps because the bar only exists once a proposed plan has loaded, and its
    // height changes with the status sentence underneath the button.
  }, [isPhone, view])

  /**
   * ENG-1486 (layout A) — each story's picture, asked for once per plan rather than on every poll:
   * finding one can mean reading a publisher's page, and the card must not wait on that. A story
   * whose picture has not arrived (or has none) is simply laid out without one.
   */
  const [pictures, setPictures] = useState<Record<string, string | null>>({})
  const pictureKey = view?.today?.plan?.id ?? null
  useEffect(() => {
    if (!pictureKey) return
    const controller = new AbortController()
    const query = date ? `?${TODAY_DATE_PARAM}=${encodeURIComponent(date)}` : ''
    fetch(`/api/w/${workspaceId}/today/pictures${query}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : { pictures: {} }))
      .then((data: { pictures?: Record<string, string | null> }) => setPictures(data.pictures ?? {}))
      .catch(() => {})
    return () => controller.abort()
  }, [workspaceId, date, pictureKey])

  /** ENG-1486 — minutes left to the 11:00 deadline, ticking while the card is open. */
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])

  const setPaused = useCallback(
    async (paused: boolean) => {
      setPauseBusy(true)
      setRefusal(null)
      setNotice(null)
      const result = await post(`/api/w/${workspaceId}/today/routine/pause`, {
        paused,
        reason: paused ? pauseReason.trim() || null : null,
      })
      setPauseBusy(false)
      if (!result.ok) setRefusal(result.error ?? null)
      else {
        setPauseOpen(false)
        setPauseReason('')
        // The route's own sentence, not a second one written here. It names the piece a pause could
        // NOT take back — already handed to Instagram — which the card cannot show any other way.
        const message = result.data?.message
        setNotice(typeof message === 'string' && message.trim() ? message : null)
      }
    },
    [pauseReason, post, workspaceId],
  )

  // The one frame before `matchMedia` has been read. A spacer, never null: the page column is
  // `empty:hidden`, so returning nothing collapses the column and the chat panel takes the width.
  if (!isResolved) return <div className="hidden lg:block" aria-hidden />

  if (loading && !view) {
    return (
      <Shell>
        <div className="flex items-center gap-2 py-16 type-label-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Loading today’s card…
        </div>
      </Shell>
    )
  }

  if (error && !view) {
    return (
      <Shell>
        <EmptyState
          title="Today’s card could not be loaded"
          body={error}
          action={
            <button
              type="button"
              onClick={() => void refresh()}
              className="inline-flex min-h-[44px] items-center rounded-lg border border-border bg-card px-4 type-label-sm"
            >
              Try again
            </button>
          }
        />
      </Shell>
    )
  }

  // ─── State 1 of 3: no routine. The setup interview is the next action. ───
  if (view && !view.routine) {
    return (
      <Shell>
        <EmptyState
          title="No newsroom set up yet"
          body="Once this client has a newsroom routine, a card lands here every morning with two to four stories, why each one, and one button to approve the day."
          action={
            <Link
              href={todaySetupHref(workspaceId)}
              className="inline-flex min-h-[44px] items-center rounded-lg bg-primary px-4 type-label-sm text-primary-foreground"
            >
              Set up my newsroom
            </Link>
          }
        />
      </Shell>
    )
  }

  if (!view || !routine) return <div className="hidden lg:block" aria-hidden />

  const heading = view.planDate ? planDateHeading(view.planDate) : ''
  const refreshNow = new Date()
  const refreshButton = refreshButtonState(plan, {
    historical: view.historical,
    routineActive: routine.status === 'active',
    viewerIsStaff: Boolean(view.viewerIsStaff),
    now: refreshNow,
  })
  const cardRefreshNote = view.historical ? null : refreshNote(plan, refreshNow)
  const status = statusLine({
    plan,
    routine,
    preview: view.preview,
    confirmedByName: view.confirmedByName,
    historical: view.historical,
    heldForNoApproval: countHeldForNoApproval(items),
    awaitingRefreshApproval: items.filter((item) => awaitsRefreshApproval(item) && !replacesHeadline(item)).length,
    awaitingReplacementApproval: items.filter((item) => awaitsRefreshApproval(item) && replacesHeadline(item)).length,
  })

  // ─── State 2 of 3: the feeds could not be read. NOT "nothing worth posting". ───
  const feedsUnreadable = Boolean(view.feedHealth?.unreadable)

  // ENG-559 — derived from the history the page already loaded, not a new read.
  // Passed today's own date so the count is CONSECUTIVE DAYS ending now, not a row walk.
  const thinRun = view.planDate ? countThinRun(view.history, view.planDate) : 0

  /**
   * Is this run actually about what the feeds COVER?
   *
   * `thin_reason` is the machine-readable field the run records "so the card can pick its screen
   * without matching on English". The warning ignored it and diagnosed "your publications do not
   * cover your beat" from `thin_day` alone — so a workspace with NO feeds enabled (`no_feeds`) was
   * told its publications were wrong, and three days of a feed outage that recovered this morning
   * sent the client to change publications when the feeds had simply been down.
   *
   * Only `nothing_worth_posting` means "we read them and none of it fit".
   */
  const thinReason = readThinReason(plan?.context)
  const thinRunIsAboutCoverage = thinReason === 'nothing_worth_posting'
  /**
   * ENG-611 — the feeds have not been OPENED yet. A first card made the moment setup is saved
   * (ENG-603) lands here for up to thirty minutes. It is a wait, not a quiet day and not a problem:
   * the screen says so and sends the client nowhere, because there is nothing for them to fix.
   */
  const feedsNotYetRead = thinReason === 'feeds_not_yet_read'

  /**
   * ENG-606 — stories the watch list found that no news source has reported.
   *
   * Read from the PLAN, like every other sentence on this screen: it is a statement about this
   * morning, and a client who adds an account at lunchtime must not find that today's card has
   * started explaining itself with this afternoon's watch list.
   *
   * `null` (a plan written before U10) collapses to 0 here on purpose — the alternative is a card
   * that hedges about a number it does not have.
   */
  const unreportedCount = readUnverifiedSocialCount(plan?.context) ?? 0

  // ENG-1486 (layout A) — on a desk, the decision sits in a rail beside the stories: how long is
  // left, what goes out when, and Confirm. The phone keeps its confirm bar. One or the other is
  // mounted, never both hidden by CSS: there is exactly one Confirm on the page.
  const railed = Boolean(answerable && plan && !isPhone)
  const silencePosts = resolveDeadlineSilenceAction(routine.deadline_silence_action) !== 'hold'
  const lineup = picks
    .filter((item) => item.decision !== 'drop')
    .map((item) => {
      const standIn = item.decision === 'swap' && item.swapped_with_item_id ? byId.get(item.swapped_with_item_id) : null
      return {
        id: item.id,
        time: shortTime(item.slot_time),
        headline: standIn?.headline ?? item.headline,
        note: heldOnSilence.has(item.id) ? 'held if nobody answers' : null,
      }
    })

  return (
    <Shell>
      <div className={railed ? 'lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-8' : undefined}>
      <div className="min-w-0">
      <header className="mb-5">
        <div className="flex items-start justify-between gap-3">
          <p className="type-eyebrow">
            {view.historical ? 'That day' : 'Today'}
          </p>
          {/* ENG-560 — the door. `todaySetupHref` had two callers before this, both inside empty
              states: "no routine yet" and "every feed is broken". So a client whose newsroom was
              working had no way back into its own settings, which is what every "I can't change
              the feeds / times / off-limits topics" report turned out to be. Rendered whenever a
              routine exists, including on a historical card — the settings are not that day's. */}
          <div className="flex shrink-0 items-start gap-2">
            {refreshButton.show && (
              <div className="flex flex-col items-end">
                <button
                  type="button"
                  data-testid="refresh-card"
                  disabled={refreshButton.disabled || refreshBusy}
                  onClick={() => void startRefresh()}
                  className="inline-flex min-h-[44px] items-center rounded-lg border border-border bg-card px-3.5 text-sm font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-50"
                >
                  {refreshBusy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
                  Refresh
                </button>
                {refreshButton.left && (
                  <span className="mt-0.5 type-micro text-muted-foreground">{refreshButton.left}</span>
                )}
              </div>
            )}
            <Link
              href={todaySetupHref(workspaceId)}
              className="inline-flex min-h-[44px] shrink-0 items-center rounded-lg border border-border bg-card px-3.5 text-sm font-semibold text-foreground transition-colors hover:bg-muted"
            >
              Routine settings
            </Link>
          </div>
        </div>
        <h1 className="type-heading-sm text-foreground lg:type-heading-md">
          {heading}
        </h1>
        <p className="mt-1 type-body-xs text-muted-foreground">{status}</p>
        {/* ENG-1498 — Asad: "I want to know exactly which is on." The deadline choice lived only in
            Routine settings, so whether silence posts was guesswork from the card. */}
        {!view.historical && routine.status === 'active' && (
          <p data-testid="auto-post-line" className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {resolveDeadlineSilenceAction(routine.deadline_silence_action) === 'hold' ? (
              <>
                <span className="font-semibold text-foreground">Auto-post is off.</span> Nothing posts until
                someone approves it.
              </>
            ) : (
              <>
                <span className="font-semibold text-foreground">Auto-post is on.</span> If nobody approves
                {deadline ? ` by ${deadline}` : ''}, today’s plan posts by itself.
              </>
            )}
          </p>
        )}
        {cardRefreshNote && (
          <p
            role="status"
            data-testid="refresh-note"
            className="mt-2 rounded-md border border-border bg-muted/40 px-3 py-2 type-caption text-foreground"
          >
            {cardRefreshNote}
          </p>
        )}
        {view.fromFallback && (
          <p className="mt-1 type-body-xs text-muted-foreground">
            This is the newest card we have. The routine’s time zone changed, so it is not filed
            under today’s date.
          </p>
        )}
      </header>

      {refusal && (
        <p
          role="alert"
          className="mb-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 type-caption text-destructive"
        >
          {refusal}
        </p>
      )}

      {notice && (
        <p
          role="status"
          className="mb-3 rounded-md border border-border bg-muted/40 px-3 py-2 type-caption text-foreground"
        >
          {notice}
        </p>
      )}

      {routine.status === 'paused' && (
        <div className="mb-3 rounded-lg border border-primary/20 bg-accent p-3">
          <p className="text-sm font-medium leading-relaxed text-primary">
            This routine is paused. Nothing is being made and nothing will publish.
          </p>
          <button
            type="button"
            disabled={pauseBusy}
            onClick={() => void setPaused(false)}
            className="mt-1.5 inline-flex min-h-[44px] items-center gap-2 type-label-sm text-foreground underline underline-offset-2 disabled:opacity-50"
          >
            {pauseBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            Start it again
          </button>
        </div>
      )}

      {/* Instagram is the only place this routine publishes (D1). Said as a banner rather than as a
          refusal at 13:00, and the destination is named as desktop-only BEFORE the tap — R2's rule. */}
      {!view.instagramConnected && (
        <div className="mb-3 rounded-lg border border-border bg-background p-3">
          <p className="type-body-xs text-muted-foreground">
            No Instagram account is connected, so nothing can publish. Everything else still runs:
            the pieces get made and wait for you.
          </p>
          <Link
            href={`/w/${workspaceId}/connectors`}
            className="mt-1.5 inline-flex min-h-[44px] items-center type-label-sm text-foreground underline underline-offset-2"
          >
            Connect Instagram{isPhone ? ' (needs a bigger screen)' : ''}
          </Link>
        </div>
      )}

      {feedsUnreadable ? (
        <EmptyState
          title="Your news feeds could not be read"
          body={
            view.feedHealth?.firstError
              ? `Every feed this client reads failed its last fetch. The first one said: ${view.feedHealth.firstError}`
              : 'Every feed this client reads failed its last fetch, so there was nothing to choose from. This is not the same as there being nothing worth posting.'
          }
          action={
            <Link
              href={todaySetupHref(workspaceId)}
              className="inline-flex min-h-[44px] items-center rounded-lg border border-border bg-card px-4 type-label-sm"
            >
              Check the feeds
            </Link>
          }
        />
      ) : null}

      {/* ─── State 3 of 3: a thin day. The run happened and found nothing. ─── */}
      {/* ENG-606 — two different days wear this state, and they had one sentence between them.
          A morning where nothing is citable AND the watch list is quiet is a genuine day off. A
          morning where nothing is citable and the client's own accounts broke eight stories is
          not, and telling them "nothing worth posting" is a claim about the world they can
          personally disprove — THR's client got exactly that over three Deadline exclusives.
          Both facts, in the order the client cares about them. */}
      {!feedsUnreadable && feedsNotYetRead && plan?.status === 'empty' && (
        <EmptyState
          title="Your news sources haven’t been read yet"
          body={
            plan.thin_day_reason?.trim()
            || 'The publications you added are waiting for their first read. The next read is within 30 minutes; tomorrow’s card will have stories in it.'
          }
        />
      )}

      {!feedsUnreadable && !feedsNotYetRead && plan?.status === 'empty' && (
        <EmptyState
          title={unreportedCount > 0 ? 'Nothing I can make today' : 'Nothing worth posting today'}
          body={
            // ENG-608 — translated again on render, for the rows written before the validator did it.
            (plainReason(plan.thin_day_reason?.trim() ||
              'The morning run read the feeds and the trending scan and found nothing that clears this client’s own tests. A day off is a real result.'))
            + (unreportedCount > 0
              ? ` Your accounts are not quiet, though: ${unreportedCount} ${
                  unreportedCount === 1 ? 'story' : 'stories'
                } nobody has reported yet.`
              : '')
          }
          action={
            thinRun >= THIN_RUN_BEFORE_WARNING ? (
              <Link
                href={todaySetupHref(workspaceId)}
                className="inline-flex min-h-[44px] items-center rounded-lg border border-border bg-card px-4 type-label-sm"
              >
                Check which publications you read
              </Link>
            ) : undefined
          }
        />
      )}

      {/* ENG-559 — the run itself already says WHY a day was thin, in the model's own words, and
          that sentence is the body above. What it cannot see is that the same thing happened
          yesterday and the day before: each morning is judged alone, so a workspace whose feeds do
          not serve its beat is told "a quiet day" every day, forever, and each one is true.
          Three in a row is the point at which the honest sentence stops being the useful one. */}
      {/* Gated on the card actually SHOWING a thin day. `view.history` is always the newest seven
          plans regardless of the date being viewed, so on a past date after three thin days the
          banner rendered above that day's picks. The sibling empty state directly above is gated on
          `plan?.status === 'empty'`; this was not. */}
      {!feedsUnreadable
        && plan?.status === 'empty'
        && thinRunIsAboutCoverage
        && thinRun >= THIN_RUN_BEFORE_WARNING && (
        <div className="mt-4 rounded-lg border border-primary/20 bg-accent p-3">
          <p className="text-sm font-semibold leading-snug text-primary">
            {thinRun} days running with nothing to post.
          </p>
          <p className="mt-1 text-sm leading-relaxed text-foreground">
            That is usually a sign the publications this newsroom reads do not cover what it writes
            about, not that the news has been quiet for {thinRun} days. Opening the settings shows
            which feeds are switched on, and lets you add one that covers this beat.
          </p>
        </div>
      )}

      {/* ENG-1025 — a morning the watch list could not lead says so, above the picks it shaped. */}
      {plan && picks.length > 0 && feedsFallbackNote(plan.context) && (
        <p className="rounded-md border border-border bg-muted/40 p-2.5 text-xs leading-relaxed text-foreground">
          {feedsFallbackNote(plan.context)}
        </p>
      )}

      {picks.length > 0 && (
        <section className="space-y-3" aria-label="Today’s picks">
          {picks.map((item) => {
            const swappedIn = item.swapped_with_item_id ? byId.get(item.swapped_with_item_id) : null
            const pieceRejected = rejectedItemIds.has(item.id)
            return (
              <TodayPickCard
                key={item.id}
                workspaceId={workspaceId}
                item={item}
                // ENG-1072 — a refreshed story is answered by Approve, then is already on its way:
                // the morning's Keep / Swap / Drop never applies to it, even on a card still open.
                answerable={Boolean(answerable) && !awaitsRefreshApproval(item) && !approvedAfterRefresh(item)}
                refreshApproval={
                  awaitsRefreshApproval(item) && !view.historical
                    ? {
                      newSince: clockAt(item.created_at, plan?.timezone ?? routine.timezone),
                      replaces: replacesHeadline(item),
                      onApprove: () => void approveRefreshed(item),
                      onSkip: () =>
                        void post(`/api/w/${workspaceId}/today/items/${item.id}/drop`).then((result) => {
                          if (!result.ok) setRefusal(result.error ?? null)
                        }),
                    }
                    : null
                }
                deadline={deadline}
                timezone={plan?.timezone ?? routine.timezone}
                region={planRegion}
                willBeHeldOnSilence={heldOnSilence.has(item.id)}
                deadlineHoldsUnapproved={
                  resolveDeadlineSilenceAction(routine.deadline_silence_action) === 'hold'
                }
                swappedInHeadline={
                  item.decision === 'swap' ? swappedIn?.headline ?? 'a backup' : null
                }
                swappedInSources={item.decision === 'swap' ? swappedIn?.sources : undefined}
                busy={busyItemId === item.id}
                onDecide={(decision) => void decide(item, decision)}
                onOpenSwap={() => setSwapFor((open) => (!isPhone && open === item.id ? null : item.id))}
                picture={storyPicture(item.sources, pictures)}
                swapOpen={!isPhone && swapFor === item.id}
                swapPanel={
                  !isPhone && swapFor === item.id ? (
                    <TodaySwapInline
                      pick={item}
                      backups={backups}
                      picksByBackupId={picksByBackupId}
                      pictures={pictures}
                      onSwap={(backupId) => swapIn(item, backupId)}
                      onClose={() => setSwapFor(null)}
                    />
                  ) : null
                }
                onSupplyFootage={(input) => supplyFootage(item.id, input)}
                reel={view.today?.reels?.[item.id] ?? null}
                clips={view.today?.videoHunt?.clips}
                slideshowOffered={view.today?.videoHunt?.slideshowOffers?.includes(item.id) ?? false}
                videoCarouselOffer={(() => {
                  const offer = view.today?.videoHunt?.videoCarouselOffers?.find((entry) => entry.itemId === item.id) ?? null
                  // ENG-1503 — a reel whose clip was swapped is not offered a carousel of the clip it no longer uses.
                  const reel = view.today?.reels?.[item.id]
                  return offer && reel && offer.candidateId && reel.candidateId !== offer.candidateId ? null : offer
                })()}
                onAcceptVideoCarousel={
                  view.historical
                    ? undefined
                    : () => post(`/api/w/${workspaceId}/today/items/${item.id}/video-carousel`).then(async (result) => {
                      if (result.ok) await refresh()
                      return { ok: result.ok, error: result.error, note: typeof result.data?.note === 'string' ? result.data.note : undefined }
                    })
                }
                onAcceptSlideshow={
                  view.historical
                    ? undefined
                    : () => post(`/api/w/${workspaceId}/today/items/${item.id}/slideshow`).then(async (result) => {
                      if (result.ok) await refresh()
                      return { ok: result.ok, error: result.error, note: typeof result.data?.note === 'string' ? result.data.note : undefined }
                    })
                }
                onVideoAction={
                  view.historical
                    ? undefined
                    : (body) => post(`/api/w/${workspaceId}/today/items/${item.id}/video`, body)
                }
                approvalLine={pieceRejected ? null : takenBackLine(item, plan?.timezone ?? routine.timezone, view.today?.takenBackByNames) ?? pickApprovalLine(item, plan, view.confirmedByName)}
                pieceRejected={pieceRejected}
                onDropAfterConfirm={() =>
                  void post(`/api/w/${workspaceId}/today/items/${item.id}/drop`).then((result) => {
                    if (!result.ok) setRefusal(result.error ?? null)
                  })
                }
                onTakeBack={view.historical ? undefined : () => {
                  setBusyItemId(item.id)
                  setRefusal(null)
                  setNotice(null)
                  void post(`/api/w/${workspaceId}/today/items/${item.id}/take-back`)
                    .then((result) => {
                      if (!result.ok) setRefusal(result.error ?? null)
                      else setNotice(result.data?.mayStillPost
                        ? 'Approval taken back, but it was already being posted by hand, so it may still go out.'
                        : 'Approval taken back. It will not post until someone approves it again.')
                    })
                    .finally(() => setBusyItemId(null))
                }}
                onReleaseHeld={view.historical ? undefined : () => {
                  setBusyItemId(item.id)
                  setRefusal(null)
                  setNotice(null)
                  void post(`/api/w/${workspaceId}/today/items/${item.id}/release`)
                    .then((result) => {
                      if (!result.ok) setRefusal(result.error ?? null)
                      else setNotice(result.data?.postsNow ? 'Approved. It posts in the next few minutes.' : 'Approved. It posts at its time.')
                    })
                    .finally(() => setBusyItemId(null))
                }}
                onTrustOutlet={(host, trusted) => {
                  // Busy while the answer saves, so a second click cannot race the first (review, 6 Oct).
                  setBusyItemId(item.id)
                  void post(`/api/w/${workspaceId}/today/outlet-trust`, { host, trusted })
                    .then((result) => {
                      if (!result.ok) setRefusal(result.error ?? null)
                    })
                    .finally(() => setBusyItemId(null))
                }}
              />
            )
          })}
        </section>
      )}

      {/* ENG-1171 — the videos are watched against the brand after the stories are chosen. */}
      {view.today?.videoHunt && (
        <TodayVideoHuntNote
          hunt={view.today.videoHunt}
          onUseForReel={(() => {
            // ENG-1503 — "use this for the reel" only when it can mean one reel: the day's single video
            // story that can still be changed. With several, each video's own picker is the way.
            if (view.historical) return undefined
            // Its video finished (or failed, to be rescued), with no change already being made.
            const open = picks.filter((item) => {
              const reel = view.today?.reels?.[item.id]
              return item.format === 'clip_reel' && VIDEO_CHANGEABLE.has(item.execution_status) && reel
                && (reel.status === 'ready' || reel.status === 'failed') && !reel.changing
            })
            if (open.length !== 1) return undefined
            const target = open[0]
            return async (candidateId: string) => {
              const result = await post(`/api/w/${workspaceId}/today/items/${target.id}/video`, { action: 'use_clip', candidateId })
              if (result.ok) await refresh()
              return { ok: result.ok, error: result.error }
            }
          })()}
        />
      )}

      {/* ENG-555 review — the ZERO case is the one this sentence exists for, and it lived inside
          `backups.length > 0` so it never rendered. A thin morning shows picks, then "Passed over",
          and no explanation for the missing swap list: exactly the "the agent only bothered"
          reading the sentence was written to prevent. */}
      {answerable && backups.length === 0 && picks.length > 0 && (
        <p className="mt-5 text-xs leading-relaxed text-muted-foreground">
          No story cleared the bar for a swap today. The ones that failed a check are in “Passed
          over” below, with the reason.
        </p>
      )}

      {/* ENG-556 — what the run actually read this morning.
          Andre had to ask why there was no Instagram research, and the answer existed only in a
          code comment. Three of the seven complaints in this round were "why did it do that?", and
          every answer was already in the system. Collapsed by default: it is the reason BEHIND the
          card, not the card. */}
      {/* ENG-606 (U10) — stories the watch list has that nobody has reported.
          ABOVE the receipt and above the backups, because it is the day's news rather than the
          day's reasoning: a client scanning the card should meet it before "what we looked at".
          Below the pieces, because nothing here can be made and the makeable work comes first. */}
      {plan && (
        <TodayUnreportedStories
          context={plan.context}
          /* Read-only on a past card, like every other control here: a settled day is not one a
             client should still be editing. */
          onDismiss={
            view.historical
              ? undefined
              : async (story) => {
                  const res = await post(`/api/w/${workspaceId}/today/watch-list/dismiss`, {
                    postUrl: story.postUrl,
                    title: story.title,
                  })
                  if (!res.ok) {
                    setRefusal(res.error ?? 'I could not put that aside just now.')
                    // Rethrown so the section puts the row back rather than leaving the client
                    // believing a decision was recorded that never was.
                    throw new Error(res.error ?? 'dismiss failed')
                  }
                  await refresh()
                }
          }
        />
      )}

      {plan && <TodayResearchReceipt context={plan.context} pickCount={picks.length} />}

      {backups.length > 0 && (
        <section className="mt-5" aria-label="Backups">
          <h2 className="type-micro uppercase text-muted-foreground">
            Already researched: swap any of these in
          </h2>
          {/* ENG-555. The run aims for MAX_BACKUPS and offers fewer when fewer stories cleared the
              gates, so a short list is a RESULT rather than an omission — and saying so is what
              stops it reading as "the agent only bothered with two". Never shown at the target,
              where the count speaks for itself. */}
          {/* `answerable`, not a second weaker liveness test. The first version read
              `plan?.status === 'proposed'` alone, which drops the historical and paused clauses —
              so a paused routine offered no swap controls while still saying "today", and a past
              date said "today" about itself. */}
          {backups.length < MAX_BACKUPS && answerable && (
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {backups.length === 1
                ? 'One story cleared the bar for a swap today.'
                : `${backups.length} stories cleared the bar for a swap today.`}{' '}
              The ones that failed a check are in “Passed over” below, with the reason.
            </p>
          )}
          <ul className="mt-2 space-y-2">
            {backups.map((backup) => (
              <li key={backup.id} className="rounded-lg border border-border bg-card p-3">
                <p className="type-title-md text-foreground">
                  {backup.headline}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  Because: {backup.reason}
                </p>
                {/* ENG-554 — a backup is a story a client may put out INSTEAD of a pick, so the
                    one thing they need before swapping is where it came from. The data was always
                    here; only the picks rendered it. */}
                {/* ENG-554 — "Read it", matching the swap sheet. A backup is not being made, so
                    calling its link a source of something we are not producing describes the wrong
                    act — and the same row appears in both places, so one story was being described
                    two ways. */}
                {/* ENG-1504 — a backup standing in for a pick IS being made: its links are its sources, as the pick card says. */}
                <TodaySources sources={backup.sources} label={backup.swapped_from_item_id ? SOURCE_LABELS.making : SOURCE_LABELS.notMaking} />
                {backup.swapped_from_item_id && (
                  <p className="mt-1 type-micro text-foreground">
                    Standing in for “{byId.get(backup.swapped_from_item_id)?.headline ?? 'a pick'}”.
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {replaced.length > 0 && (
        <section className="mt-5" aria-label="Replaced by a refresh">
          <h2 className="type-micro uppercase text-muted-foreground">
            Replaced by a refresh
          </h2>
          <ul className="mt-2 space-y-2">
            {replaced.map((item) => {
              const at = clockAt(replacedAt(item), plan?.timezone ?? routine.timezone)
              return (
                <li key={item.id} className="rounded-lg border border-border bg-background p-3">
                  <p className="type-label-sm text-foreground">{item.headline}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                    {at ? `Replaced by the ${at} refresh.` : 'Replaced by a refresh.'} Nobody had approved it, so it was not made.
                  </p>
                  <TodaySources sources={item.sources} label={SOURCE_LABELS.notMaking} />
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {rejected.length > 0 && (
        <section className="mt-5" aria-label="Passed over">
          <h2 className="type-micro uppercase text-muted-foreground">
            Passed over
          </h2>
          {/* ALWAYS on, exactly as the leads panel's header is. A list under the word "rejected"
              reads as a verdict about those stories; it is not one, and the client is the person
              entitled to disagree with it. */}
          <p className="mt-1.5 rounded-md border border-border bg-muted px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            {PASSED_OVER_CAVEAT}
          </p>
          <ul className="mt-2 space-y-2">
            {rejected.map((item) => {
              const gate = rejectionGateLabel(item.rejection_gate)
              return (
                <li key={item.id} className="rounded-lg border border-border bg-background p-3">
                  <p className="type-label-sm text-foreground">
                    {item.headline}
                  </p>
                  {gate && (
                    <p className="mt-1 type-micro uppercase text-muted-foreground/80">
                      {gate}
                    </p>
                  )}
                  <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                    {plainReason(item.rejection_reason?.trim() || item.reason)}
                  </p>
                  {/* "Read it", not "Sources": the caveat above says this list is a judgement the
                      client is entitled to disagree with, and they cannot disagree with a headline
                      alone. Calling the link a source of something we are not making would name the
                      wrong act. */}
                  <TodaySources sources={item.sources} label={SOURCE_LABELS.notMaking} />
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {parked.length > 0 && (
        <section className="mt-5" aria-label="Parked">
          <h2 className="type-micro uppercase text-muted-foreground">
            Parked for another day
          </h2>
          <ul className="mt-2 space-y-2">
            {parked.map((item) => (
              <li key={item.id} className="rounded-lg border border-border bg-background p-3">
                <p className="type-label-sm text-foreground">
                  {item.headline}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                  {item.reason}
                </p>
                <TodaySources sources={item.sources} label={SOURCE_LABELS.notMaking} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Tiimo's week strip, as a list of the days that actually have cards. Yesterday is named
          rather than left as a date, because "yesterday" is how a client asks for it. */}
      {view.history.length > 0 && (
        <section className="mt-6" aria-label="Recent cards">
          <h2 className="type-micro uppercase text-muted-foreground">
            The last few days
          </h2>
          <ul className="mt-2 divide-y divide-border rounded-lg border border-border bg-card">
            {view.history.map((entry) => (
              <li key={entry.planDate}>
                <Link
                  href={todayHref(workspaceId, entry.planDate)}
                  aria-current={entry.planDate === view.planDate ? 'page' : undefined}
                  className="flex min-h-[44px] items-center gap-3 px-3 py-2 type-caption"
                >
                  <span className="w-24 shrink-0 font-semibold text-foreground">
                    {planDateShort(entry.planDate)}
                  </span>
                  <span className="flex-1 text-muted-foreground">
                    {entry.thinDay || entry.status === 'empty'
                      ? entry.thinReason === 'feeds_not_yet_read'
                        ? 'Sources not read yet'
                        : 'Nothing worth posting'
                      : `${entry.pieces} ${entry.pieces === 1 ? 'piece' : 'pieces'}`}
                    {entry.confirmationKind === 'silence'
                      ? ' · nobody answered'
                      : entry.confirmedByName
                        ? ` · ${entry.confirmedByName}`
                        : ''}
                  </span>
                  <span aria-hidden="true" className="text-muted-foreground">
                    &rsaquo;
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ENG-539 (U8). Under the history, because last week is context for the days above it and a
          client who has just answered today's card is the person who should see how the last one
          went. It fetches its own report: the weekly review is written once a week by a cron and
          would be a dead weight on every fifteen-second poll of the card. */}
      <TodayWeeklyReview workspaceId={workspaceId} week={reviewWeek} />

      {routine.status === 'active' && !view.historical && (
        <div className="mt-6">
          <button
            type="button"
            onClick={() => setPauseOpen(true)}
            className="inline-flex min-h-[44px] items-center type-label-sm text-muted-foreground underline underline-offset-2"
          >
            I’m away, pause the routine
          </button>
        </div>
      )}

      </div>
      {railed && plan && (
        <DecisionRail
          deadline={deadline}
          deadlineAt={plan.deadline_at}
          now={now}
          silencePosts={silencePosts}
          lineup={lineup}
          status={status}
          confirming={confirming}
          onConfirm={() => void confirm()}
        />
      )}
      </div>

      {/*
        Clearance for the sticky bar — MEASURED, never a constant.

        This started as a fixed `h-24` (96px) and it was wrong on a real 390×844 phone: the bar
        measured 88.8px tall and `above-mobile-nav-flush` sits it 64px up from the bottom edge, so
        153px of the page was occluded and the pause switch below the history strip could not be
        scrolled out from under it. That is the same failure `PhoneDecisionBar` documents — its own
        static `4.5rem` under-reserves in every state where the bar has grown — and the fix is the
        same: measure the band, do not guess it.

        `innerHeight - top` is the whole occluded band, the bar plus whatever the tab bar and the
        home indicator hold beneath it, so it stays right when any of those change.

        Phone only: on a desk there is no bar (ENG-1486: Confirm lives in the rail), and a spacer
        would be a dead gap at the bottom of every card.
      */}
      {answerable && isPhone && (
        <div data-testid="today-confirm-clearance" style={{ height: occludedPx }} aria-hidden />
      )}

      {answerable && plan && isPhone && (
        <div
          ref={barRef}
          data-testid="today-confirm-bar"
          className="fixed inset-x-0 z-30 above-mobile-nav-flush border-t border-border bg-card px-4 pb-3 pt-2.5"
        >
          <button
            type="button"
            onClick={() => void confirm()}
            disabled={confirming}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-50"
          >
            {confirming && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Confirm today’s plan
          </button>
          <p className="mt-1.5 text-center type-micro text-muted-foreground">
            {status}
          </p>
        </div>
      )}

      <TodaySwapSheet
        open={Boolean(swapFor) && isPhone}
        onOpenChange={(next) => setSwapFor(next ? swapFor : null)}
        pick={swapFor ? byId.get(swapFor) ?? null : null}
        backups={backups}
        picksByBackupId={picksByBackupId}
        region={planRegion}
        onSwap={async (backupId) => {
          const pick = swapFor ? byId.get(swapFor) : null
          if (!pick) return { ok: false, error: DECISIONS_LOCKED }
          return swapIn(pick, backupId)
        }}
      />

      <BottomSheet
        open={pauseOpen}
        onOpenChange={setPauseOpen}
        title="Pause this routine"
        description="Nothing will be made and nothing will publish until you start it again. Anything already lined up for today is stopped."
        footer={
          <button
            type="button"
            disabled={pauseBusy}
            onClick={() => void setPaused(true)}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-50"
          >
            {pauseBusy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Pause it
          </button>
        }
      >
        <label htmlFor="pause-reason" className="block type-caption text-muted-foreground">
          Why? (Optional. It shows on the card so the team knows.)
        </label>
        <input
          id="pause-reason"
          value={pauseReason}
          onChange={(event) => setPauseReason(event.target.value)}
          maxLength={500}
          placeholder="Away until Monday"
          className="mt-1.5 min-h-[44px] w-full rounded-lg border border-border bg-card px-3 type-label-sm"
        />
      </BottomSheet>
    </Shell>
  )
}

/** "2 h 14 min", "40 min", "1 min": time left to the deadline, rounded up to the minute. */
function timeLeft(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `${rest} min`
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`
}

/**
 * ENG-1486 (Fish, 23 Oct, layout A) — the decision, beside the stories on a desk: how long is left,
 * what goes out when, and the one Confirm. Sticky, so it stays in view down a long card. The phone
 * keeps its bar at the bottom of the screen, which says the same thing in less room.
 */
function DecisionRail({
  deadline,
  deadlineAt,
  now,
  silencePosts,
  lineup,
  status,
  confirming,
  onConfirm,
}: {
  deadline: string | null
  deadlineAt: string | null
  now: number
  silencePosts: boolean
  lineup: { id: string; time: string | null; headline: string; note: string | null }[]
  status: string
  confirming: boolean
  onConfirm: () => void
}) {
  const minutes = deadlineAt ? Math.ceil((Date.parse(deadlineAt) - now) / 60_000) : null
  return (
    <aside
      aria-label="Decide today’s plan"
      data-testid="today-decision-rail"
      className="sticky top-6 flex flex-col gap-4 rounded-xl border border-border bg-card p-5"
    >
      <div>
        <p className="text-sm text-muted-foreground">{deadline ? `Decide by ${deadline}` : 'Decide today’s plan'}</p>
        {minutes !== null && minutes > 0 && (
          <p className="type-heading-sm text-foreground" data-testid="rail-time-left">{timeLeft(minutes)}</p>
        )}
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          {silencePosts
            ? `If nobody approves${deadline ? ` by ${deadline}` : ''}, today’s plan posts by itself.`
            : 'Nothing posts until someone approves it.'}
        </p>
      </div>
      {lineup.length > 0 && (
        <div className="border-t border-border pt-4">
          <p className="text-sm font-semibold text-foreground">What goes out</p>
          <ul className="mt-2 space-y-2.5">
            {lineup.map((row) => (
              <li key={row.id} className="flex gap-3 text-sm">
                <span className="w-11 shrink-0 tabular-nums text-muted-foreground">{row.time ?? 'TBC'}</span>
                <span className="min-w-0 flex-1 leading-snug text-foreground">
                  {row.headline}
                  {row.note && <span className="text-muted-foreground"> · {row.note}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <button
        type="button"
        onClick={onConfirm}
        disabled={confirming}
        className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-primary type-title-md text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
      >
        {confirming && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        Confirm today’s plan
      </button>
      <p className="text-center text-xs leading-snug text-muted-foreground">{status}</p>
    </aside>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  // ENG-1486 (layout A) — the whole width of the workspace, not a phone-width column in the middle.
  return <div className="w-full px-4 py-5 lg:px-10 lg:py-8">{children}</div>
}

function EmptyState({
  title,
  body,
  action,
}: {
  title: string
  body: string
  action?: React.ReactNode
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <h2 className="type-title-lg text-foreground">{title}</h2>
      <p className="mt-1.5 type-body-xs text-muted-foreground">{body}</p>
      {action && <div className="mt-3">{action}</div>}
    </div>
  )
}
