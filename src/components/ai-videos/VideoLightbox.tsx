'use client'

import { useEffect, useCallback, useState, useRef, memo } from 'react'
import {
  X,
  ChevronLeft,
  ChevronRight,
  Download,
  Copy,
  RotateCcw,
  Trash2,
  Loader2,
  AlertCircle,
  MessageSquare,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { categorizeVideoError } from '@/lib/ai/video-error-categories'
import { isIOS, copyToClipboard, downloadFile, timeAgo, formatElapsed } from './utils'
import type { ChatMessage } from './utils'
import { useRefinementChat, RefinementChatMessages } from './useRefinementChat'
import { useReuploadStatus } from './useReuploadStatus'

interface Props {
  videos: AiVideoGeneration[]
  currentIndex: number
  onClose: () => void
  onDelete: (id: string) => Promise<void>
  onRetry: (video: AiVideoGeneration) => void
  onRefine: (video: AiVideoGeneration) => void
  onSubmitRefined: (video: AiVideoGeneration, prompt: string, options: Record<string, unknown>) => void
  availableSlots: number
}

/** Renders a video's first frame as a thumbnail image via canvas capture */
const VideoFrameThumbnail = memo(function VideoFrameThumbnail({ url, alt, className }: { url: string; alt: string; className?: string }) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const video = document.createElement('video')
    video.crossOrigin = 'anonymous'
    video.preload = 'metadata'
    video.muted = true

    video.onloadeddata = () => {
      // Seek to 0.1s to avoid black first frame
      video.currentTime = 0.1
    }
    video.onseeked = () => {
      if (cancelled) return
      try {
        const canvas = document.createElement('canvas')
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.drawImage(video, 0, 0)
          setThumbUrl(canvas.toDataURL('image/jpeg', 0.7))
        }
      } catch {
        // CORS or other error — fall back to icon
      }
    }
    video.onerror = () => { /* fall back to icon */ }
    video.src = url

    return () => { cancelled = true }
  }, [url])

  if (!thumbUrl) {
    return (
      <div className={`bg-white/5 flex items-center justify-center ${className ?? ''}`}>
        <span className="text-white/40 text-[10px]">🎬</span>
      </div>
    )
  }

  /* eslint-disable-next-line @next/next/no-img-element */
  return <img src={thumbUrl} alt={alt} className={className} />
})

