'use client'

/**
 * ENG-2010 — while a Library card says "Changing slide …", ask `/api/content-feed/slide-edit-status`
 * about those cards only, and patch them by id when the edit is done. When one finishes, the card's
 * picture and review state are read once from `image-status` (the edited slide may be the cover, and
 * a version switched in resets the review state), so the card is current without a reload.
 *
 * Same shape as `useFixStatusPoll`: never bump `feedRefreshKey`, patch by id, wait for each answer
 * before asking again, and keep a card the viewer decided on while a request was out.
 *
 * Also listens for the editor's "a slide edit was asked for" event, so a card opened, edited and
 * closed says "Changing slide …" straight away.
 */
import { useEffect, useMemo, useRef, type Dispatch, type SetStateAction } from 'react'

import type { FeedImageStatus } from '@/lib/content/feed-image-status'
import {
  isSlideEditWorking,
  SLIDE_EDIT_QUEUED_EVENT,
  type SlideEditCard,
  type SlideEditQueuedDetail,
} from '@/lib/content/slide-edit-card'
import { keepSignedLinks } from '@/lib/storage/keep-signed-links'

import type { FeedItem } from './ContentFeedItem'

const POLL_MS = 8_000
/** About forty minutes of asking; an edit that runs longer is picked up on the next reload. */
const MAX_POLLS = 300
const MAX_IDS = 50

/** The cards to ask about, as one stable key. PURE. */
export function slideEditIdsKey(items: readonly FeedItem[]): string {
  return items.filter(isSlideEditWorking).map((item) => item.id).sort().slice(0, MAX_IDS).join(',')
}

/** How long a card the editor marked keeps "Changing…" while the server has no edit row for it yet. */
const QUEUED_GRACE_MS = 2 * 60 * 1_000

/**
 * The feed with each answered card's slide-edit line patched. A `null` answer for a card the editor
 * marked a moment ago keeps it working (its row may not be readable yet); after that it clears. PURE.
 */
export function applySlideEditAnswers(
  items: FeedItem[],
  edits: Record<string, SlideEditCard | null>,
  now: number,
): FeedItem[] {
  return items.map((item) => {
    if (!(item.id in edits)) return item
    const answer = edits[item.id]
    if (answer === null && item.slideEdit?.state === 'working' && now - Date.parse(item.slideEdit.at) < QUEUED_GRACE_MS) return item
    return { ...item, slideEdit: answer }
  })
}

/** A card the editor just started an edit on: working on that slide, plus any it was already on. PURE. */
export function markSlideEditQueued(items: FeedItem[], detail: SlideEditQueuedDetail, at: string): FeedItem[] {
  return items.map((item) => {
    if (item.id !== detail.contentOutputId) return item
    const already = item.slideEdit?.state === 'working' ? item.slideEdit.slides : []
    const slides = [...new Set([...already, detail.slideNumber])].sort((a, b) => a - b)
    return { ...item, slideEdit: { state: 'working', slides, at } }
  })
}

/** The picture and review state read after an edit finished, unless the viewer decided meanwhile. PURE. */
export function applyFinishedPictures(
  items: FeedItem[],
  ready: Record<string, FeedImageStatus | null>,
  reviewedSince: (id: string) => boolean,
): FeedItem[] {
  return items.map((item) => {
    const status = ready[item.id]
    if (!status) return item
    return {
      ...item,
      ...(status.thumbnailUrl ? { thumbnailUrl: status.thumbnailUrl } : {}),
      ...(reviewedSince(item.id) ? {} : { reviewStatus: status.reviewStatus, rejectionReason: status.rejectionReason }),
    }
  })
}

export function useSlideEditStatusPoll({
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
  /** An edit finished: a card may be back in review, so the pending count moves. */
  onSettled?: () => void
}) {
  const key = useMemo(() => slideEditIdsKey(items), [items])
  const onSettledRef = useRef(onSettled)
  onSettledRef.current = onSettled

  useEffect(() => {
    const onQueued = (event: Event) => {
      const detail = (event as CustomEvent<SlideEditQueuedDetail>).detail
      if (!detail?.contentOutputId || !Number.isInteger(detail.slideNumber)) return
      setItems((prev) => markSlideEditQueued(prev, detail, new Date().toISOString()))
    }
    window.addEventListener(SLIDE_EDIT_QUEUED_EVENT, onQueued)
    return () => window.removeEventListener(SLIDE_EDIT_QUEUED_EVENT, onQueued)
  }, [setItems])

  useEffect(() => {
    if (!key) return
    const ids = key.split(',')
    let cancelled = false
    let polls = 0
    let timer: ReturnType<typeof setTimeout> | undefined

    const refreshPictures = async (finished: string[]) => {
      const epochs = new Map(finished.map((id) => [id, reviewEpochRef.current.get(id) ?? 0]))
      const params = new URLSearchParams({ workspace_id: workspaceId, ids: finished.join(',') })
      const res = await fetch(`/api/content-feed/image-status?${params}`)
      if (!res.ok || cancelled) return
      const { ready } = keepSignedLinks(await res.json()) as { ready?: Record<string, FeedImageStatus | null> }
      if (!ready) return
      const reviewedSince = (id: string) => (reviewEpochRef.current.get(id) ?? 0) !== (epochs.get(id) ?? 0)
      setItems((prev) => applyFinishedPictures(prev, ready, reviewedSince))
    }

    const tick = async () => {
      if (cancelled || polls >= MAX_POLLS) return
      polls += 1
      try {
        const params = new URLSearchParams({ workspace_id: workspaceId, ids: ids.join(',') })
        const res = await fetch(`/api/content-feed/slide-edit-status?${params}`)
        if (res.ok && !cancelled) {
          const { edits } = (await res.json()) as { edits?: Record<string, SlideEditCard | null> }
          if (edits) {
            const finished = ids.filter((id) => edits[id] && edits[id]?.state !== 'working')
            setItems((prev) => applySlideEditAnswers(prev, edits, Date.now()))
            if (finished.length > 0) {
              await refreshPictures(finished).catch(() => undefined)
              onSettledRef.current?.()
            }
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
