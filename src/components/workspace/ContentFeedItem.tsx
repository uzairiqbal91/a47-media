'use client'

import React from 'react'
import { cn } from '@/lib/utils'
import { ConfidenceBadge } from './ConfidenceBadge'
import { Button } from '@/components/ui/button'

export interface FeedItem {
  id: string
  runId: string
  title: string
  summary: string
  imageUrl: string | null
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
  isActioning?: boolean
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

// Deterministic swatch color from format key
const SWATCH_COLORS = [
  'bg-primary',
  'bg-editorial-teal',
  'bg-teal-600',
  'bg-amber-500',
  'bg-secondary',
]

export const ContentFeedItem = React.memo(function ContentFeedItem({
  item,
  onApprove,
  onReject,
  onPublish,
  isActioning,
}: ContentFeedItemProps) {
  const formatKey = getFormatKey(item.format)
  const badge = FORMAT_BADGES[formatKey] ?? FORMAT_BADGES.text
  const statusLabel = STATUS_LABELS[item.reviewStatus] ?? STATUS_LABELS.draft
  const borderStyle = BORDER_STYLES[item.reviewStatus] ?? ''

  const swatchIndex = item.id.charCodeAt(0) % SWATCH_COLORS.length

  return (
    <div
      className={cn(
        'bg-card rounded-2xl border border-black/10 p-4 flex gap-4 items-start transition-all',
        borderStyle
      )}
    >
      {/* Thumbnail */}
      <div
        className={cn(
          'w-20 h-20 rounded-lg flex-shrink-0',
          SWATCH_COLORS[swatchIndex]
        )}
      />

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

      {/* Actions */}
      <div className="flex flex-col items-end gap-2 flex-shrink-0">
        <ConfidenceBadge
          score={item.confidenceScore}
          reviewStatus={item.reviewStatus}
        />
        <div className={cn('text-[11px] font-medium', statusLabel.className)}>
          {item.reviewStatus === 'approved' && item.confidenceScore && item.confidenceScore >= 85
            ? 'Auto-approved'
            : statusLabel.text}
        </div>

        {/* Action buttons based on status. Preview is offered at EVERY status — you must be able to
            read the full produced piece BEFORE approving/rejecting, not only after. It was
            previously gated to approved/published, so a pending item had no way to view its
            details. */}
        {item.reviewStatus === 'pending_review' && (
          <div className="flex gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="text-[11px] h-7 px-3"
              asChild
            >
              <a href={`/dashboard/history/${item.runId}`}>Preview</a>
            </Button>
            <Button
              size="sm"
              className="text-[11px] h-7 px-3"
              onClick={() => onApprove(item.id)}
              disabled={isActioning}
            >
              Approve
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="text-[11px] h-7 px-3"
              onClick={() => onReject(item.id)}
              disabled={isActioning}
            >
              Reject
            </Button>
          </div>
        )}

        {item.reviewStatus === 'draft' && (
          <div className="flex gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="text-[11px] h-7 px-3"
              asChild
            >
              <a href={`/dashboard/history/${item.runId}`}>Preview</a>
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="text-[11px] h-7 px-3"
              onClick={() => onApprove(item.id)}
              disabled={isActioning}
            >
              Approve
            </Button>
          </div>
        )}

        {item.reviewStatus === 'approved' && (
          <div className="flex gap-1.5">
            {onPublish && (
              <Button
                size="sm"
                className="text-[11px] h-7 px-3"
                onClick={() => onPublish(item.id)}
              >
                Publish
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="text-[11px] h-7 px-3"
              asChild
            >
              <a href={`/dashboard/history/${item.runId}`}>Preview</a>
            </Button>
          </div>
        )}

        {item.reviewStatus === 'published' && (
          <div className="flex gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="text-[11px] h-7 px-3"
              asChild
            >
              <a href={`/dashboard/history/${item.runId}`}>Preview</a>
            </Button>
          </div>
        )}
      </div>
    </div>
  )
})