export function VideoLightbox({
  videos,
  currentIndex,
  onClose,
  onDelete,
  onRetry,
  onRefine,
  onSubmitRefined,
  availableSlots,
}: Props) {
  const [index, setIndex] = useState(currentIndex)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [copied, setCopied] = useState(false)
  const [elapsed, setElapsed] = useState('')
  const [isRefining, setIsRefining] = useState(false)
  const [isPromptExpanded, setIsPromptExpanded] = useState(false)

  const video = videos[index]
  const hasPrev = index > 0
  const hasNext = index < videos.length - 1

  const goPrev = useCallback(() => {
    if (index > 0) {
      setIndex(i => i - 1)
      setConfirmDelete(false)
      setIsPromptExpanded(false)
    }
  }, [index])

  const goNext = useCallback(() => {
    if (index < videos.length - 1) {
      setIndex(i => i + 1)
      setConfirmDelete(false)
      setIsPromptExpanded(false)
    }
  }, [index, videos.length])

  // Keyboard navigation
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      // Don't intercept arrows/escape when refining (textarea needs them)
      if (isRefining && e.key !== 'Escape') return
      if (e.key === 'Escape') {
        if (isRefining) { setIsRefining(false); return }
        onClose()
      }
      if (e.key === 'ArrowLeft') goPrev()
      if (e.key === 'ArrowRight') goNext()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [onClose, goPrev, goNext, isRefining])

  // Body scroll lock
  useEffect(() => {
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = '' }
  }, [])

  // Elapsed timer for processing videos
  useEffect(() => {
    if (!video) return
    const isProcessingStatus = ['pending', 'processing', 'downloading'].includes(video.status)
    if (!isProcessingStatus) { setElapsed(''); return }
    const update = () => setElapsed(formatElapsed(video.created_at))
    update()
    const id = setInterval(update, 1_000)
    return () => clearInterval(id)
  }, [video])

  // Pin URL per video so background reupload URL swaps do not restart playback,
  // while arrow navigation still loads the newly selected video's media.
  // Must be above early return to satisfy React Rules of Hooks
  const [pinnedMedia, setPinnedMedia] = useState(() => ({
    id: video?.id,
    url: video?.video_url,
  }))

  useEffect(() => {
    if (!video) return
    setPinnedMedia(prev => (
      prev.id === video.id && (prev.url || !video.video_url)
        ? prev
        : { id: video.id, url: video.video_url }
    ))
  }, [video?.id, video?.video_url])

  // Early return AFTER all hooks
  if (!video) return null

  const pinnedUrl = pinnedMedia.id === video.id ? pinnedMedia.url : video.video_url

  const isProcessing = ['pending', 'processing', 'downloading'].includes(video.status)
  const isFailed = video.status === 'failed'
  const isCancelled = video.status === 'cancelled'
  const isCompleted = video.status === 'completed'

  const handleCopyPrompt = async () => {
    try {
      await copyToClipboard(video.prompt)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch { /* clipboard unavailable */ }
  }

  const handleDownload = () => {
    if (pinnedUrl) {
      downloadFile(pinnedUrl, `ai-video-${video.id.slice(0, 8)}.mp4`)
    }
  }

  const handleDelete = async () => {
    if (confirmDelete) {
      await onDelete(video.id)
      setConfirmDelete(false)
      onClose()
    } else {
      setConfirmDelete(true)
      setTimeout(() => setConfirmDelete(false), 3000)
    }
  }

  const handleRetry = () => {
    onRetry(video)
  }

  const handleRefineClick = () => {
    setIsRefining(true)
  }

  const timestamp = new Date(video.created_at).toLocaleString()

  return (
    // R11 — the overlay scrolls on a phone rather than pushing the action bar off, and
    // every control keeps a 44px hit area. `fixed` (not `absolute`) on the chrome so the
    // close and nav controls stay reachable while the content behind them scrolls.
    <div
      className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex items-center justify-center overflow-y-auto py-4 lg:py-0"
      onClick={onClose}
    >
      {/* Close button */}
      <button
        onClick={onClose}
        aria-label="Close video viewer"
        className="fixed top-4 right-4 flex h-11 w-11 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors z-10 lg:absolute lg:h-auto lg:w-auto lg:p-2"
      >
        <X className="h-5 w-5" aria-hidden="true" />
      </button>

      {/* Navigation arrows — hidden when refining */}
      {!isRefining && hasPrev && (
        <button
          onClick={(e) => { e.stopPropagation(); goPrev() }}
          aria-label="Previous video"
          className="fixed left-2 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors z-10 lg:absolute lg:left-4 lg:h-auto lg:w-auto lg:p-2"
        >
          <ChevronLeft className="h-6 w-6" aria-hidden="true" />
        </button>
      )}
      {!isRefining && hasNext && (
        <button
          onClick={(e) => { e.stopPropagation(); goNext() }}
          aria-label="Next video"
          className="fixed right-2 top-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors z-10 lg:absolute lg:right-4 lg:h-auto lg:w-auto lg:p-2"
        >
          <ChevronRight className="h-6 w-6" aria-hidden="true" />
        </button>
      )}

      {/* Main container. Refinement mode is side-by-side from `lg` up and STACKED below
          it: the panel is a fixed 380px, so a row at 390px pushes the video off-screen
          entirely. `flex-col lg:flex-row` is the fallback that was missing. */}
      <div
        className={`flex my-auto ${isRefining ? 'flex-col lg:flex-row gap-4 max-w-[95vw] w-full lg:max-h-[85vh]' : 'flex-col items-center'}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left side: Video + info */}
        <div className={`flex flex-col ${isRefining ? 'flex-1 min-w-0 lg:overflow-y-auto' : 'items-center lg:max-h-[90vh] lg:overflow-y-auto'}`}>
          {/* Video / status display */}
          <div className={isRefining ? 'flex-1 flex items-center justify-center' : 'max-w-[92vw] max-h-[50dvh] lg:max-w-[90vw] lg:max-h-[70vh] flex items-center justify-center'}>
            {isProcessing ? (
              <div className="w-80 h-52 bg-white/5 border border-white/10 rounded-lg flex flex-col items-center justify-center gap-3 text-center p-6">
                <Loader2 className="h-10 w-10 text-white/60 animate-spin" />
                <p className="text-sm text-white/70">Generating video...</p>
                {video.queue_position != null && video.status === 'pending' && (
                  <p className="text-xs text-white/50">Position {video.queue_position} in queue</p>
                )}
                {elapsed && (
                  <p className="text-xs text-white/40 tabular-nums">{elapsed}</p>
                )}
              </div>
            ) : isFailed ? (
              <FailedView video={video} />
            ) : isCancelled ? (
              <div className="w-80 h-52 bg-white/5 border border-white/10 rounded-lg flex flex-col items-center justify-center gap-3 text-center p-6">
                <X className="h-10 w-10 text-white/40" strokeWidth={1.5} />
                <p className="text-sm text-white/70">Video cancelled</p>
                {video.credits_refunded && (
                  <p className="text-xs text-green-400">Credits refunded</p>
                )}
              </div>
            ) : isCompleted && pinnedUrl ? (
              <video
                key={video.id}
                src={pinnedUrl}
                controls
                autoPlay
                playsInline
                preload="auto"
                className={isRefining
                  ? 'max-w-full max-h-[40dvh] lg:max-h-[60vh] object-contain rounded-lg'
                  : 'max-w-[92vw] max-h-[50dvh] lg:max-w-[90vw] lg:max-h-[70vh] object-contain rounded-lg'
                }
              />
            ) : null}
          </div>

          {/* Info + Actions below video */}
          <div className={`mt-4 space-y-3 ${isRefining ? 'px-2' : 'max-w-2xl w-full px-4'}`}>
            {/* Prompt + optional frame thumbnails side by side */}
            <div className="flex gap-3">
              {(() => {
                const opts = video.options as Record<string, unknown> | undefined
                const firstFrame = (opts?.firstFrameUrl || opts?.referenceImageUrl) as string | undefined
                const lastFrame = opts?.lastFrameUrl as string | undefined
                const refs = Array.isArray(opts?.references) ? opts.references as Array<{ type: string; url: string; role: string; fileName?: string }> : []
                // DashScope I2V: single image stored as imgUrl
                const i2vImage = typeof opts?.imgUrl === 'string' ? opts.imgUrl as string : undefined
                // DashScope R2V: reference images stored as media[]
                const r2vMedia = Array.isArray(opts?.media) ? opts.media as Array<{ type: string; url: string; name?: string }> : []
                // Kling Omni: scene/style reference images
                const klingRefs = Array.isArray(opts?.referenceImageUrls)
                  ? (opts.referenceImageUrls as unknown[]).filter((u): u is string => typeof u === 'string')
                  : []
                // Kling Motion Control: motion reference video + appearance image
                const motionVideo = typeof opts?.motionVideoUrl === 'string' ? opts.motionVideoUrl as string : undefined
                const motionImage = typeof opts?.motionImageUrl === 'string' ? opts.motionImageUrl as string : undefined

                if (!firstFrame && !lastFrame && refs.length === 0 && !i2vImage && r2vMedia.length === 0
                  && klingRefs.length === 0 && !motionVideo && !motionImage) return null
                return (
                  <div className="shrink-0 flex gap-1.5 flex-wrap">
                    {/* Legacy Seedance 1.5 frames */}
                    {firstFrame && (
                      <a href={firstFrame} target="_blank" rel="noopener noreferrer" className="flex flex-col items-center gap-0.5" title="First frame">
                        <img src={firstFrame} alt="First frame" loading="lazy" decoding="async" className="w-10 h-14 object-cover rounded border border-white/20 hover:border-white/40 transition-colors" />
                        <span className="text-[8px] text-white/40">First</span>
                      </a>
                    )}
                    {lastFrame && (
                      <a href={lastFrame} target="_blank" rel="noopener noreferrer" className="flex flex-col items-center gap-0.5" title="Last frame">
                        <img src={lastFrame} alt="Last frame" loading="lazy" decoding="async" className="w-10 h-14 object-cover rounded border border-white/20 hover:border-white/40 transition-colors" />
                        <span className="text-[8px] text-white/40">Last</span>
                      </a>
                    )}
                    {/* DashScope I2V: input image */}
                    {i2vImage && (
                      <a href={i2vImage} target="_blank" rel="noopener noreferrer" className="flex flex-col items-center gap-0.5" title="Input image">
                        <img src={i2vImage} alt="Input image" loading="lazy" decoding="async" className="w-10 h-14 object-cover rounded border border-white/20 hover:border-white/40 transition-colors" />
                        <span className="text-[8px] text-white/40">Input</span>
                      </a>
                    )}
                    {/* Kling Motion Control: motion video + appearance image */}
                    {motionVideo && (
                      <a href={motionVideo} target="_blank" rel="noopener noreferrer" className="flex flex-col items-center gap-0.5" title="Motion reference video">
                        <VideoFrameThumbnail url={motionVideo} alt="Motion video" className="w-10 h-14 object-cover rounded border border-white/20 hover:border-white/40 transition-colors" />
                        <span className="text-[8px] text-white/40">Motion</span>
                      </a>
                    )}
                    {motionImage && (
                      <a href={motionImage} target="_blank" rel="noopener noreferrer" className="flex flex-col items-center gap-0.5" title="Appearance image">
                        <img src={motionImage} alt="Appearance image" loading="lazy" decoding="async" className="w-10 h-14 object-cover rounded border border-white/20 hover:border-white/40 transition-colors" />
                        <span className="text-[8px] text-white/40">Character</span>
                      </a>
                    )}
                    {/* Kling Omni: scene/style reference images */}
                    {klingRefs.map((url, i) => (
                      <a key={`kref-${i}`} href={url} target="_blank" rel="noopener noreferrer" className="flex flex-col items-center gap-0.5" title={`Style reference ${i + 1}`}>
                        <img src={url} alt={`Style ref ${i + 1}`} loading="lazy" decoding="async" className="w-10 h-14 object-cover rounded border border-white/20 hover:border-white/40 transition-colors" />
                        <span className="text-[8px] text-white/40">Style {i + 1}</span>
                      </a>
                    ))}
                    {/* DashScope R2V: reference images */}
                    {r2vMedia.map((m, i) => (
                      <a key={`r2v-${i}`} href={m.url} target="_blank" rel="noopener noreferrer" className="flex flex-col items-center gap-0.5" title={m.name ?? `Ref ${i + 1}`}>
                        <img src={m.url} alt={`Ref ${i + 1}`} loading="lazy" decoding="async" className="w-10 h-14 object-cover rounded border border-white/20 hover:border-white/40 transition-colors" />
                        <span className="text-[8px] text-white/40">Ref {i + 1}</span>
                      </a>
                    ))}
                    {/* Seedance 2.0 references */}
                    {refs.map((ref, i) => {
                      const label = ref.role === 'first_frame' ? 'First'
                        : ref.role === 'last_frame' ? 'Last'
                        : ref.type === 'video' ? `Vid ${i + 1}`
                        : ref.type === 'audio' ? `Aud ${i + 1}`
                        : `Img ${i + 1}`
                      return (
                        <a key={i} href={ref.url} target="_blank" rel="noopener noreferrer" className="flex flex-col items-center gap-0.5" title={ref.fileName ?? label}>
                          {ref.type === 'image' ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img src={ref.url} alt={label} loading="lazy" decoding="async" className="w-10 h-14 object-cover rounded border border-white/20 hover:border-white/40 transition-colors" />
                          ) : ref.type === 'video' ? (
                            <VideoFrameThumbnail url={ref.url} alt={label} className="w-10 h-14 object-cover rounded border border-white/20 hover:border-white/40 transition-colors" />
                          ) : (
                            <div className="w-10 h-14 rounded border border-white/20 hover:border-white/40 transition-colors bg-white/5 flex items-center justify-center">
                              <span className="text-white/40 text-[10px]">🎵</span>
                            </div>
                          )}
                          <span className="text-[8px] text-white/40">{label}</span>
                        </a>
                      )
                    })}
                  </div>
                )
              })()}
              <div className="min-w-0 flex-1">
                <p
                  className={`text-sm text-white/80 cursor-pointer ${isPromptExpanded ? '' : 'line-clamp-2'}`}
                  onClick={() => setIsPromptExpanded(prev => !prev)}
                  title={isPromptExpanded ? 'Click to collapse' : 'Click to expand full prompt'}
                >
                  {video.prompt}
                </p>
                {!isPromptExpanded && video.prompt.length > 100 && (
                  <button
                    className="text-xs text-white/40 hover:text-white/70 transition-colors"
                    onClick={() => setIsPromptExpanded(true)}
                  >
                    Show more
                  </button>
                )}
              </div>
            </div>

            {/* Motion Control short-follow explainer: when the output came back shorter than
                the motion reference, say why (Kling extracts only clean continuous motion)
                and that billing followed the output, so a short follow reads as behaviour,
                not as a silent failure. */}
            {(() => {
              const opts = video.options as Record<string, unknown> | undefined
              if (opts?.motionControl !== true || video.status !== 'completed') return null
              const refSec = typeof opts.motionVideoDurationSec === 'number' ? opts.motionVideoDurationSec : undefined
              const outSec = typeof video.duration_sec === 'number' ? video.duration_sec : undefined
              if (!refSec || !outSec || outSec >= refSec - 1.5) return null
              return (
                <p className="text-[11px] text-amber-200/70 leading-snug">
                  Followed {outSec}s of your {Math.round(refSec)}s motion video — Kling keeps only clean,
                  continuous motion, and fast moves, cuts, camera movement, or the subject leaving frame
                  end the follow early. You were only charged for the {outSec}s produced. Slower, single-take
                  references follow longer.
                </p>
              )
            })()}

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-white/50">
              <span>{timestamp}</span>
              <span>&middot;</span>
              <span>{index + 1} / {videos.length}</span>
              <span>&middot;</span>
              <span>
                {video.credit_cost} {video.credit_cost === 1 ? 'credit' : 'credits'} {video.credits_refunded ? 'refunded' : 'charged'}
              </span>
            </div>

            {/* Action bar — wraps below `lg`; five buttons in a non-wrapping row run
                straight off a 390px screen, taking Delete with them. */}
            <div className="inline-flex flex-wrap items-center gap-1 bg-muted/50 backdrop-blur-xl rounded-2xl px-3 py-2 border border-border lg:flex-nowrap lg:rounded-full">
              {isCompleted && pinnedUrl && (
                isIOS() ? (
                  <a href={pinnedUrl} target="_blank" rel="noopener noreferrer">
                    <Button size="sm" variant="ghost" className="min-h-[44px] text-xs text-white hover:text-white hover:bg-white/10 lg:min-h-0">
                      <Download className="h-3.5 w-3.5 mr-1.5" />
                      Save
                    </Button>
                  </a>
                ) : (
                  <Button size="sm" variant="ghost" onClick={handleDownload} className="min-h-[44px] text-xs text-white hover:text-white hover:bg-white/10 lg:min-h-0">
                    <Download className="h-3.5 w-3.5 mr-1.5" />
                    Download
                  </Button>
                )
              )}
              <Button size="sm" variant="ghost" onClick={handleCopyPrompt} className="min-h-[44px] text-xs text-white hover:text-white hover:bg-white/10 lg:min-h-0">
                <Copy className="h-3.5 w-3.5 mr-1.5" />
                {copied ? 'Copied!' : 'Copy Prompt'}
              </Button>
              <Button size="sm" variant="ghost" onClick={handleRetry} className="min-h-[44px] text-xs text-white hover:text-white hover:bg-white/10 lg:min-h-0">
                <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                Reuse Prompt
              </Button>
              {/* Refine button hidden — feature not ready for users yet */}
              {false && (isCompleted || isFailed) && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={handleRefineClick}
                  className={`text-xs hover:bg-white/10 ${isRefining ? 'text-primary' : 'text-white hover:text-white'}`}
                >
                  <MessageSquare className="h-3.5 w-3.5 mr-1.5" />
                  <span className="relative">
                    Refine
                    <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 text-[8px] font-semibold text-white/80 uppercase tracking-wider border border-white/30 rounded px-1 leading-tight">beta</span>
                  </span>
                </Button>
              )}
              {isProcessing && (
                <Button size="sm" variant="ghost" onClick={() => onDelete(video.id)} className="min-h-[44px] text-xs text-white hover:text-white hover:bg-white/10 lg:min-h-0">
                  <X className="h-3.5 w-3.5 mr-1.5" />
                  Cancel
                </Button>
              )}
              <Button
                size="sm"
                variant={confirmDelete ? 'destructive' : 'ghost'}
                onClick={handleDelete}
                className={confirmDelete ? 'text-xs' : 'text-xs text-white hover:text-white hover:bg-white/10'}
              >
                <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                {confirmDelete ? 'Confirm Delete' : 'Delete'}
              </Button>
            </div>
          </div>
        </div>

        {/* Right side: Refinement chat panel */}
        {isRefining && (
          <RefinementPanel
            video={video}
            availableSlots={availableSlots}
            onClose={() => setIsRefining(false)}
            onUsePrompt={(prompt) => {
              onRetry({ ...video, prompt } as AiVideoGeneration)
            }}
            onGenerateNow={(prompt, options) => {
              onSubmitRefined(video, prompt, options)
            }}
          />
        )}
      </div>

    </div>
  )
}

// ── Failed View ──────────────────────────────────────────────

function FailedView({ video }: { video: AiVideoGeneration }) {
  const { label, suggestion } = categorizeVideoError(video.error_message, video.model)

  return (
    <div className="w-80 bg-destructive/10 border border-destructive/20 rounded-lg flex flex-col items-center justify-center gap-3 text-center p-6">
      <AlertCircle className="h-10 w-10 text-destructive" />
      <p className="text-sm text-destructive font-medium">{label}</p>
      <p className="text-xs text-white/50">{suggestion}</p>
      {video.credits_refunded && (
        <p className="text-xs text-green-400">Credits refunded</p>
      )}
    </div>
  )
}

// ── Refinement Chat Panel (inline in lightbox) ───────────────

function RefinementPanel({
  video,
  availableSlots,
  onClose,
  onUsePrompt,
  onGenerateNow,
}: {
  video: AiVideoGeneration
  availableSlots: number
  onClose: () => void
  onUsePrompt: (prompt: string) => void
  onGenerateNow: (prompt: string, options: Record<string, unknown>) => void
}) {
  const chat = useRefinementChat({ video, enableAnalysis: true })

  // Swap frame requires Supabase URL (CORS-safe) for client-side frame capture
  const { isReady: isReuploadReady, isPolling, timedOut } = useReuploadStatus(
    video.id, video.video_url, video.reupload_status
  )
  const isSwapEligible = video.status === 'completed'
    && !!video.model?.includes('seedance')
    && isReuploadReady

  return (
    // Full width below `lg` (where it stacks under the video), the fixed 380px column
    // from `lg` up. A `w-[380px] shrink-0` at 390px is what pushed the video off-screen.
    <div className="w-full lg:w-[380px] shrink-0 flex flex-col bg-card border border-border rounded-xl overflow-hidden max-h-[60dvh] lg:max-h-[85vh]">
      <div className="px-4 py-3 border-b border-border flex items-center gap-2">
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:bg-muted transition-colors text-muted-foreground hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-semibold text-foreground">Refine Prompt</h3>
          <p className="text-[10px] text-muted-foreground truncate">{video.prompt}</p>
        </div>
      </div>

      {isPolling && (
        <div className="flex items-center gap-2 px-4 py-2 text-xs text-muted-foreground border-b border-border">
          <Loader2 className="h-3 w-3 animate-spin" />
          Preparing for editing...
        </div>
      )}
      {timedOut && (
        <div className="px-4 py-2 text-[10px] text-muted-foreground border-b border-border">
          Frame reference unavailable. You can still generate without it.
        </div>
      )}

      <RefinementChatMessages
        messages={chat.messages}
        isTyping={chat.isTyping}
        isAnalyzing={chat.isAnalyzing}
        turnCount={chat.turnCount}
        input={chat.input}
        messagesEndRef={chat.messagesEndRef}
        textareaRef={chat.textareaRef}
        availableSlots={availableSlots}
        onSend={chat.sendMessage}
        onInputChange={chat.handleInputChange}
        onUsePrompt={onUsePrompt}
        onGenerateNow={(prompt) => {
          // Strip old firstFrameUrl — the swap frame flow provides a new one explicitly
          const { firstFrameUrl: _old, ...optionsWithoutFrame } = video.options as Record<string, unknown>
          onGenerateNow(prompt, optionsWithoutFrame)
        }}
        swapFrameConfig={isSwapEligible ? {
          videoUrl: video.video_url || '',
          videoId: video.id,
          isEligible: true,
        } : undefined}
        onSwapFrameGenerate={isSwapEligible ? (prompt, frameUrl) => {
          onGenerateNow(prompt, { ...video.options, firstFrameUrl: frameUrl })
        } : undefined}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.stopPropagation(); onClose() }
        }}
      />
    </div>
  )
}
