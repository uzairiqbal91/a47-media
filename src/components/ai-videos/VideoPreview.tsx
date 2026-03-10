'use client'

import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'

const MODEL_LABELS: Record<string, string> = {
  'seedance-1-5': 'Seedance 1.5',
  'wan-2-6-t2v': 'Wan 2.6',
}

function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
}

async function copyToClipboard(text: string): Promise<void> {
  if (navigator.clipboard) {
    return navigator.clipboard.writeText(text)
  }
  const el = document.createElement('textarea')
  el.value = text
  el.style.position = 'fixed'
  el.style.opacity = '0'
  document.body.appendChild(el)
  el.select()
  document.execCommand('copy')
  document.body.removeChild(el)
}

interface VideoPreviewProps {
  video: AiVideoGeneration
  onClose: () => void
  onDelete: () => Promise<void>
  onRetry: () => void
}

export function VideoPreview({ video, onClose, onDelete, onRetry }: VideoPreviewProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [copiedLink, setCopiedLink] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [showConfirmDelete, setShowConfirmDelete] = useState(false)

  if (!video.video_url) return null

  async function handleCopyLink() {
    if (!video.video_url) return
    try {
      await copyToClipboard(video.video_url)
      setCopiedLink(true)
      setTimeout(() => setCopiedLink(false), 1500)
    } catch {
      // Silently fail
    }
  }

  async function handleDelete() {
    setIsDeleting(true)
    await onDelete()
    setIsDeleting(false)
  }

  return (
    <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-sm">
      {/* Header bar */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted/30">
        <div className="flex items-center gap-2">
          <div className="h-2 w-2 rounded-full bg-green-500 animate-pulse" />
          <span className="text-xs font-medium text-foreground">Preview</span>
          <span className="text-[10px] font-medium text-muted-foreground bg-muted px-2 py-0.5 rounded-full">
            {MODEL_LABELS[video.model] ?? video.model}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          title="Close preview"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Video player */}
      <div className="relative bg-black">
        <video
          ref={videoRef}
          src={video.video_url}
          controls
          autoPlay
          playsInline
          className="w-full max-h-[480px] object-contain mx-auto"
        />
      </div>

      {/* Info + actions */}
      <div className="px-4 py-3 space-y-3">
        {/* Prompt */}
        <p className="text-sm text-foreground leading-relaxed">{video.prompt}</p>

        {video.negative_prompt && (
          <p className="text-xs text-muted-foreground">
            <span className="font-medium">Negative:</span> {video.negative_prompt}
          </p>
        )}

        {/* Actions row */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Download */}
          {isIOS() ? (
            <a
              href={video.video_url}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg border border-input bg-background px-3 py-1.5',
                'text-xs font-medium text-foreground hover:bg-accent transition-colors'
              )}
            >
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              Save Video
            </a>
          ) : (
            <a
              href={video.video_url}
              download
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg border border-input bg-background px-3 py-1.5',
                'text-xs font-medium text-foreground hover:bg-accent transition-colors'
              )}
            >
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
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
              'inline-flex items-center gap-1.5 rounded-lg border border-input bg-background px-3 py-1.5',
              'text-xs font-medium transition-colors',
              copiedLink
                ? 'text-green-600 border-green-300 bg-green-50'
                : 'text-foreground hover:bg-accent'
            )}
          >
            {copiedLink ? (
              <>
                <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
                Copied!
              </>
            ) : (
              <>
                <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                </svg>
                Copy Link
              </>
            )}
          </button>

          {/* Regenerate */}
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-3 text-xs gap-1.5"
            onClick={onRetry}
          >
            <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            Regenerate
          </Button>

          {/* Delete */}
          <div className="ml-auto">
            {showConfirmDelete ? (
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">Delete this video?</span>
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={isDeleting}
                  className="text-xs font-medium text-destructive hover:underline disabled:opacity-50"
                >
                  {isDeleting ? 'Deleting...' : 'Yes, delete'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowConfirmDelete(false)}
                  className="text-xs text-muted-foreground hover:underline"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowConfirmDelete(true)}
                className="p-1.5 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                title="Delete video"
              >
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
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
