'use client'

import { useState, useRef, useEffect } from 'react'
import { cn } from '@/lib/utils'
import { MODEL_LABELS, type AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { isIOS, copyToClipboard } from './utils'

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
      className="w-6 h-6 flex items-center justify-center shrink-0 rounded text-muted-foreground opacity-60 hover:opacity-100 hover:text-foreground transition-opacity"
    >
      {copied ? (
        <svg className="h-3 w-3 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
        </svg>
      ) : (
        <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
            d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2" />
        </svg>
      )}
    </button>
  )
}

// ── VideoRow Props ────────────────────────────────────────────

interface VideoRowProps {
  video: AiVideoGeneration
  isExpanded: boolean
  onToggleExpand: (id: string) => void
  onDelete: (id: string) => Promise<void>
  onRetry: (video: AiVideoGeneration) => void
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
        <div className="flex items-start gap-1">
          <p className="text-xs text-foreground line-clamp-2 flex-1">{video.prompt}</p>
          <CopyPromptButton prompt={video.prompt} />
        </div>
        <div className="flex items-center gap-2 mt-1">
          <span className="text-[10px] text-muted-foreground/70 bg-muted px-1.5 py-0.5 rounded-full">
            {MODEL_LABELS[video.model] ?? video.model}
          </span>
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

function FailedRow({ video, onDelete, onRetry }: {
  video: AiVideoGeneration
  onDelete: (id: string) => Promise<void>
  onRetry: (video: AiVideoGeneration) => void
}) {
  const [isDeleting, setIsDeleting] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)

  async function handleDelete(e: React.MouseEvent) {
    e.stopPropagation()
    if (showConfirm) {
      setIsDeleting(true)
      try { await onDelete(video.id) }
      finally { setIsDeleting(false) }
    } else {
      setShowConfirm(true)
    }
  }

  return (
    <div className="flex items-center gap-3 px-4 py-3">
      {/* Error thumb */}
      <div className="w-20 h-[52px] shrink-0 rounded overflow-hidden bg-destructive/10 flex items-center justify-center">
        <svg className="h-5 w-5 text-destructive/50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
            d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
        </svg>
      </div>

      {/* Prompt + error message */}
      <div className="flex-1 min-w-0">
        <div className="flex items-start gap-1">
          <p className="text-xs text-foreground line-clamp-2 flex-1">{video.prompt}</p>
          <CopyPromptButton prompt={video.prompt} />
        </div>
        {video.error_message && (
          <p className="text-[10px] text-muted-foreground/70 line-clamp-1 mt-0.5">{video.error_message}</p>
        )}
        <div className="flex items-center gap-2 mt-1">
          <span className="text-[10px] text-muted-foreground/70 bg-muted px-1.5 py-0.5 rounded-full">
            {MODEL_LABELS[video.model] ?? video.model}
          </span>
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
        {showConfirm ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleDelete}
              disabled={isDeleting}
              className="text-[10px] font-medium text-destructive hover:underline disabled:opacity-50"
            >
              {isDeleting ? '...' : 'Yes'}
            </button>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setShowConfirm(false) }}
              className="text-[10px] text-muted-foreground hover:underline"
            >
              No
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleDelete}
            className="p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
            title="Delete"
          >
            <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
            </svg>
          </button>
        )}
      </div>
    </div>
  )
}

// ── Completed Row ─────────────────────────────────────────────

