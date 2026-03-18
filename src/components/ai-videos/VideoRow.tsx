'use client'

import { useState, useRef, useEffect } from 'react'
import { MODEL_LABELS, type AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { isIOS, copyToClipboard, downloadFile } from './utils'
import { categorizeVideoError } from '@/lib/ai/video-error-categories'

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}

function formatElapsed(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const secs = Math.floor(diff / 1_000)
  const mins = Math.floor(secs / 60)
  const remainSecs = secs % 60
  return mins > 0 ? `${mins}m ${remainSecs}s` : `${secs}s`
}

// ── Copy Prompt Button ────────────────────────────────────────

function CopyPromptButton({ prompt }: { prompt: string }) {
  const [copied, setCopied] = useState(false)

  async function handleCopy(e: React.MouseEvent) {
    e.stopPropagation()
    try {
      await copyToClipboard(prompt)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard unavailable
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label="Copy prompt"
      className="inline-flex items-center gap-1 shrink-0 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
    >
      {copied ? (
        <>
          <svg className="h-3 w-3 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
          </svg>
          <span className="text-green-500">Copied!</span>
        </>
      ) : (
        <>
          <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
              d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2" />
          </svg>
          <span>Copy prompt</span>
        </>
      )}
    </button>
  )
}

// ── Reuse Prompt Button ───────────────────────────────────────

function ReusePromptButton({ video, onRetry }: { video: AiVideoGeneration; onRetry: (video: AiVideoGeneration) => void }) {
  function handleReuse(e: React.MouseEvent) {
    e.stopPropagation()
    onRetry(video)
  }

  return (
    <button
      type="button"
      onClick={handleReuse}
      aria-label="Reuse prompt"
      className="inline-flex items-center gap-1 shrink-0 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
    >
      <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M4 4v5h4.586M20 20v-5h-4.586M4.929 9A8 8 0 0119.07 9M19.071 15A8 8 0 014.93 15" />
      </svg>
      <span>Reuse prompt</span>
    </button>
  )
}

// ── Delete Confirm Button ─────────────────────────────────────

function DeleteConfirmButton({ id, onDelete, size = 'normal' }: {
  id: string
  onDelete: (id: string) => Promise<void>
  size?: 'normal' | 'compact'
}) {
  const [isDeleting, setIsDeleting] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)

  async function handleDelete(e: React.MouseEvent) {
    e.stopPropagation()
    if (showConfirm) {
      setIsDeleting(true)
      try { await onDelete(id) }
      finally { setIsDeleting(false) }
    } else {
      setShowConfirm(true)
    }
  }

  if (showConfirm) {
    return (
      <div className="flex items-center gap-1">
        {size === 'normal' && <span className="text-[10px] text-muted-foreground">Delete?</span>}
        <button type="button" onClick={handleDelete} disabled={isDeleting}
          className="text-[10px] font-medium text-destructive hover:underline disabled:opacity-50">
          {isDeleting ? '...' : 'Yes'}
        </button>
        <button type="button" onClick={(e) => { e.stopPropagation(); setShowConfirm(false) }}
          className="text-[10px] text-muted-foreground hover:underline">
          No
        </button>
      </div>
    )
  }

  return (
    <button type="button" onClick={handleDelete} title="Delete"
      className={`${size === 'compact' ? 'p-1' : 'p-1.5'} rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors`}>
      <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
      </svg>
    </button>
  )
}

// ── Helpers ──────────────────────────────────────────────────

/** Extract first available image URL from video options for thumbnail display */
function getOptionsThumbnail(video: AiVideoGeneration): string | null {
  const opts = video.options as Record<string, unknown> | null
  if (!opts) return null
  const url = (opts.firstFrameUrl ?? opts.referenceImageUrl ?? null) as string | null
  return url || null
}

// ── VideoRow Props ────────────────────────────────────────────

interface VideoRowProps {
  video: AiVideoGeneration
  isExpanded: boolean
  onToggleExpand: (id: string) => void
  onDelete: (id: string) => Promise<void>
  onRetry: (video: AiVideoGeneration) => void
  onRefine: (video: AiVideoGeneration) => void
}

