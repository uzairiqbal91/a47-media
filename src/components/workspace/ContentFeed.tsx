'use client'

import { useState, useCallback, useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { useWorkspace } from './WorkspaceProvider'
import { ContentFeedItem, type FeedItem } from './ContentFeedItem'
import { ContentDetailPanel } from './ContentDetailPanel'
import { RejectDialog } from './RejectDialog'
import { PublishDialog } from './PublishDialog'
import { Loader2 } from 'lucide-react'

interface ContentFeedProps {
  statusFilter: string
  formatFilter: string
  /** Feed triage (U14/R21): 'all' | 'automation'. Defaults to 'all' when omitted. */
  sourceFilter?: string
  /**
   * When provided (even as null), the feed is scoped to one chat conversation — the Chat+Feed panel
   * passes the active conversation; a null value shows an empty feed (no conversation yet). Omit the
   * prop entirely (Content Library tab) to show ALL workspace content.
   */
  conversationId?: string | null
  /** 'list' = vertical rows (default); 'grid' = a multi-column card grid (Content Library toggle). */
  viewMode?: 'list' | 'grid'
}

export function ContentFeed({ statusFilter, formatFilter, sourceFilter, conversationId, viewMode = 'list' }: ContentFeedProps) {
  const { workspace, feedRefreshKey, pendingGeneration } = useWorkspace()
  const scoped = conversationId !== undefined
  const [items, setItems] = useState<FeedItem[]>([])
  // #399: regulated workspaces decide content through the compliance gate — the review route 403s
  // Approve/Reject, so hide those buttons feed-wide. One value for the whole (workspace-scoped) feed.
  const [regulated, setRegulated] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [actioningId, setActioningId] = useState<string | null>(null)
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [publishingId, setPublishingId] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  const fetchFeed = useCallback(
    async (cursor?: string) => {
      // Chat-scoped feed with no conversation started yet → nothing to show.
      if (scoped && !conversationId) {
        return { items: [] as FeedItem[], nextCursor: null, hasMore: false, regulated: false }
      }
      const params = new URLSearchParams({ workspace_id: workspace.id })
      if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter)
      if (formatFilter && formatFilter !== 'all') params.set('format', formatFilter)
      if (sourceFilter && sourceFilter !== 'all') params.set('source', sourceFilter)
      if (scoped && conversationId) params.set('conversation_id', conversationId)
      if (cursor) params.set('cursor', cursor)

      const res = await fetch(`/api/content-feed?${params}`)
      if (!res.ok) {
        throw new Error('Failed to fetch feed')
      }
      return res.json() as Promise<{ items: FeedItem[]; nextCursor: string | null; hasMore: boolean; regulated?: boolean }>
    },
    [workspace.id, statusFilter, formatFilter, sourceFilter, scoped, conversationId]
  )

  // Initial load + reload on filter change
  useEffect(() => {
    let cancelled = false
    setLoading(true)

    fetchFeed()
      .then((data) => {
        if (cancelled) return
        setItems(data.items)
        setNextCursor(data.nextCursor)
        setHasMore(data.hasMore)
        setRegulated(data.regulated ?? false)
      })
      .catch(() => {
        if (!cancelled) toast.error('Failed to load content feed')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [fetchFeed])

  // Refetch from the top when the chat signals it finished a turn (feedRefreshKey bump), so
  // agent-generated content appears without a manual page refresh. Skips the initial 0.
  useEffect(() => {
    if (feedRefreshKey === 0) return
    let cancelled = false
    fetchFeed()
      .then((data) => {
        if (cancelled) return
        setItems(data.items)
        setNextCursor(data.nextCursor)
        setHasMore(data.hasMore)
        setRegulated(data.regulated ?? false)
      })
      .catch(() => {
        /* transient — the next bump or filter change will retry */
      })
    return () => {
      cancelled = true
    }
  }, [feedRefreshKey, fetchFeed])

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return
    setLoadingMore(true)
    try {
      const data = await fetchFeed(nextCursor)
      setItems((prev) => [...prev, ...data.items])
      setNextCursor(data.nextCursor)
      setHasMore(data.hasMore)
    } catch {
      toast.error('Failed to load more items')
    } finally {
      setLoadingMore(false)
    }
  }, [nextCursor, loadingMore, fetchFeed])

  // Infinite scroll via IntersectionObserver (replaces scroll event listener)
  const sentinelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const sentinel = sentinelRef.current
    if (!sentinel) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && hasMore && !loadingMore) {
          loadMore()
        }
      },
      { rootMargin: '200px' }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [hasMore, loadingMore, loadMore])

  const handleApprove = useCallback(
    async (id: string) => {
      setActioningId(id)
      try {
        const res = await fetch(`/api/content-feed/${id}/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'approve' }),
        })
        if (!res.ok) {
          const data = await res.json()
          toast.error(data.error || 'Failed to approve')
          return
        }
        // Pessimistic update — update local state after server confirms
        setItems((prev) =>
          prev.map((item) =>
            item.id === id
              ? { ...item, reviewStatus: 'approved', reviewedAt: new Date().toISOString() }
              : item
          )
        )
        toast.success('Content approved')
      } catch {
        toast.error('Failed to approve')
      } finally {
        setActioningId(null)
      }
    },
    []
  )

  const handleReject = useCallback((id: string) => {
    setRejectingId(id)
  }, [])

  const handlePublish = useCallback((id: string) => {
    setPublishingId(id)
  }, [])

  const handleRejectConfirm = useCallback(
    async (reason: string) => {
      if (!rejectingId) return
      const id = rejectingId
      setRejectingId(null)
      setActioningId(id)

      try {
        const res = await fetch(`/api/content-feed/${id}/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'reject', rejection_reason: reason }),
        })
        if (!res.ok) {
          const data = await res.json()
          toast.error(data.error || 'Failed to reject')
          return
        }
        setItems((prev) =>
          prev.map((item) =>
            item.id === id
              ? {
                  ...item,
                  reviewStatus: 'rejected',
                  rejectionReason: reason,
                  reviewedAt: new Date().toISOString(),
                }
              : item
          )
        )
        toast.success('Content rejected')
      } catch {
        toast.error('Failed to reject')
      } finally {
        setActioningId(null)
      }
    },
    [rejectingId]
  )

  // Inline click-to-view: a selected card opens the piece wholesale in its own container, right here
  // in the feed area — no navigation to a separate library/history route.
  if (openId) {
    return <ContentDetailPanel contentOutputId={openId} onClose={() => setOpenId(null)} />
  }

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (items.length === 0 && !pendingGeneration) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <div className="text-center max-w-[280px]">
          <div className="text-4xl mb-4">📋</div>
          <h4 className="font-display font-semibold text-base mb-2">
            No content yet
          </h4>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Content generated by the agent or automations will appear here for review.
          </p>
        </div>
      </div>
    )
  }

  return (
    <>
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
        {pendingGeneration && (
          <div className="bg-card rounded-2xl border border-black/10 p-4 flex gap-4 items-center mb-3">
            <div className="w-20 h-20 rounded-lg flex-shrink-0 bg-muted flex items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-display font-semibold text-sm mb-1">Creating content…</div>
              <div className="text-xs text-muted-foreground">
                The agent is producing a piece. It will appear here when it&apos;s ready.
              </div>
            </div>
          </div>
        )}

        <div
          className={
            viewMode === 'grid'
              ? 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3'
              : 'space-y-3'
          }
        >
          {items.map((item) => (
            <ContentFeedItem
              key={item.id}
              item={item}
              workspaceId={workspace.id}
              regulated={regulated}
              onApprove={handleApprove}
              onReject={handleReject}
              onPublish={handlePublish}
              onOpen={setOpenId}
              isActioning={actioningId === item.id}
              variant={viewMode}
            />
          ))}
        </div>

        {loadingMore && (
          <div className="flex justify-center py-4">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        )}

        {/* Sentinel element for IntersectionObserver */}
        <div ref={sentinelRef} />

        {!hasMore && items.length > 0 && (
          <div className="text-center text-[11px] text-muted-foreground py-4">
            End of feed
          </div>
        )}
      </div>

      <RejectDialog
        open={!!rejectingId}
        onOpenChange={(open) => !open && setRejectingId(null)}
        onConfirm={handleRejectConfirm}
      />

      {publishingId && (
        <PublishDialog
          open={!!publishingId}
          onOpenChange={(open) => !open && setPublishingId(null)}
          contentOutputId={publishingId}
          onPublished={() => {
            setItems((prev) =>
              prev.map((item) =>
                item.id === publishingId
                  ? { ...item, reviewStatus: 'published' }
                  : item
              )
            )
            setPublishingId(null)
          }}
        />
      )}
    </>
  )
}