export function VideoRow({ video, isExpanded, onToggleExpand, onDelete, onRetry }: VideoRowProps) {
  const [copiedLink, setCopiedLink] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const rowButtonRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const thumbRef = useRef<HTMLVideoElement>(null)

  // Delegate in-progress and failed to sub-components
  if (video.status === 'pending' || video.status === 'processing' || video.status === 'downloading') {
    return <InProgressRow video={video} onDelete={onDelete} />
  }
  if (video.status === 'failed') {
    return <FailedRow video={video} onDelete={onDelete} onRetry={onRetry} />
  }
  if (!video.video_url) return null

  async function handleCopyLink(e: React.MouseEvent) {
    e.stopPropagation()
    if (!video.video_url) return
    try {
      await copyToClipboard(video.video_url)
      setCopiedLink(true)
      setTimeout(() => setCopiedLink(false), 1500)
    } catch {
      // Clipboard unavailable
    }
  }

  async function handleDelete(e: React.MouseEvent) {
    e.stopPropagation()
    if (showConfirm) {
      setIsDeleting(true)
      try { await onDelete(video.id) }
      finally { setIsDeleting(false) }
    } else {
      setShowConfirm(true)
    }
  }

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
          onMouseEnter={() => thumbRef.current?.play()}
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
          <div className="flex items-start gap-1">
            <p className="text-xs text-foreground line-clamp-2 flex-1">{video.prompt}</p>
            <CopyPromptButton prompt={video.prompt} />
          </div>
          <div className="flex items-center gap-2 mt-1">
            <span className="text-[10px] text-muted-foreground/70 bg-muted px-1.5 py-0.5 rounded-full">
              {MODEL_LABELS[video.model] ?? video.model}
            </span>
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
            <a
              href={video.video_url}
              download
              onClick={e => e.stopPropagation()}
              title="Download"
              className="p-1.5 rounded text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
            </a>
          )}

          {/* Copy link */}
          <button
            type="button"
            onClick={handleCopyLink}
            title="Copy link"
            className={cn(
              'p-1.5 rounded transition-colors',
              copiedLink ? 'text-green-500' : 'text-muted-foreground hover:text-foreground hover:bg-muted'
            )}
          >
            <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              {copiedLink
                ? <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                : <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                    d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2" />
              }
            </svg>
          </button>

          {/* Delete */}
          {showConfirm ? (
            <div className="flex items-center gap-1 px-1">
              <button type="button" onClick={handleDelete} disabled={isDeleting}
                className="text-[10px] font-medium text-destructive hover:underline disabled:opacity-50">
                {isDeleting ? '...' : 'Yes'}
              </button>
              <button type="button" onClick={(e) => { e.stopPropagation(); setShowConfirm(false) }}
                className="text-[10px] text-muted-foreground hover:underline">
                No
              </button>
            </div>
          ) : (
            <button type="button" onClick={handleDelete} title="Delete"
              className="p-1.5 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors">
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* ── Expanded content — keep-alive via CSS hidden (never unmounted) ── */}
      <div className={isExpanded ? 'block border-t border-border/50 bg-muted/20' : 'hidden'}>
        <div className="px-4 py-4 space-y-3">
          {/* Full prompt */}
          <div className="flex items-start gap-2">
            <p className="text-xs text-foreground leading-relaxed flex-1">{video.prompt}</p>
            <CopyPromptButton prompt={video.prompt} />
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
              <a
                href={video.video_url}
                download
                className="inline-flex items-center gap-1.5 rounded-md border border-input bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent transition-colors"
              >
                <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                Download
              </a>
            )}

            <button
              type="button"
              onClick={handleCopyLink}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors',
                copiedLink
                  ? 'text-green-600 border-green-300 bg-green-50'
                  : 'border-input bg-background text-foreground hover:bg-accent'
              )}
            >
              {copiedLink ? (
                <>
                  <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                  Copied!
                </>
              ) : (
                <>
                  <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                      d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2" />
                  </svg>
                  Copy link
                </>
              )}
            </button>

            <div className="ml-auto flex items-center gap-1.5">
              <span className="text-[10px] text-muted-foreground/60">{timeAgo(video.created_at)}</span>
              {showConfirm ? (
                <div className="flex items-center gap-1">
                  <span className="text-[10px] text-muted-foreground">Delete?</span>
                  <button type="button" onClick={handleDelete} disabled={isDeleting}
                    className="text-[10px] font-medium text-destructive hover:underline disabled:opacity-50">
                    {isDeleting ? '...' : 'Yes'}
                  </button>
                  <button type="button" onClick={(e) => { e.stopPropagation(); setShowConfirm(false) }}
                    className="text-[10px] text-muted-foreground hover:underline">
                    No
                  </button>
                </div>
              ) : (
                <button type="button" onClick={handleDelete} title="Delete"
                  className="p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors">
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                      d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
