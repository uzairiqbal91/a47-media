'use client'

import { useState, useRef, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import { MODEL_LABELS, type AiVideoGeneration } from '@/lib/ai/ai-video-models'
import type { SubmitFormData } from './AiVideoStudio'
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



function PromptText({ prompt }: { prompt: string }) {
  const [expanded, setExpanded] = useState(false)
  const [copied, setCopied] = useState(false)
  const isLong = prompt.length > 80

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
    <div className="group/prompt relative">
      <button type="button" onClick={() => isLong && setExpanded(v => !v)} className={cn('text-left w-full', isLong && 'cursor-pointer')}>
        <p className={cn('text-xs text-muted-foreground leading-relaxed pr-5', !expanded && 'line-clamp-2')}>
          {prompt}
        </p>
      </button>
      <button
        type="button"
        onClick={handleCopy}
        title="Copy prompt"
        className="absolute top-0 right-0 opacity-0 group-hover/prompt:opacity-100 transition-opacity p-0.5 rounded text-muted-foreground hover:text-foreground"
      >
        {copied ? (
          <svg className="h-3 w-3 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
          </svg>
        ) : (
          <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2" />
          </svg>
        )}
      </button>
      {isLong && (
        <button type="button" onClick={() => setExpanded(v => !v)} className="text-[10px] text-primary/70 hover:text-primary mt-0.5 inline-block">
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  )
}

interface VideoCardProps {
  video: AiVideoGeneration
  onDelete: (id: string) => Promise<void>
  onRetry: (video: AiVideoGeneration) => void
  onSelect?: (video: AiVideoGeneration) => void
}

export function VideoCard({ video, onDelete, onRetry, onSelect }: VideoCardProps) {
  const [copiedLink, setCopiedLink] = useState(false)
  const [showConfirmDelete, setShowConfirmDelete] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [elapsed, setElapsed] = useState('')
  const videoRef = useRef<HTMLVideoElement>(null)

  // Live elapsed timer for in-progress cards (bounded: max ~8 concurrent timers at quantity=4 x 2 batches)
  useEffect(() => {
    if (!['pending', 'processing'].includes(video.status)) return
    const update = () => setElapsed(formatElapsed(video.created_at))
    update()
    const id = setInterval(update, 1_000)
    return () => clearInterval(id)
  }, [video.status, video.created_at])

  async function handleCopyLink() {
    if (!video.video_url) return
    try {
      await copyToClipboard(video.video_url)
      setCopiedLink(true)
      setTimeout(() => setCopiedLink(false), 1500)
    } catch {
      // Silently fail — clipboard might be unavailable
    }
  }

  async function handleDelete() {
    setIsDeleting(true)
    try {
      await onDelete(video.id)
      setShowConfirmDelete(false)
    } finally {
      setIsDeleting(false)
    }
  }

  // --- IN-PROGRESS CARD ---
  if (video.status === 'pending' || video.status === 'processing') {
    return (
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        {/* Shimmer placeholder */}
        <div className="relative aspect-video bg-muted overflow-hidden">
          <div className="absolute inset-0 animate-pulse bg-gradient-to-r from-muted via-muted-foreground/10 to-muted" />
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
            <Spinner className="h-8 w-8 text-primary/60" />
            <span className="text-xs text-muted-foreground font-medium">Generating...</span>
            {elapsed && (
              <span className="text-[11px] text-muted-foreground/60 tabular-nums">{elapsed}</span>
            )}
          </div>
        </div>
        <div className="p-3 space-y-2">
          <PromptText prompt={video.prompt} />
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-muted-foreground bg-muted px-2 py-0.5 rounded-full">
              {MODEL_LABELS[video.model] ?? video.model}
            </span>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
              onClick={() => onDelete(video.id)}
            >
              Cancel
            </Button>
          </div>
        </div>
      </div>
    )
  }

  // --- FAILED CARD ---
  if (video.status === 'failed') {
    return (
      <div className="rounded-xl border border-destructive/30 bg-card overflow-hidden">
        <div className="aspect-video bg-destructive/5 flex flex-col items-center justify-center gap-2 p-4">
          <svg className="h-8 w-8 text-destructive/50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
              d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
          </svg>
          <p className="text-xs text-muted-foreground text-center">Generation failed</p>
          {video.error_message && (
            <p className="text-[10px] text-muted-foreground/60 text-center line-clamp-2">{video.error_message}</p>
          )}
        </div>
        <div className="p-3 space-y-2">
          <PromptText prompt={video.prompt} />
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-muted-foreground bg-muted px-2 py-0.5 rounded-full">
              {MODEL_LABELS[video.model] ?? video.model}
            </span>
            <div className="flex gap-1.5">
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                onClick={() => onRetry(video)}
              >
                Try Again
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                onClick={() => onDelete(video.id)}
              >
                Delete
              </Button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  // --- COMPLETED CARD ---
  if (!video.video_url) return null

  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden group">
      {/* Video preview — click to open large preview */}
      <div className="relative aspect-video bg-black overflow-hidden cursor-pointer"
        onClick={() => onSelect?.(video)}
        onMouseEnter={() => videoRef.current?.play()}
        onMouseLeave={() => {
          if (videoRef.current) {
            videoRef.current.pause()
            videoRef.current.currentTime = 0
          }
        }}
      >
        <video
          ref={videoRef}
          src={video.video_url}
          muted
          playsInline
          preload="none"
          className="w-full h-full object-cover"
        />
        {/* Overlay gradient */}
        <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/50 to-transparent" />
        {/* Hover play icon */}
        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
          <div className="bg-black/40 rounded-full p-2.5">
            <svg className="h-5 w-5 text-white" fill="currentColor" viewBox="0 0 24 24">
              <path d="M8 5v14l11-7z" />
            </svg>
          </div>
        </div>
      </div>

      {/* Source frames strip — shown when I2V frames were used */}
      {(typeof video.options?.firstFrameUrl === 'string' || typeof video.options?.lastFrameUrl === 'string') && (
        <div className="flex items-center gap-1.5 px-3 py-2 bg-muted/40 border-t border-border">
          <span className="text-[10px] text-muted-foreground shrink-0">From:</span>
          {typeof video.options?.firstFrameUrl === 'string' && (
            <div className="relative h-8 w-14 rounded overflow-hidden border border-border shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={video.options.firstFrameUrl} alt="First frame" className="h-full w-full object-cover" />
              <span className="absolute bottom-0 left-0 right-0 text-center text-[8px] text-white bg-black/50 leading-3 py-px">start</span>
            </div>
          )}
          {typeof video.options?.lastFrameUrl === 'string' && (
            <div className="relative h-8 w-14 rounded overflow-hidden border border-border shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={video.options.lastFrameUrl} alt="Last frame" className="h-full w-full object-cover" />
              <span className="absolute bottom-0 left-0 right-0 text-center text-[8px] text-white bg-black/50 leading-3 py-px">end</span>
            </div>
          )}
        </div>
      )}

      {/* Card content */}
      <div className="p-3 space-y-2.5">
        {/* Prompt */}
        <PromptText prompt={video.prompt} />

        {/* Meta row */}
        <div className="flex items-center justify-between text-[10px] text-muted-foreground">
          <span className="inline-flex items-center gap-1 font-medium bg-muted px-2 py-0.5 rounded-full">
            {MODEL_LABELS[video.model] ?? video.model}
          </span>
          <span>{timeAgo(video.created_at)}</span>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-1.5 pt-0.5">
          {/* Download */}
          {isIOS() ? (
            <a
              href={video.video_url}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                'inline-flex items-center gap-1 rounded-md border border-input bg-background px-2.5 py-1',
                'text-xs font-medium text-foreground hover:bg-accent transition-colors'
              )}
              title="Tap and hold to save on iOS"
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
              className={cn(
                'inline-flex items-center gap-1 rounded-md border border-input bg-background px-2.5 py-1',
                'text-xs font-medium text-foreground hover:bg-accent transition-colors'
              )}
            >
              <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              Download
            </a>
          )}

          {/* Copy link */}
          <button
            type="button"
            onClick={handleCopyLink}
            className={cn(
              'inline-flex items-center gap-1 rounded-md border border-input bg-background px-2.5 py-1',
              'text-xs font-medium transition-colors',
              copiedLink
                ? 'text-primary border-primary/30 bg-primary/5'
                : 'text-foreground hover:bg-accent'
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
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" />
                </svg>
                Copy link
              </>
            )}
          </button>

          {/* Delete */}
          <div className="ml-auto">
            {showConfirmDelete ? (
              <div className="flex items-center gap-1">
                <span className="text-[10px] text-muted-foreground">Delete?</span>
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
                  onClick={() => setShowConfirmDelete(false)}
                  className="text-[10px] text-muted-foreground hover:underline"
                >
                  No
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowConfirmDelete(true)}
                className="p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                title="Delete video"
              >
                <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
