'use client'

import React from 'react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

export interface FeedItem {
  id: string
  runId: string
  title: string
  summary: string
  imageUrl: string | null
  thumbnailUrl: string | null
  format: string
  formatName: string
  reviewStatus: string
  confidenceScore: number | null
  reviewedBy: string | null
  reviewedAt: string | null
  rejectionReason: string | null
  createdAt: string
  hasCarousel: boolean
  hasAudio: boolean
  hasVideo: boolean
  hasImages: boolean
  heroImage: Record<string, unknown> | null
  versionNumber: number
}

interface ContentFeedItemProps {
  item: FeedItem
  onApprove: (id: string) => void
  onReject: (id: string) => void
  onPublish?: (id: string) => void
  onOpen: (id: string) => void
  isActioning?: boolean
  /** 'list' = horizontal row (default); 'grid' = vertical card with the thumbnail on top. */
  variant?: 'list' | 'grid'
}

const FORMAT_BADGES: Record<string, { label: string; className: string }> = {
  carousel: { label: 'Carousel', className: 'bg-secondary/10 text-secondary' },
  video: { label: 'Video', className: 'bg-editorial-callout text-editorial-teal' },
  text: { label: 'Text', className: 'bg-secondary/10 text-secondary' },
  audio: { label: 'Audio', className: 'bg-amber-500/10 text-amber-600' },
  infographic: { label: 'Infographic', className: 'bg-teal-600/10 text-teal-600' },
}

const STATUS_LABELS: Record<string, { text: string; className: string }> = {
  draft: { text: 'Draft', className: 'text-muted-foreground' },
  pending_review: { text: 'Review needed', className: 'text-amber-600' },
  approved: { text: 'Approved', className: 'text-teal-600' },
  rejected: { text: 'Rejected', className: 'text-destructive' },
  published: { text: 'Published', className: 'text-teal-600' },
}

const BORDER_STYLES: Record<string, string> = {
  pending_review: 'border-l-[3px] border-l-amber-500',
  published: 'border-l-[3px] border-l-teal-600',
  rejected: 'border-l-[3px] border-l-destructive opacity-70',
}

function getFormatKey(format: string): string {
  const lower = format.toLowerCase()
  if (lower.includes('carousel')) return 'carousel'
  if (lower.includes('video')) return 'video'
  if (lower.includes('audio') || lower.includes('podcast')) return 'audio'
  if (lower.includes('infographic')) return 'infographic'
  return 'text'
}

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  const days = Math.floor(hrs / 24)
  return `${days}d ago`
}

/** Approve / reject / publish controls — shared by the list and grid layouts. */
function ItemActions({
  item,
  onApprove,
  onReject,
  onPublish,
  isActioning,
}: Pick<ContentFeedItemProps, 'item' | 'onApprove' | 'onReject' | 'onPublish' | 'isActioning'>) {
  return (
    <>
      {item.reviewStatus === 'pending_review' && (
        <div className="flex gap-1.5">
          <Button size="sm" className="text-[11px] h-7 px-3" onClick={() => onApprove(item.id)} disabled={isActioning}>
            Approve
          </Button>
          <Button size="sm" variant="outline" className="text-[11px] h-7 px-3" onClick={() => onReject(item.id)} disabled={isActioning}>
            Reject
          </Button>
        </div>
      )}
      {item.reviewStatus === 'draft' && (
        <Button size="sm" variant="outline" className="text-[11px] h-7 px-3" onClick={() => onApprove(item.id)} disabled={isActioning}>
          Approve
        </Button>
      )}
      {item.reviewStatus === 'approved' && onPublish && (
        <Button size="sm" className="text-[11px] h-7 px-3" onClick={() => onPublish(item.id)}>
          Publish
        </Button>
      )}
    </>
  )
}