// ── In-Progress Row ───────────────────────────────────────────

function InProgressRow({ video, onDelete }: { video: AiVideoGeneration; onDelete: (id: string) => Promise<void> }) {
  const [elapsed, setElapsed] = useState('')

  useEffect(() => {
    const update = () => setElapsed(formatElapsed(video.created_at))
    update()
    const id = setInterval(update, 1_000)
    return () => clearInterval(id)
  }, [video.created_at])

  return (
    <div className="flex items-center gap-3 px-4 py-3">
      {/* Shimmer thumb */}
      <div className="w-20 h-[52px] shrink-0 rounded overflow-hidden bg-muted relative motion-safe:animate-pulse">
        <div className="absolute inset-0 flex items-center justify-center">
          <svg className="h-4 w-4 text-muted-foreground/40 animate-spin" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
        </div>
      </div>

      {/* Prompt + elapsed */}
      <div className="flex-1 min-w-0">
        <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
        <div className="flex items-center gap-2 mt-1">
          <span className="text-[10px] text-muted-foreground/70 bg-muted px-1.5 py-0.5 rounded-full">
            {MODEL_LABELS[video.model] ?? video.model}
          </span>
          <CopyPromptButton prompt={video.prompt} />
          {video.queue_position != null && video.status === 'pending' && (
            <span className="text-[10px] text-muted-foreground/60">
              Position {video.queue_position} in queue
            </span>
          )}
          {elapsed && (
            <span className="text-[10px] text-muted-foreground/60 tabular-nums" aria-hidden="true">
              {elapsed}
            </span>
          )}
        </div>
      </div>

      {/* Cancel */}
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onDelete(video.id) }}
        className="shrink-0 text-xs text-muted-foreground hover:text-destructive transition-colors px-2 py-1"
      >
        Cancel
      </button>
    </div>
  )
}

// ── Failed Row ────────────────────────────────────────────────

function FailedRow({ video, onDelete, onRetry, onRefine }: {
  video: AiVideoGeneration
  onDelete: (id: string) => Promise<void>
  onRetry: (video: AiVideoGeneration) => void
  onRefine: (video: AiVideoGeneration) => void
}) {
  const thumbUrl = getOptionsThumbnail(video)
  const { label, suggestion } = categorizeVideoError(video.error_message)

  return (
    <div className="flex items-center gap-3 px-4 py-3">
      {/* Thumbnail or error icon */}
      {thumbUrl ? (
        <div className="w-20 h-[52px] shrink-0 rounded overflow-hidden bg-black relative">
          <img src={thumbUrl} alt="" className="w-full h-full object-cover" />
          <div className="absolute inset-0 bg-destructive/20 flex items-center justify-center">
            <svg className="h-4 w-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
            </svg>
          </div>
        </div>
      ) : (
        <div className="w-20 h-[52px] shrink-0 rounded overflow-hidden bg-destructive/10 flex items-center justify-center">
          <svg className="h-5 w-5 text-destructive/50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
              d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
          </svg>
        </div>
      )}

      {/* Prompt + friendly error */}
      <div className="flex-1 min-w-0">
        <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
        <p className="text-[10px] text-destructive font-medium mt-0.5">{label}</p>
        <p className="text-[10px] text-muted-foreground/70 mt-0.5">{suggestion}</p>
        <div className="flex items-center gap-2 mt-1">
          <span className="text-[10px] text-muted-foreground/70 bg-muted px-1.5 py-0.5 rounded-full">
            {MODEL_LABELS[video.model] ?? video.model}
          </span>
          {video.credits_refunded && (
            <span className="text-[10px] text-green-600 dark:text-green-400">Credits refunded</span>
          )}
          <CopyPromptButton prompt={video.prompt} />
          <span className="text-[10px] text-muted-foreground/60">{timeAgo(video.created_at)}</span>
        </div>
      </div>

      {/* Actions */}
      <div className="shrink-0 flex items-center gap-1.5">
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onRetry(video) }}
          className="text-xs border border-border rounded-md px-2 py-1 text-foreground hover:bg-accent transition-colors"
        >
          Retry
        </button>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onRefine(video) }}
          className="text-xs border border-border rounded-md px-2 py-1 text-foreground hover:bg-accent transition-colors"
        >
          Refine
        </button>
        <DeleteConfirmButton id={video.id} onDelete={onDelete} size="compact" />
      </div>
    </div>
  )
}

