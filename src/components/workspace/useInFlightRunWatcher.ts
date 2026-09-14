'use client'

import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  RUN_STATUSES_WITHOUT_A_ROW_YET,
  RUN_STATUS_AWAITING_IMAGE,
  RUN_STATUS_RENDERING,
} from '@/lib/content/graphics-queue-status'
import type { ActiveRun } from './useActiveRunsPoller'

/**
 * Recovers a generation that was already running when the page loaded.
 *
 * The problem this solves: generation is driven by the agent chat's SSE
 * stream, and the feed only refetches when that stream emits `done`
 * (`ChatPanel` -> `bumpFeedRefresh`). The stream lives in the document. A
 * reload mid-run — which a silent ~2-minute wait actively invites — kills it,
 * and the new document has no idea a run is in flight: the content lands in
 * the DB, the feed never refetches, no notification fires, and the operator
 * concludes generation "didn't finish" until they reload a second time.
 *
 * ─── Why adopt only at first snapshot ───
 *
 * This hook watches ONLY runs that were already `generating` on its first
 * `/active-runs` snapshot. A run started later in this session has a live
 * chat stream driving it, and `ChatPanel` already posts its own completion
 * message — adopting those too would double-notify on every single generation.
 * First-snapshot adoption is exactly the lost-stream case and nothing else.
 *
 * Known limit: a stream that dies WITHOUT a reload (laptop sleep, network
 * blip) starts its run after mount, so it isn't adopted. Background
 * automation/cron content needs no adoption here at all — since the ENG-40 RLS
 * arm (mirrored on content_output_feed_signals, ENG-619) the workspace's
 * realtime subscription delivers those INSERT beacons to authorized staff
 * viewers straight to `bumpFeedRefresh`, which is exactly what this hook would
 * have polled for. This watcher stays first-snapshot adoption only on purpose.
 *
 * ENG-625: this hook does not fetch. `useActiveRunsPoller` is the only
 * `/active-runs` client; we react to its snapshots.
 */

/**
 * Give up watching after this long. The server only reports runs from a 30-min
 * window; a run still `generating` past that is stranded, not slow (the
 * automation path writes its content_output and never flips the run). Bounding
 * the client too means a stalled run can't pin a spinner on this tab forever.
 */
const GIVE_UP_MS = 15 * 60 * 1000

/** Terminal states. `complete` is the legacy spelling — live rows still carry it. */
const DONE = new Set(['completed', 'complete'])
const FAILED = new Set(['failed'])
/** Not terminal, but no longer this hook's to watch — the graphics cron owns them from here. */
const QUEUED_FOR_IMAGE = new Set<string>([RUN_STATUS_AWAITING_IMAGE, RUN_STATUS_RENDERING])

