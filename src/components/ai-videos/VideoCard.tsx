'use client'

import { useState, useRef, useEffect } from 'react'
import { Loader2, AlertCircle } from 'lucide-react'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { MODEL_LABELS } from '@/lib/ai/ai-video-models'
import { categorizeVideoError } from '@/lib/ai/video-error-categories'
import { timeAgo, formatElapsed } from './utils'

function ModelBadge({ model }: { model: string }) {
  const label = MODEL_LABELS[model] ?? model
  return (
    <span className="inline-block rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
      {label}
    </span>
  )
}

interface Props {
  video: AiVideoGeneration
  onClick: () => void
  compact?: boolean
}

export function VideoCard({ video, onClick, compact = false }: Props) {
  // Processing state — shimmer card with spinner
  if (video.status === 'pending' || video.status === 'processing' || video.status === 'downloading') {
    return <ProcessingCard video={video} onClick={onClick} compact={compact} />
  }

  // Failed state
  if (video.status === 'failed') {
    return <FailedCard video={video} onClick={onClick} compact={compact} />
  }

  // Cancelled state
  if (video.status === 'cancelled') {
    return <CancelledCard video={video} onClick={onClick} compact={compact} />
  }

  // Completed state
  return <CompletedCard video={video} onClick={onClick} compact={compact} />
}

// ── Processing Card ──────────────────────────────────────────

function ProcessingCard({ video, onClick, compact }: { video: AiVideoGeneration; onClick: () => void; compact?: boolean }) {
  const [elapsed, setElapsed] = useState('')

  useEffect(() => {
    const update = () => setElapsed(formatElapsed(video.created_at))
    update()
    const id = setInterval(update, 1_000)
    return () => clearInterval(id)
  }, [video.created_at])

  return (
    <div
      className="rounded-lg overflow-hidden bg-muted cursor-pointer"
      onClick={onClick}
    >
      <div className="aspect-video relative animate-pulse bg-muted">
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
          <Loader2 className="h-6 w-6 text-muted-foreground animate-spin" />
          {video.queue_position != null && video.status === 'pending' && (
            <span className="text-[10px] text-muted-foreground">
              Position {video.queue_position}
            </span>
          )}
          {elapsed && (
            <span className="text-[10px] text-muted-foreground/60 tabular-nums">
              {elapsed}
            </span>
          )}
        </div>
      </div>
      {!compact && (
        <div className="p-2">
          <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
        </div>
      )}
    </div>
  )
}

// ── Failed Card ──────────────────────────────────────────────

function FailedCard({ video, onClick, compact }: { video: AiVideoGeneration; onClick: () => void; compact?: boolean }) {
  const { label } = categorizeVideoError(video.error_message)

  return (
    <div
      className="rounded-lg overflow-hidden bg-destructive/5 border border-destructive/20 cursor-pointer"
      onClick={onClick}
    >
      <div className="aspect-video relative flex flex-col items-center justify-center gap-1 p-4">
        <AlertCircle className="h-6 w-6 text-destructive" />
        <p className="text-[10px] text-destructive text-center line-clamp-2">{label}</p>
      </div>
      {!compact && (
        <div className="p-2">
          <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
          <div className="flex items-center gap-2 mt-1">
            {video.credits_refunded && (
              <span className="text-[10px] text-green-600">Credits refunded</span>
            )}
            <span className="text-[10px] text-muted-foreground">{timeAgo(video.created_at)}</span>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Cancelled Card ───────────────────────────────────────────

function CancelledCard({ video, onClick, compact }: { video: AiVideoGeneration; onClick: () => void; compact?: boolean }) {
  return (
    <div
      className="rounded-lg overflow-hidden bg-muted/50 cursor-pointer opacity-60"
      onClick={onClick}
    >
      <div className="aspect-video relative flex items-center justify-center">
        <svg className="h-6 w-6 text-muted-foreground/40" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </div>
      {!compact && (
        <div className="p-2">
          <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
          <div className="flex items-center gap-2 mt-1">
            <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded-full">Cancelled</span>
            {video.credits_refunded && (
              <span className="text-[10px] text-green-600">Credits refunded</span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ── Completed Card ───────────────────────────────────────────

function CompletedCard({ video, onClick, compact }: { video: AiVideoGeneration; onClick: () => void; compact?: boolean }) {
  const thumbRef = useRef<HTMLVideoElement>(null)
  // Pin URL on mount so background reupload URL swap doesn't restart playback
  const [pinnedUrl] = useState(() => video.video_url)

  if (!pinnedUrl) return null

  return (
    <div
      className="group rounded-lg overflow-hidden bg-muted cursor-pointer"
      onClick={onClick}
      onMouseEnter={() => { thumbRef.current?.play().catch(() => {}) }}
      onMouseLeave={() => {
        if (thumbRef.current) {
          thumbRef.current.pause()
          thumbRef.current.currentTime = 0
        }
      }}
    >
      <div className="aspect-video relative">
        <video
          ref={thumbRef}
          src={pinnedUrl}
          muted
          playsInline
          preload="metadata"
          className="w-full h-full object-cover"
        />
        {/* Hover overlay with play icon */}
        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/40 transition-colors duration-200 flex items-center justify-center">
          <svg
            className="h-8 w-8 text-white opacity-0 group-hover:opacity-100 transition-opacity duration-200"
            fill="currentColor"
            viewBox="0 0 24 24"
          >
            <path d="M8 5v14l11-7z" />
          </svg>
        </div>
      </div>
      {!compact && (
        <div className="p-2">
          <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
          <div className="flex items-center gap-1.5 mt-1">
            <ModelBadge model={video.model} />
            <span className="text-[10px] text-muted-foreground">{timeAgo(video.created_at)}</span>
          </div>
        </div>
      )}
    </div>
  )
}
