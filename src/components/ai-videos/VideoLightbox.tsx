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
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { categorizeVideoError } from '@/lib/ai/video-error-categories'
import { isIOS, copyToClipboard, downloadFile } from './utils'
import { renderMarkdown } from '@/lib/render-markdown'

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

// ── Chat message types ───────────────────────────────────────

type UserMessage = { role: 'user'; content: string }
type AssistantMessage = { role: 'assistant'; content: string; refinedPrompt?: string }
type ChatMessage = UserMessage | AssistantMessage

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
    if (video.video_url) {
      downloadFile(video.video_url, `ai-video-${video.id.slice(0, 8)}.mp4`)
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
            ) : isCompleted && video.video_url ? (
              <video
                src={video.video_url}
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
              {isCompleted && video.video_url && (
                isIOS() ? (
                  <a href={video.video_url} target="_blank" rel="noopener noreferrer">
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
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      content: video.status === 'completed'
        ? 'Analyzing video...'
        : video.status === 'failed'
          ? 'What went wrong with this video? Describe the issue and I\'ll help you fix the prompt.'
          : 'What would you like to change about this video? Describe what you\'d like different.',
    },
  ])
  const [input, setInput] = useState('')
  const [isTyping, setIsTyping] = useState(false)
  const [videoAnalysis, setVideoAnalysis] = useState<string | null>(null)
  const [isAnalyzing, setIsAnalyzing] = useState(video.status === 'completed')
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, isTyping])

  useEffect(() => {
    setTimeout(() => textareaRef.current?.focus(), 100)
  }, [])

  // Auto-analyze video on mount (only for completed videos with a URL)
  useEffect(() => {
    if (video.status !== 'completed' || !video.video_url) return

    let cancelled = false

    async function analyzeVideo() {
      try {
        const res = await fetch('/api/ai-videos/analyze-video', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ video_url: video.video_url }),
        })

        if (cancelled) return

        if (res.ok) {
          const data = await res.json()
          if (data.analysis && !cancelled) {
            setVideoAnalysis(data.analysis)
            setMessages([{
              role: 'assistant',
              content: `I can see the video shows: ${data.analysis}\n\nWhat would you like to change?`,
            }])
          }
        } else {
          // Analysis failed — fall back to generic greeting
          if (!cancelled) {
            setMessages([{
              role: 'assistant',
              content: 'What would you like to change about this video? Describe what you\'d like different.',
            }])
          }
        }
      } catch {
        if (!cancelled) {
          setMessages([{
            role: 'assistant',
            content: 'What would you like to change about this video? Describe what you\'d like different.',
          }])
        }
      } finally {
        if (!cancelled) setIsAnalyzing(false)
      }
    }

    analyzeVideo()
    return () => { cancelled = true }
  }, [video.status, video.video_url])

  const sendMessage = useCallback(async (text: string) => {
    const trimmed = text.trim()
    if (!trimmed || isTyping) return

    setMessages(prev => [...prev, { role: 'user', content: trimmed }])
    setInput('')
    setIsTyping(true)

    if (textareaRef.current) textareaRef.current.style.height = 'auto'

    try {
      const apiHistory = messages.map((msg) => {
        if (msg.role === 'assistant' && 'refinedPrompt' in msg && msg.refinedPrompt) {
          return { role: msg.role, content: JSON.stringify({ refinedPrompt: msg.refinedPrompt, explanation: msg.content }) }
        }
        return { role: msg.role, content: msg.content }
      })

      const res = await fetch('/api/ai-videos/refine-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          originalPrompt: video.prompt,
          feedback: trimmed,
          history: apiHistory,
          generateAudio: video.options?.generate_audio ?? true,
          options: video.options,
          videoStatus: video.status,
          errorMessage: video.error_message,
          ...(videoAnalysis && { videoAnalysis }),
        }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: 'Failed to refine prompt' }))
        setMessages(prev => [...prev, { role: 'assistant', content: data.error || 'Something went wrong.' }])
        return
      }

      const data = await res.json()
      if (data.refinedPrompt) {
        setMessages(prev => [...prev, {
          role: 'assistant',
          content: data.explanation || 'Here\'s your refined prompt:',
          refinedPrompt: data.refinedPrompt,
        }])
      } else if (data.message) {
        setMessages(prev => [...prev, { role: 'assistant', content: data.message }])
      }
    } catch {
      setMessages(prev => [...prev, { role: 'assistant', content: 'Network error. Please try again.' }])
    } finally {
      setIsTyping(false)
    }
  }, [messages, isTyping, video, videoAnalysis])

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage(input)
    }
    // Stop propagation so lightbox doesn't close on Escape
    if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
    }
  }

  function handleInputChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    setInput(e.target.value)
    const el = e.target
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 120) + 'px'
  }

  const turnCount = messages.filter(m => m.role === 'user').length

  return (
    <div className="w-[380px] shrink-0 flex flex-col bg-card/95 backdrop-blur-xl border border-border rounded-xl overflow-hidden max-h-[85vh]">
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

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {messages.map((msg, i) => (
          <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div className="max-w-[90%] space-y-2">
              <div
                className={`rounded-xl px-3 py-2 text-sm ${
                  msg.role === 'user'
                    ? 'bg-primary text-white'
                    : 'bg-muted text-foreground'
                }`}
              >
                {msg.role === 'assistant' ? (
                  <div className="space-y-0.5">
                    {isAnalyzing && i === 0 ? (
                      <div className="flex items-center gap-2">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                        <span className="text-muted-foreground">Analyzing video...</span>
                      </div>
                    ) : (
                      renderMarkdown(msg.content)
                    )}
                  </div>
                ) : (
                  msg.content
                )}
              </div>

              {msg.role === 'assistant' && msg.refinedPrompt && (
                <div className="space-y-2">
                  <div className="bg-muted/50 border border-border rounded-lg px-3 py-2">
                    <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide mb-1">Refined prompt</p>
                    <p className="text-xs text-foreground leading-relaxed">{msg.refinedPrompt}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onUsePrompt(msg.refinedPrompt!)}
                      className="inline-flex items-center gap-1 rounded-md border border-input bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-accent transition-colors"
                    >
                      <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                      </svg>
                      Use this prompt
                    </button>
                    <button
                      type="button"
                      onClick={() => onGenerateNow(msg.refinedPrompt!, video.options)}
                      disabled={availableSlots <= 0}
                      className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-[11px] font-medium text-white hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      title={availableSlots <= 0 ? 'No available slots — wait for a video to finish' : undefined}
                    >
                      <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      Generate now
                    </button>
                  </div>
                  {availableSlots <= 0 && (
                    <p className="text-[10px] text-amber-400 mt-1">Max concurrent videos reached — wait for a video to finish before generating.</p>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}

        {isTyping && (
          <div className="flex justify-start">
            <div className="bg-muted rounded-xl px-3 py-2 flex items-center gap-1.5">
              <div className="w-1.5 h-1.5 bg-muted-foreground/40 rounded-full animate-bounce [animation-delay:0ms]" />
              <div className="w-1.5 h-1.5 bg-muted-foreground/40 rounded-full animate-bounce [animation-delay:150ms]" />
              <div className="w-1.5 h-1.5 bg-muted-foreground/40 rounded-full animate-bounce [animation-delay:300ms]" />
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="border-t border-border p-3">
        {turnCount >= 10 ? (
          <p className="text-xs text-muted-foreground text-center py-1">
            Maximum turns reached. Use a refined prompt above or close.
          </p>
        ) : (
          <div className="flex items-end gap-2">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              placeholder="Describe what to change..."
              rows={1}
              className="flex-1 resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
              disabled={isTyping}
              maxLength={2000}
            />
            <button
              type="button"
              onClick={() => sendMessage(input)}
              disabled={!input.trim() || isTyping}
              className="shrink-0 h-9 w-9 rounded-lg bg-primary text-white flex items-center justify-center hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isTyping ? (
                <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
              ) : (
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                </svg>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