// ── Cancelled Row ─────────────────────────────────────────────

function CancelledRow({ video, onDelete, onRetry }: {
  video: AiVideoGeneration
  onDelete: (id: string) => Promise<void>
  onRetry: (video: AiVideoGeneration) => void
}) {
  const thumbUrl = getOptionsThumbnail(video)

  return (
    <div className="flex items-center gap-3 px-4 py-3">
      {/* Thumbnail or cancelled icon */}
      {thumbUrl ? (
        <div className="w-20 h-[52px] shrink-0 rounded overflow-hidden bg-black relative">
          <img src={thumbUrl} alt="" className="w-full h-full object-cover opacity-60" />
          <div className="absolute inset-0 flex items-center justify-center">
            <svg className="h-4 w-4 text-white/80" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </div>
        </div>
      ) : (
        <div className="w-20 h-[52px] shrink-0 rounded overflow-hidden bg-muted/50 flex items-center justify-center">
          <svg className="h-5 w-5 text-muted-foreground/40" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </div>
      )}

      {/* Prompt + cancelled label */}
      <div className="flex-1 min-w-0">
        <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
        <div className="flex items-center gap-2 mt-1">
          <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded-full">Cancelled</span>
          <span className="text-[10px] text-muted-foreground/70 bg-muted px-1.5 py-0.5 rounded-full">
            {MODEL_LABELS[video.model] ?? video.model}
          </span>
          {video.credits_refunded && (
            <span className="text-[10px] text-green-600 dark:text-green-400">Credits refunded</span>
          )}
          <CopyPromptButton prompt={video.prompt} />
          <span className="text-[10px] text-muted-foreground/60">{timeAgo(video.created_at)}</span>
        </div>
      </div>

      {/* Actions */}
      <div className="shrink-0 flex items-center gap-1.5">
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onRetry(video) }}
          className="text-xs border border-border rounded-md px-2 py-1 text-foreground hover:bg-accent transition-colors"
        >
          Retry
        </button>
        <DeleteConfirmButton id={video.id} onDelete={onDelete} size="compact" />
      </div>
    </div>
  )
}

// ── Completed Row ─────────────────────────────────────────────

