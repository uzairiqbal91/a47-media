'use client'

/**
 * ENG-2009 — while a Library card says "Fixing…", ask `/api/content-feed/fix-status` about those
 * cards only, and patch them by id when the fix is done.
 *
 * Same shape as the image-status watcher, for the same reasons: never bump `feedRefreshKey` (the chat
 * reads it as "a piece landed"), patch by id so a card scrolled past still updates, and wait for each
 * answer before asking again. A card the viewer decided on while a request was out keeps their copy.
 */
import { useEffect, useMemo, useRef, type Dispatch, type SetStateAction } from 'react'

import type { FeedItem } from './ContentFeedItem'
import { isFixing } from './PieceFixLine'

const POLL_MS = 15_000
/** About an hour of asking; a fix that runs longer is picked up on the next reload. */
const MAX_POLLS = 240
const MAX_IDS = 50

interface FixStatusAnswer {
  fixes?: Record<string, { fix: FeedItem['fix']; reviewStatus: string | null; rejectionReason: string | null }>
}

/** The cards to ask about, as one stable key. PURE. */
export function fixingIdsKey(items: readonly FeedItem[]): string {
  return items.filter(isFixing).map((item) => item.id).sort().slice(0, MAX_IDS).join(',')
}

/** The feed with each answered card patched. Cards the viewer reviewed since the request are kept. PURE. */
export function applyFixAnswers(
  items: FeedItem[],
  fixes: NonNullable<FixStatusAnswer['fixes']>,
  reviewedSince: (id: string) => boolean,
): FeedItem[] {
  return items.map((item) => {
    const answer = fixes[item.id]
    if (!answer || reviewedSince(item.id)) return item
    return {
      ...item,
      fix: answer.fix,
      reviewStatus: answer.reviewStatus ?? item.reviewStatus,
      rejectionReason: answer.rejectionReason,
    }
  })
}

export function useFixStatusPoll({
  workspaceId,
  items,
  setItems,
  reviewEpochRef,
  onSettled,
}: {
  workspaceId: string
  items: readonly FeedItem[]
  setItems: Dispatch<SetStateAction<FeedItem[]>>
  reviewEpochRef: { current: Map<string, number> }
  /** A fix came back to review: the pending count moves. */
  onSettled?: () => void
}) {
  const key = useMemo(() => fixingIdsKey(items), [items])
  const onSettledRef = useRef(onSettled)
  onSettledRef.current = onSettled

  useEffect(() => {
    if (!key) return
    const ids = key.split(',')
    let cancelled = false
    let polls = 0
    let timer: ReturnType<typeof setTimeout> | undefined

    const tick = async () => {
      if (cancelled || polls >= MAX_POLLS) return
      polls += 1
      const epochs = new Map(ids.map((id) => [id, reviewEpochRef.current.get(id) ?? 0]))
      try {
        const params = new URLSearchParams({ workspace_id: workspaceId, ids: ids.join(',') })
        const res = await fetch(`/api/content-feed/fix-status?${params}`)
        if (res.ok && !cancelled) {
          const { fixes } = (await res.json()) as FixStatusAnswer
          if (fixes) {
            const reviewedSince = (id: string) => (reviewEpochRef.current.get(id) ?? 0) !== (epochs.get(id) ?? 0)
            const settled = ids.some((id) => fixes[id] && fixes[id].fix?.state !== 'fixing')
            setItems((prev) => applyFixAnswers(prev, fixes, reviewedSince))
            if (settled) onSettledRef.current?.()
          }
        }
      } catch {
        // A dropped poll is asked again on the next tick.
      }
      if (!cancelled) timer = setTimeout(tick, POLL_MS)
    }
    timer = setTimeout(tick, POLL_MS)
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [key, workspaceId, setItems, reviewEpochRef])
}
