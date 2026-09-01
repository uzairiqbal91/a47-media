'use client'

import { useState, useRef, useEffect } from 'react'
import { AlertCircle, X as XIcon } from 'lucide-react'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { MODEL_LABELS } from '@/lib/ai/ai-video-models'
import { GenerationWaves } from '@/components/shared/GenerationWaves'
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
  view?: 'grid' | 'list'
}

function CardShell({ onClick, label, view, className, children }: { onClick: () => void; label: string; view: 'grid' | 'list'; className?: string; children: React.ReactNode }) {
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={label}
      className={cn(
        'rounded-lg overflow-hidden bg-card border border-border cursor-pointer',
        'hover:border-editorial-ink/40',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
        'transition-all duration-300',
        view === 'list' && 'flex min-h-24 items-stretch',
        className
      )}
      onClick={onClick}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onClick()
        }
      }}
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

export function VideoCard({ video, onClick, view = 'grid' }: Props) {
  if (video.status === 'pending' || video.status === 'processing' || video.status === 'downloading') {
    return <ProcessingCard video={video} onClick={onClick} view={view} />
  }

  if (video.status === 'failed') {
    return <FailedCard video={video} onClick={onClick} view={view} />
  }

  if (video.status === 'cancelled') {
    return <CancelledCard video={video} onClick={onClick} view={view} />
  }

  return <CompletedCard video={video} onClick={onClick} view={view} />
}

function thumbnailFrameClass(view: 'grid' | 'list') {
  return view === 'list'
    ? 'relative h-24 w-40 shrink-0 overflow-hidden bg-muted'
    : 'relative aspect-video w-full overflow-hidden bg-muted'
}

function detailsClass(view: 'grid' | 'list') {
  return cn('min-w-0 p-3', view === 'list' && 'flex-1')
}

function ProcessingCard({ video, onClick, view }: { video: AiVideoGeneration; onClick: () => void; view: 'grid' | 'list' }) {
  const [elapsed, setElapsed] = useState('')

  useEffect(() => {
    const update = () => setElapsed(formatElapsed(video.created_at))
    update()
    const id = setInterval(update, 1_000)
    return () => clearInterval(id)
  }, [video.created_at])

  return (
    <CardShell onClick={onClick} label={`Open video: ${video.prompt}`} view={view} className="border-transparent bg-muted">
      <div
        data-testid="video-thumbnail"
        role="status"
        aria-live="polite"
        aria-label="Video generation in progress"
        className={cn(thumbnailFrameClass(view), 'generation-canvas isolate')}
      >
        <GenerationWaves />
        <div className="absolute inset-0 z-10 flex items-center justify-center">
          <div aria-hidden="true" className="rounded-xl border border-border/70 bg-background/75 px-3 py-2 text-center shadow-sm backdrop-blur-sm">
            <p className="text-xs font-medium text-foreground">Generating</p>
            {video.queue_position != null && video.status === 'pending' && (
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Position {video.queue_position}
              </p>
            )}
            {elapsed && (
              <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                {elapsed}
              </p>
            )}
          </div>
        </div>
      </div>
      <div className={detailsClass(view)}>
        <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
      </div>
    </CardShell>
  )
}

function FailedCard({ video, onClick, view }: { video: AiVideoGeneration; onClick: () => void; view: 'grid' | 'list' }) {
  const { label } = categorizeVideoError(video.error_message, video.model)

  return (
    <CardShell onClick={onClick} label={`Open video: ${video.prompt}`} view={view} className="border-destructive/20 bg-destructive/5">
      <div data-testid="video-thumbnail" className={cn(thumbnailFrameClass(view), 'flex flex-col items-center justify-center gap-1 p-4')}>
        <AlertCircle className="h-6 w-6 text-destructive" />
        <p className="text-xs text-destructive text-center line-clamp-2">{label}</p>
      </div>
      <div className={detailsClass(view)}>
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

function CancelledCard({ video, onClick, view }: { video: AiVideoGeneration; onClick: () => void; view: 'grid' | 'list' }) {
  return (
    <CardShell onClick={onClick} label={`Open video: ${video.prompt}`} view={view} className="opacity-60">
      <div data-testid="video-thumbnail" className={cn(thumbnailFrameClass(view), 'flex items-center justify-center')}>
        <XIcon className="h-6 w-6 text-muted-foreground/40" />
      </div>
      <div className={detailsClass(view)}>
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

function CompletedCard({ video, onClick, view }: { video: AiVideoGeneration; onClick: () => void; view: 'grid' | 'list' }) {
  const thumbRef = useRef<HTMLVideoElement>(null)
  // Pin URL on mount so background reupload URL swap doesn't restart playback
  const [pinnedUrl] = useState(() => video.video_url)

  if (!pinnedUrl) return null

  return (
    <CardShell onClick={onClick} label={`Open video: ${video.prompt}`} view={view} className="group">
      <div
        data-testid="video-thumbnail"
        className={thumbnailFrameClass(view)}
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
          data-testid="video-preview"
          className="h-full w-full object-cover"
        />
        <div className="absolute inset-0 bg-black/0 lg:group-hover:bg-black/40 transition-all duration-300 flex items-center justify-center pointer-events-none">
          <span
            role="img"
            aria-label="Play video"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white transition-opacity duration-300 lg:bg-transparent lg:opacity-0 lg:group-hover:opacity-100"
          >
            <svg
              className="h-6 w-6"
              fill="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path d="M8 5v14l11-7z" />
            </svg>
          </span>
        </div>
      </div>
      <div className={detailsClass(view)}>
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