export function VideoRow({ video, isExpanded, onToggleExpand, onDelete, onRetry, onRefine }: VideoRowProps) {
  const rowButtonRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const thumbRef = useRef<HTMLVideoElement>(null)

  // Delegate in-progress and failed to sub-components
  if (video.status === 'pending' || video.status === 'processing' || video.status === 'downloading') {
    return <InProgressRow video={video} onDelete={onDelete} />
  }
  if (video.status === 'failed') {
    return <FailedRow video={video} onDelete={onDelete} onRetry={onRetry} onRefine={onRefine} />
  }
  if (video.status === 'cancelled') {
    return <CancelledRow video={video} onDelete={onDelete} onRetry={onRetry} />
  }
  if (!video.video_url) return null

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape' && isExpanded) {
      onToggleExpand(video.id)
      rowButtonRef.current?.focus()
    }
  }

  function handleToggle() {
    onToggleExpand(video.id)
  }

  return (
    <div
      className="group"
      onKeyDown={handleKeyDown}
    >
      {/* ── Collapsed header row (always visible) ── */}
      <div
        ref={rowButtonRef}
        role="button"
        tabIndex={0}
        onClick={handleToggle}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            handleToggle()
          }
        }}
        aria-expanded={isExpanded}
        className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-muted/40 transition-colors focus:outline-none focus-visible:bg-muted/40 cursor-pointer"
      >
        {/* Thumbnail */}
        <div
          className="w-20 h-[52px] shrink-0 rounded overflow-hidden bg-black relative"
          onClick={(e) => e.stopPropagation()}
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
            src={video.video_url}
            muted
            playsInline
            preload="metadata"
            className="w-full h-full object-cover"
          />
          {/* Expand indicator */}
          <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity bg-black/30">
            <svg className="h-4 w-4 text-white" fill="currentColor" viewBox="0 0 24 24">
              <path d={isExpanded ? 'M19 9l-7 7-7-7' : 'M8 5v14l11-7z'} />
            </svg>
          </div>
        </div>

        {/* Prompt text + copy */}
        <div className="flex-1 min-w-0">
          <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
          <div className="flex items-center gap-2 mt-1">
            <span className="text-[10px] text-muted-foreground/70 bg-muted px-1.5 py-0.5 rounded-full">
              {MODEL_LABELS[video.model] ?? video.model}
            </span>
            <CopyPromptButton prompt={video.prompt} />
            <ReusePromptButton video={video} onRetry={onRetry} />
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onRefine(video) }}
              className="inline-flex items-center gap-1 shrink-0 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" />
              </svg>
              <span>Refine</span>
            </button>
            <span className="text-[10px] text-muted-foreground/60">{timeAgo(video.created_at)}</span>
          </div>
        </div>

        {/* Collapsed action icons */}
        <div className="shrink-0 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity" onClick={e => e.stopPropagation()}>
          {/* Download */}
          {isIOS() ? (
            <a
              href={video.video_url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={e => e.stopPropagation()}
              title="Tap and hold to save on iOS"
              className="p-1.5 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
            </a>
          ) : (
            <button
              type="button"
              onClick={e => { e.stopPropagation(); downloadFile(video.video_url!, `ai-video-${video.id.slice(0, 8)}.mp4`) }}
              title="Download"
              className="p-1.5 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
            </button>
          )}

          {/* Delete */}
          <DeleteConfirmButton id={video.id} onDelete={onDelete} />
        </div>
      </div>

      {/* ── Expanded content — keep-alive via CSS hidden (never unmounted) ── */}
      <div className={isExpanded ? 'block border-t border-border/50 bg-muted/20' : 'hidden'}>
        <div className="px-4 py-4 space-y-3">
          {/* Full prompt */}
          <div className="flex items-start gap-2">
            <p className="text-xs text-foreground leading-relaxed flex-1">{video.prompt}</p>
            <div className="flex items-center gap-1 shrink-0">
              <CopyPromptButton prompt={video.prompt} />
              <ReusePromptButton video={video} onRetry={onRetry} />
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onRefine(video) }}
                className="inline-flex items-center gap-1 shrink-0 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
              >
                <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                    d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" />
                </svg>
                <span>Refine</span>
              </button>
            </div>
          </div>

          {/* Video player */}
          <div className="rounded-lg overflow-hidden bg-black">
            <video
              ref={videoRef}
              src={video.video_url}
              controls
              playsInline
              preload="metadata"
              className="w-full max-h-[360px] object-contain mx-auto block"
            />
          </div>

          {/* Actions row */}
          <div className="flex items-center gap-2 flex-wrap">
            {isIOS() ? (
              <a
                href={video.video_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md border border-input bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent transition-colors"
              >
                <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                Save
              </a>
            ) : (
              <button
                type="button"
                onClick={() => downloadFile(video.video_url!, `ai-video-${video.id.slice(0, 8)}.mp4`)}
                className="inline-flex items-center gap-1.5 rounded-md border border-input bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent transition-colors"
              >
                <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                Download
              </button>
            )}

            <div className="ml-auto flex items-center gap-1.5">
              <span className="text-[10px] text-muted-foreground/60">{timeAgo(video.created_at)}</span>
              <DeleteConfirmButton id={video.id} onDelete={onDelete} size="normal" />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
