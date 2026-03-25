'use client'

import { useState, useCallback, useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { useWorkspace } from './WorkspaceProvider'
import { ContentFeedItem, type FeedItem } from './ContentFeedItem'
import { RejectDialog } from './RejectDialog'
import { PublishDialog } from './PublishDialog'
import { Loader2 } from 'lucide-react'

interface ContentFeedProps {
  statusFilter: string
  formatFilter: string
}

export function ContentFeed({ statusFilter, formatFilter }: ContentFeedProps) {
  const { workspace } = useWorkspace()
  const [items, setItems] = useState<FeedItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [actioningId, setActioningId] = useState<string | null>(null)
  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [publishingId, setPublishingId] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  const fetchFeed = useCallback(
    async (cursor?: string) => {
      const params = new URLSearchParams({ workspace_id: workspace.id })
      if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter)
      if (formatFilter && formatFilter !== 'all') params.set('format', formatFilter)
      if (cursor) params.set('cursor', cursor)

      const res = await fetch(`/api/content-feed?${params}`)
      if (!res.ok) {
        throw new Error('Failed to fetch feed')
      }
      return res.json() as Promise<{ items: FeedItem[]; nextCursor: string | null; hasMore: boolean }>
    },
    [workspace.id, statusFilter, formatFilter]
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

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (items.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <div className="text-center max-w-[280px]">
          <div className="text-4xl mb-4">📋</div>
          <h4 className="font-['Saira_Semi_Condensed',sans-serif] font-semibold text-base mb-2">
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
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
        {items.map((item) => (
          <ContentFeedItem
            key={item.id}
            item={item}
            onApprove={handleApprove}
            onReject={handleReject}
            onPublish={handlePublish}
            isActioning={actioningId === item.id}
          />
        ))}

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
