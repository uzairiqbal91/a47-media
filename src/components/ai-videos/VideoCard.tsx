'use client'

import { useState, useRef, useEffect } from 'react'
import { Loader2, AlertCircle, X as XIcon } from 'lucide-react'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { MODEL_LABELS } from '@/lib/ai/ai-video-models'
import { categorizeVideoError } from '@/lib/ai/video-error-categories'
import { timeAgo, formatElapsed } from './utils'
import { cn } from '@/lib/utils'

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
}

function CardShell({ onClick, className, children }: { onClick: () => void; className?: string; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        'rounded-lg overflow-hidden bg-card border border-border cursor-pointer',
        'hover:border-editorial-ink/40',
        'transition-all duration-300',
        className
      )}
      onClick={onClick}
    >
      {children}
    </div>
  )
}

function MetadataBadges({ video }: { video: AiVideoGeneration }) {
  const duration = video.options?.duration as number | undefined
  const resolution = video.options?.resolution as string | undefined
  const ratio = video.options?.ratio as string | undefined
  const promptExtend = video.options?.prompt_extend === true
  const hasAudio = Boolean(video.options?.audioUrl)
  const badges = [duration && `${duration}s`, resolution, ratio, promptExtend ? 'Extend' : null, hasAudio ? 'Audio' : null].filter((b): b is string => Boolean(b))
  if (badges.length === 0) return null
  return (
    <div className="flex items-center gap-1.5 mt-1.5">
      {badges.map((badge) => (
        <span key={badge} className="text-xs text-muted-foreground bg-muted px-1.5 py-0.5 rounded-full">{badge}</span>
      ))}
    </div>
  )
}

export function VideoCard({ video, onClick }: Props) {
  // Processing state — shimmer card with spinner
  if (video.status === 'pending' || video.status === 'processing' || video.status === 'downloading') {
    return <ProcessingCard video={video} onClick={onClick} />
  }

  // Failed state
  if (video.status === 'failed') {
    return <FailedCard video={video} onClick={onClick} />
  }

  // Cancelled state
  if (video.status === 'cancelled') {
    return <CancelledCard video={video} onClick={onClick} />
  }

  // Completed state
  return <CompletedCard video={video} onClick={onClick} />
}

// ── Processing Card ──────────────────────────────────────────

function ProcessingCard({ video, onClick }: { video: AiVideoGeneration; onClick: () => void }) {
  const [elapsed, setElapsed] = useState('')

  useEffect(() => {
    const update = () => setElapsed(formatElapsed(video.created_at))
    update()
    const id = setInterval(update, 1_000)
    return () => clearInterval(id)
  }, [video.created_at])

  return (
    <CardShell onClick={onClick} className="bg-muted border-transparent">
      <div className="aspect-video relative animate-pulse bg-muted">
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
          <Loader2 className="h-6 w-6 text-muted-foreground animate-spin" />
          {video.queue_position != null && video.status === 'pending' && (
            <span className="text-xs text-muted-foreground">
              Position {video.queue_position}
            </span>
          )}
          {elapsed && (
            <span className="text-xs text-muted-foreground/60 tabular-nums">
              {elapsed}
            </span>
          )}
        </div>
      </div>
      <div className="p-3">
        <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
      </div>
    </CardShell>
  )
}

// ── Failed Card ──────────────────────────────────────────────

function FailedCard({ video, onClick }: { video: AiVideoGeneration; onClick: () => void }) {
  const { label } = categorizeVideoError(video.error_message, video.model)

  return (
    <CardShell onClick={onClick} className="bg-destructive/5 border-destructive/20">
      <div className="aspect-video relative flex flex-col items-center justify-center gap-1 p-4">
        <AlertCircle className="h-6 w-6 text-destructive" />
        <p className="text-xs text-destructive text-center line-clamp-2">{label}</p>
      </div>
      <div className="p-3">
        <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
        <div className="flex items-center gap-2 mt-1">
          {video.credits_refunded && (
            <span className="text-xs text-emerald-700">Credits refunded</span>
          )}
          <span className="text-xs text-muted-foreground">{timeAgo(video.created_at)}</span>
        </div>
      </div>
    </CardShell>
  )
}

// ── Cancelled Card ───────────────────────────────────────────

function CancelledCard({ video, onClick }: { video: AiVideoGeneration; onClick: () => void }) {
  return (
    <CardShell onClick={onClick} className="opacity-60">
      <div className="aspect-video relative flex items-center justify-center">
        <XIcon className="h-6 w-6 text-muted-foreground/40" />
      </div>
      <div className="p-3">
        <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
        <div className="flex items-center gap-2 mt-1">
          <span className="text-xs text-muted-foreground bg-muted px-1.5 py-0.5 rounded-full">Cancelled</span>
          {video.credits_refunded && (
            <span className="text-xs text-emerald-700">Credits refunded</span>
          )}
        </div>
      </div>
    </CardShell>
  )
}

// ── Completed Card ───────────────────────────────────────────

function CompletedCard({ video, onClick }: { video: AiVideoGeneration; onClick: () => void }) {
  const thumbRef = useRef<HTMLVideoElement>(null)
  // Pin URL on mount so background reupload URL swap doesn't restart playback
  const [pinnedUrl] = useState(() => video.video_url)

  if (!pinnedUrl) return null

  return (
    <CardShell onClick={onClick} className="group">
      <div
        className="aspect-video relative"
        onMouseEnter={() => { thumbRef.current?.play().catch(() => {}) }}
        onMouseLeave={() => {
          if (thumbRef.current) {
            thumbRef.current.pause()
            thumbRef.current.currentTime = 0
          }
        }}
      >
        <video
          ref={thumbRef}
          src={pinnedUrl}
          muted
          playsInline
          preload="metadata"
          className="w-full h-full object-cover"
        />
        {/* Play affordance. R3/AE1 — a phone has no hover, so below `lg` the badge is
            unconditionally visible over its own scrim rather than the whole thumbnail's;
            above `lg` the desktop reveal-on-hover is exactly what it was. */}
        <div className="absolute inset-0 bg-black/0 lg:group-hover:bg-black/40 transition-all duration-300 flex items-center justify-center pointer-events-none">
          <span
            role="img"
            aria-label="Play video"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white transition-opacity duration-300 lg:bg-transparent lg:opacity-0 lg:group-hover:opacity-100"
          >
            <svg className="h-6 w-6" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M8 5v14l11-7z" />
            </svg>
          </span>
        </div>
      </div>
      <div className="p-3">
        <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
        <div className="flex items-center gap-1.5 mt-1">
          <ModelBadge model={video.model} />
          <span className="text-xs text-muted-foreground">{timeAgo(video.created_at)}</span>
        </div>
        <MetadataBadges video={video} />
      </div>
    </CardShell>
  )
}