export const ContentFeedItem = React.memo(function ContentFeedItem({
  item,
  onApprove,
  onReject,
  onPublish,
  onOpen,
  isActioning,
  variant = 'list',
}: ContentFeedItemProps) {
  const formatKey = getFormatKey(item.format)
  const badge = FORMAT_BADGES[formatKey] ?? FORMAT_BADGES.text
  const statusLabel = STATUS_LABELS[item.reviewStatus] ?? STATUS_LABELS.draft
  const borderStyle = BORDER_STYLES[item.reviewStatus] ?? ''

  // ─── Grid variant — vertical card, thumbnail on top ───
  if (variant === 'grid') {
    return (
      <div
        className={cn(
          'bg-card rounded-2xl border border-black/10 overflow-hidden flex flex-col transition-all hover:border-black/20',
          borderStyle
        )}
      >
        <button type="button" onClick={() => onOpen(item.id)} className="text-left group">
          {item.thumbnailUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={item.thumbnailUrl} alt="" loading="lazy" className="w-full aspect-[4/3] object-cover" />
          ) : (
            <div className="w-full aspect-[4/3] bg-muted flex items-center justify-center">
              <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
                {badge.label}
              </span>
            </div>
          )}
          <div className="p-3">
            <div className="flex items-center gap-2 mb-1">
              <span className={cn('inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold', badge.className)}>
                {badge.label}
              </span>
              <span className={cn('font-display font-semibold text-sm truncate', item.reviewStatus === 'rejected' && 'line-through')}>
                {item.title}
              </span>
            </div>
            <div className="text-xs text-muted-foreground line-clamp-2">
              {item.rejectionReason ? `Rejected — ${item.rejectionReason}` : item.summary || item.formatName}
            </div>
            <div className={cn('text-[11px] mt-1', item.reviewStatus === 'rejected' ? 'text-destructive' : 'text-muted-foreground')}>
              {item.reviewStatus === 'rejected' && item.reviewedAt
                ? `Rejected ${timeAgo(item.reviewedAt)}`
                : `Generated ${timeAgo(item.createdAt)}`}
            </div>
          </div>
        </button>
        <div className="px-3 pb-3 mt-auto flex items-center justify-between gap-2">
          <span className={cn('text-[11px] font-medium', statusLabel.className)}>{statusLabel.text}</span>
          <ItemActions item={item} onApprove={onApprove} onReject={onReject} onPublish={onPublish} isActioning={isActioning} />
        </div>
      </div>
    )
  }

  // ─── List variant — horizontal row (default) ───
  return (
    <div
      className={cn(
        'bg-card rounded-2xl border border-black/10 p-4 flex gap-4 items-start transition-all',
        borderStyle
      )}
    >
      {/* Click the thumbnail or the text to open the piece inline (no navigation away). The action
          buttons live outside this button so approving/rejecting never triggers the viewer. */}
      <button
        type="button"
        onClick={() => onOpen(item.id)}
        className="flex gap-4 items-start flex-1 min-w-0 text-left group"
      >
        {/* Thumbnail — the real produced image, or a neutral placeholder (never a random colour) */}
        {item.thumbnailUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.thumbnailUrl}
            alt=""
            loading="lazy"
            className="w-20 h-20 rounded-lg flex-shrink-0 object-cover border border-black/5"
          />
        ) : (
          <div className="w-20 h-20 rounded-lg flex-shrink-0 bg-muted flex items-center justify-center">
            <span className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide">
              {badge.label}
            </span>
          </div>
        )}

        {/* Content */}
        <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1">
          <span
            className={cn(
              'inline-flex items-center px-2.5 py-0.5 rounded text-[11px] font-semibold',
              badge.className
            )}
          >
            {badge.label}
          </span>
          <span
            className={cn(
              'font-display font-semibold text-sm',
              item.reviewStatus === 'rejected' && 'line-through'
            )}
          >
            {item.title}
          </span>
        </div>
        <div className="text-xs text-muted-foreground mb-1 truncate">
          {item.rejectionReason
            ? `Rejected — ${item.rejectionReason}`
            : item.summary || item.formatName}
        </div>
        <div
          className={cn(
            'text-[11px]',
            item.reviewStatus === 'rejected' ? 'text-destructive' : 'text-muted-foreground'
          )}
        >
          {item.reviewStatus === 'rejected' && item.reviewedAt
            ? `Rejected ${timeAgo(item.reviewedAt)}`
            : `Generated ${timeAgo(item.createdAt)}`}
        </div>
        </div>
      </button>

      {/* Actions — approve / reject / publish. Viewing the full piece is a click on the card body. */}
      <div className="flex flex-col items-end gap-2 flex-shrink-0">
        <div className={cn('text-[11px] font-medium', statusLabel.className)}>
          {statusLabel.text}
        </div>
        <ItemActions
          item={item}
          onApprove={onApprove}
          onReject={onReject}
          onPublish={onPublish}
          isActioning={isActioning}
        />
      </div>
    </div>
  )
})