export function useInFlightRunWatcher({
  runs,
  onGenerationLanded,
  setPendingGeneration,
  enabled = true,
}: {
  /** Latest shared snapshot. `null` means the poller has not landed a response yet. */
  runs: ActiveRun[] | null
  /** Called when an adopted run reaches a terminal state — refetch the feed. */
  onGenerationLanded: () => void
  setPendingGeneration: (v: boolean) => void
  enabled?: boolean
}) {
  // Refs, not state: these drive adoption, and re-rendering on every snapshot
  // would restart the effect and re-adopt.
  const watchedRef = useRef<Set<string> | null>(null)
  const adoptedOnceRef = useRef(false)
  const landedRef = useRef(false)
  // Was the landing a graphic handing off to the render queue, rather than a finished piece? The
  // copy differs: "Content ready" is a lie about a graphic whose picture has not been drawn yet.
  const queuedRef = useRef(false)
  const [watching, setWatching] = useState(false)

  useEffect(() => {
    if (runs !== null) return
    watchedRef.current = null
    adoptedOnceRef.current = false
    landedRef.current = false
    queuedRef.current = false
    setWatching(false)
  }, [runs])

  useEffect(() => {
    if (!enabled || runs === null) return

    const stop = () => {
      setPendingGeneration(false)
      watchedRef.current = null
      setWatching(false)
    }

    // First snapshot: adopt whatever is already in flight. If nothing is, this
    // hook does nothing for the rest of the page's life — the common case.
    if (!adoptedOnceRef.current) {
      adoptedOnceRef.current = true
      // ENG-179 R12: adopt by a SHARED status vocabulary, not "anything not terminal". `draft` — a
      // storyboard PARKED awaiting a human — is excluded: adopting one pinned a spinner on a
      // workspace where nothing was running and then toasted "still generating after 15 minutes",
      // while the feed beside it correctly showed nothing.
      //
      // The queued-graphic statuses are excluded too, and for a different reason. This hook is a
      // LOST-STREAM recovery for chat-driven generation, and every bound in it — the 15-minute
      // give-up, the "aged out of the server's window" branch, the ~2-minute cadence assumption —
      // is sized to that. A graphic parked at `awaiting_image` is honest, healthy work that drains
      // at one render per minute globally, so it can legitimately outlive both this timer and
      // `/active-runs`' 30-minute window and be reported as "stalled" while it is fine. Lying about
      // healthy work is worse than not adopting it, and it is not needed: the shared poller still
      // tracks those statuses with no timeout and the feed refetches when one lands.
      const inFlight = runs.filter((r) => RUN_STATUSES_WITHOUT_A_ROW_YET.has(r.status))
      if (inFlight.length === 0) return
      watchedRef.current = new Set(inFlight.map((r) => r.id))
      setPendingGeneration(true)
      setWatching(true)
      return
    }

    const watched = watchedRef.current
    if (!watched) return

    const byId = new Map(runs.map((r) => [r.id, r]))

    for (const id of Array.from(watched)) {
      const run = byId.get(id)
      // Aged out of the server's window while we watched it — treat as
      // stranded and say so, rather than silently dropping the spinner.
      if (!run) {
        watched.delete(id)
        toast.error('That generation stalled and never finished. You can ask the agent to try again.')
        continue
      }
      if (DONE.has(run.status)) {
        watched.delete(id)
        landedRef.current = true
      } else if (QUEUED_FOR_IMAGE.has(run.status)) {
        // A graphic adopted while still `generating` has now written its row and moved onto the
        // render queue. Hand it off rather than keeping it: from here it drains on the cron's
        // clock, not the chat's, and holding it would run this hook's 15-minute give-up against
        // healthy work — the same false "stalled" report the adoption filter above avoids.
        // Its copy IS the landing, so the feed still gets its refetch.
        watched.delete(id)
        landedRef.current = true
        queuedRef.current = true
      } else if (FAILED.has(run.status)) {
        watched.delete(id)
        toast.error("That content didn't generate. You can ask the agent to try again.")
      }
    }

    if (landedRef.current) {
      landedRef.current = false
      const wasQueued = queuedRef.current
      queuedRef.current = false
      onGenerationLanded()
      // A run adopted here carries no conversation attribution, so its placeholder shows in the
      // unscoped Content Library only (see ADOPTED_RUN_GENERATION) — point the operator there
      // rather than at "the feed", which they may be reading scoped to one chat.
      toast.success(
        wasQueued
          ? "Copy ready — it's in the Content Library. The image is queued and will appear on the card."
          : "Content ready — it's in the Content Library.",
      )
    }

    if (watched.size === 0) stop()
  }, [enabled, runs, onGenerationLanded, setPendingGeneration])

  useEffect(() => {
    if (!enabled || !watching) return
    const timer = setTimeout(() => {
      setPendingGeneration(false)
      watchedRef.current = null
      setWatching(false)
      toast.error('Still generating after 15 minutes — reload to check on it.')
    }, GIVE_UP_MS)
    return () => clearTimeout(timer)
  }, [enabled, watching, setPendingGeneration])
}
