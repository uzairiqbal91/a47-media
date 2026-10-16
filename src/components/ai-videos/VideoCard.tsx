'use client'

import { useState, useRef, useEffect } from 'react'
import { AlertCircle, ImageIcon, X as XIcon } from 'lucide-react'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { GenerationWaves } from '@/components/shared/GenerationWaves'
import { categorizeVideoError } from '@/lib/ai/video-error-categories'
import { formatElapsed } from './utils'
import { videoModelDisplay } from '@/lib/ai/ai-video-models'
import { cn } from '@/lib/utils'
import { isSubmitIndeterminate } from '@/lib/ai/submit-indeterminate'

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

function creationDate(createdAt: string) {
  const date = new Date(createdAt)
  if (Number.isNaN(date.getTime())) return 'Date unavailable'
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date)
}

function VideoListDetails({ video }: { video: AiVideoGeneration }) {
  const title = video.display_name?.trim() || video.prompt
  const model = videoModelDisplay(video.model)?.label ?? video.model
  const duration = typeof video.duration_sec === 'number'
    ? `${video.duration_sec}s`
    : typeof video.options.duration === 'number'
      ? `${video.options.duration}s`
      : undefined
  const specifications = [duration, video.options.resolution, video.options.ratio]
    .filter((value): value is string | number => typeof value === 'string' || typeof value === 'number')
    .join(' · ')

  return (
    <div className="flex min-w-0 flex-1 flex-col justify-center gap-1 px-4 py-3">
      <p className="line-clamp-1 text-sm font-medium text-foreground">{title}</p>
      <p className="line-clamp-1 text-xs text-muted-foreground">
        <span>{model}</span>{specifications && <span> · {specifications}</span>}
      </p>
      <time dateTime={video.created_at} className="text-xs text-muted-foreground">{creationDate(video.created_at)}</time>
    </div>
  )
}

const STILL_WORKING_LABEL = 'Still working on your video'

function ProcessingCard({ video, onClick, view }: { video: AiVideoGeneration; onClick: () => void; view: 'grid' | 'list' }) {
  const [elapsed, setElapsed] = useState('')
  // The submit got no answer and we are confirming with the provider (ENG-1335).
  const checking = isSubmitIndeterminate(video.options)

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
        aria-label={checking ? STILL_WORKING_LABEL : 'Video generation in progress'}
        className={cn(thumbnailFrameClass(view), 'generation-canvas isolate')}
      >
        <GenerationWaves />
        <div className="absolute inset-0 z-10 flex items-center justify-center">
          <div aria-hidden="true" className="rounded-xl border border-border/70 bg-background/75 px-3 py-2 text-center shadow-sm backdrop-blur-sm">
            <p className="text-xs font-medium text-foreground">{checking ? STILL_WORKING_LABEL : 'Generating'}</p>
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
      {view === 'list' && <VideoListDetails video={video} />}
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
      {view === 'list' && <VideoListDetails video={video} />}
    </CardShell>
  )
}

function CancelledCard({ video, onClick, view }: { video: AiVideoGeneration; onClick: () => void; view: 'grid' | 'list' }) {
  return (
    <CardShell onClick={onClick} label={`Open video: ${video.prompt}`} view={view} className="opacity-60">
      <div data-testid="video-thumbnail" className={cn(thumbnailFrameClass(view), 'flex items-center justify-center')}>
        <XIcon className="h-6 w-6 text-muted-foreground/40" />
      </div>
      {view === 'list' && <VideoListDetails video={video} />}
    </CardShell>
  )
}

function CompletedCard({ video, onClick, view }: { video: AiVideoGeneration; onClick: () => void; view: 'grid' | 'list' }) {
  const thumbRef = useRef<HTMLVideoElement>(null)
  // Pin URL on mount so background reupload URL swap doesn't restart playback
  const [pinnedUrl] = useState(() => video.video_url)
  const [previewFailed, setPreviewFailed] = useState(false)

  // Create → Video server-renders these cards. A dead link can fail before hydration,
  // so the error event is already gone and only the media element's error remains.
  useEffect(() => {
    if (thumbRef.current?.error) setPreviewFailed(true)
  }, [])

  if (!pinnedUrl) return null

  if (previewFailed) {
    return (
      <CardShell onClick={onClick} label={`Open video: ${video.prompt}`} view={view} className="opacity-70">
        <div data-testid="video-thumbnail" className={cn(thumbnailFrameClass(view), 'flex flex-col items-center justify-center gap-2 text-muted-foreground')}>
          <ImageIcon className="h-7 w-7" aria-hidden="true" />
          <span className="text-xs font-medium">Preview unavailable</span>
        </div>
        {view === 'list' && <VideoListDetails video={video} />}
      </CardShell>
    )
  }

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
          onError={() => setPreviewFailed(true)}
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
      {view === 'list' && <VideoListDetails video={video} />}
    </CardShell>
  )
}
