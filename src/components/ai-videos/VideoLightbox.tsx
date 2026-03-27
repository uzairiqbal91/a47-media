'use client'

import { useEffect, useCallback, useState, useRef } from 'react'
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
  ImageIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { categorizeVideoError } from '@/lib/ai/video-error-categories'
import { isIOS, copyToClipboard, downloadFile, timeAgo, formatElapsed } from './utils'
import type { ChatMessage } from './utils'
import { useRefinementChat, RefinementChatMessages } from './useRefinementChat'
import { SwapFrameModal } from './SwapFrameModal'

interface Props {
  videos: AiVideoGeneration[]
  currentIndex: number
  onClose: () => void
  onDelete: (id: string) => Promise<void>
  onRetry: (video: AiVideoGeneration) => void
  onRefine: (video: AiVideoGeneration) => void
  onSubmitRefined: (video: AiVideoGeneration, prompt: string, options: Record<string, unknown>) => void
  onSubmitSwapped?: (formData: { prompt: string; model: string; options: Record<string, unknown>; parentVideoId?: string }) => void
  availableSlots: number
}

export function VideoLightbox({
  videos,
  currentIndex,
  onClose,
  onDelete,
  onRetry,
  onRefine,
  onSubmitRefined,
  onSubmitSwapped,
  availableSlots,
}: Props) {
  const [index, setIndex] = useState(currentIndex)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [copied, setCopied] = useState(false)
  const [elapsed, setElapsed] = useState('')
  const [isRefining, setIsRefining] = useState(false)
  const [isPromptExpanded, setIsPromptExpanded] = useState(false)
  const [showSwapFrame, setShowSwapFrame] = useState(false)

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

  // Pin URL on mount so background reupload URL swap doesn't restart playback
  // Must be above early return to satisfy React Rules of Hooks
  const [pinnedUrl] = useState(() => video?.video_url)

  // Early return AFTER all hooks
  if (!video) return null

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
    <div
      className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex items-center justify-center"
      onClick={onClose}
    >
      {/* Close button */}
      <button
        onClick={onClose}
        className="absolute top-4 right-4 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors z-10"
      >
        <X className="h-5 w-5" />
      </button>

      {/* Navigation arrows — hidden when refining */}
      {!isRefining && hasPrev && (
        <button
          onClick={(e) => { e.stopPropagation(); goPrev() }}
          className="absolute left-4 top-1/2 -translate-y-1/2 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors z-10"
        >
          <ChevronLeft className="h-6 w-6" />
        </button>
      )}
      {!isRefining && hasNext && (
        <button
          onClick={(e) => { e.stopPropagation(); goNext() }}
          className="absolute right-4 top-1/2 -translate-y-1/2 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors z-10"
        >
          <ChevronRight className="h-6 w-6" />
        </button>
      )}

      {/* Main container — side by side when refining */}
      <div
        className={`flex ${isRefining ? 'flex-row gap-4 max-w-[95vw] w-full max-h-[85vh]' : 'flex-col items-center'}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left side: Video + info */}
        <div className={`flex flex-col ${isRefining ? 'flex-1 min-w-0' : 'items-center'}`}>
          {/* Video / status display */}
          <div className={isRefining ? 'flex-1 flex items-center justify-center' : 'max-w-[90vw] max-h-[70vh] flex items-center justify-center'}>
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
                <svg className="h-10 w-10 text-white/40" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M6 18L18 6M6 6l12 12" />
                </svg>
                <p className="text-sm text-white/70">Video cancelled</p>
                {video.credits_refunded && (
                  <p className="text-xs text-green-400">Credits refunded</p>
                )}
              </div>
            ) : isCompleted && pinnedUrl ? (
              <video
                src={pinnedUrl}
                controls
                playsInline
                preload="metadata"
                className={isRefining
                  ? 'max-w-full max-h-[60vh] object-contain rounded-lg'
                  : 'max-w-[90vw] max-h-[70vh] object-contain rounded-lg'
                }
              />
            ) : null}
          </div>

          {/* Info + Actions below video */}
          <div className={`mt-4 space-y-3 ${isRefining ? 'px-2' : 'max-w-2xl w-full px-4'}`}>
            {/* Used frame thumbnail */}
            {(() => {
              const opts = video.options as Record<string, unknown> | undefined
              const frameUrl = (opts?.firstFrameUrl || opts?.referenceImageUrl) as string | undefined
              if (!frameUrl) return null
              return (
                <div className="flex items-center gap-3">
                  <a href={frameUrl} target="_blank" rel="noopener noreferrer" className="shrink-0">
                    <img
                      src={frameUrl}
                      alt="Input frame"
                      className="w-12 h-[80px] object-cover rounded border border-white/20 hover:border-white/40 transition-colors"
                    />
                  </a>
                  <div>
                    <p className="text-[10px] text-white/40 uppercase tracking-wider">Used as input</p>
                    <p className="text-xs text-white/60">
                      {opts?.firstFrameUrl ? 'First frame' : 'Reference image'}
                    </p>
                  </div>
                </div>
              )
            })()}

            <p
              className={`text-sm text-white/80 cursor-pointer ${isPromptExpanded ? '' : 'line-clamp-3'}`}
              onClick={() => setIsPromptExpanded(prev => !prev)}
              title={isPromptExpanded ? 'Click to collapse' : 'Click to expand full prompt'}
            >
              {video.prompt}
            </p>
            {!isPromptExpanded && video.prompt.length > 150 && (
              <button
                className="text-xs text-white/40 hover:text-white/70 transition-colors -mt-1"
                onClick={() => setIsPromptExpanded(true)}
              >
                Show more
              </button>
            )}

            <div className="flex items-center gap-3 text-xs text-white/50">
              <span>{timestamp}</span>
              <span>&middot;</span>
              <span>{index + 1} / {videos.length}</span>
            </div>

            {/* Action bar */}
            <div className="inline-flex items-center gap-1 bg-muted/50 backdrop-blur-xl rounded-full px-3 py-2 border border-border">
              {isCompleted && pinnedUrl && (
                isIOS() ? (
                  <a href={pinnedUrl} target="_blank" rel="noopener noreferrer">
                    <Button size="sm" variant="ghost" className="text-xs text-white hover:text-white hover:bg-white/10">
                      <Download className="h-3.5 w-3.5 mr-1.5" />
                      Save
                    </Button>
                  </a>
                ) : (
                  <Button size="sm" variant="ghost" onClick={handleDownload} className="text-xs text-white hover:text-white hover:bg-white/10">
                    <Download className="h-3.5 w-3.5 mr-1.5" />
                    Download
                  </Button>
                )
              )}
              <Button size="sm" variant="ghost" onClick={handleCopyPrompt} className="text-xs text-white hover:text-white hover:bg-white/10">
                <Copy className="h-3.5 w-3.5 mr-1.5" />
                {copied ? 'Copied!' : 'Copy Prompt'}
              </Button>
              <Button size="sm" variant="ghost" onClick={handleRetry} className="text-xs text-white hover:text-white hover:bg-white/10">
                <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                Reuse Prompt
              </Button>
              {isCompleted && video.model?.includes('seedance') && video.video_url?.includes('supabase') && onSubmitSwapped && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setShowSwapFrame(true)}
                  className="text-xs text-white hover:text-white hover:bg-white/10"
                >
                  <ImageIcon className="h-3.5 w-3.5 mr-1.5" />
                  Swap Frame
                </Button>
              )}
              {(isCompleted || isFailed) && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={handleRefineClick}
                  className={`text-xs hover:bg-white/10 ${isRefining ? 'text-primary' : 'text-white hover:text-white'}`}
                >
                  <MessageSquare className="h-3.5 w-3.5 mr-1.5" />
                  Refine
                </Button>
              )}
              {isProcessing && (
                <Button size="sm" variant="ghost" onClick={() => onDelete(video.id)} className="text-xs text-white hover:text-white hover:bg-white/10">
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

      {/* Swap Frame Modal */}
      {showSwapFrame && onSubmitSwapped && (
        <SwapFrameModal
          video={video}
          isOpen={showSwapFrame}
          onClose={() => setShowSwapFrame(false)}
          onApprove={(frameUrl, originalPrompt) => {
            setShowSwapFrame(false)
            onClose()
            onSubmitSwapped({
              prompt: originalPrompt,
              model: video.model,
              options: { ...video.options, firstFrameUrl: frameUrl },
              parentVideoId: video.id,
            })
          }}
        />
      )}
    </div>
  )
}

// ── Failed View ──────────────────────────────────────────────

function FailedView({ video }: { video: AiVideoGeneration }) {
  const { label, suggestion } = categorizeVideoError(video.error_message)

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

  return (
    <div className="w-[380px] shrink-0 flex flex-col bg-card border border-border rounded-xl overflow-hidden max-h-[85vh]">
      {/* Header */}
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
        onGenerateNow={(prompt) => onGenerateNow(prompt, video.options)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.stopPropagation(); onClose() }
        }}
      />
    </div>
  )
}
