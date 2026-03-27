'use client'

import { useState, useCallback, useRef, useEffect } from 'react'
import { Loader2, Pencil, Play, Send, ChevronDown, ChevronUp, ImageIcon, RotateCcw, Check, AlertTriangle, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import type { ChatMessage } from './utils'
import { renderMarkdown } from '@/lib/render-markdown'
import { captureFrames } from './capture-frame'

// ── Shared hook for refinement chat logic ────────────────────

interface UseRefinementChatOptions {
  video: AiVideoGeneration
  enableAnalysis?: boolean
}

export function useRefinementChat({ video, enableAnalysis = false }: UseRefinementChatOptions) {
  const initialMessage: ChatMessage = {
    role: 'assistant',
    content: enableAnalysis && video.status === 'completed'
      ? 'Analyzing video...'
      : video.status === 'failed'
        ? 'What went wrong with this video? Describe the issue and I\'ll help you fix the prompt.'
        : 'What would you like to change about this video? Describe what you\'d like different.',
  }

  const [messages, setMessages] = useState<ChatMessage[]>([initialMessage])
  const [input, setInput] = useState('')
  const [isTyping, setIsTyping] = useState(false)
  const [videoAnalysis, setVideoAnalysis] = useState<string | null>(null)
  const [isAnalyzing, setIsAnalyzing] = useState(enableAnalysis && video.status === 'completed')
  const [capturedFrames, setCapturedFrames] = useState<string[]>([])
  const [selectedFrameIndex, setSelectedFrameIndex] = useState<number | null>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // Auto-scroll on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, isTyping])

  // Focus textarea on mount
  useEffect(() => {
    setTimeout(() => textareaRef.current?.focus(), 100)
  }, [])

  // Auto-analyze video on mount (only when enableAnalysis is true) — P2 #333: uses AbortController
  useEffect(() => {
    if (!enableAnalysis || video.status !== 'completed' || !video.video_url) return

    const controller = new AbortController()

    async function analyzeVideo() {
      try {
        // Try client-side frame capture first (no server ffmpeg needed)
        let frames: string[] | null = null
        try {
          frames = await captureFrames(video.video_url!)
        } catch (err) {
          console.warn('[Video Analysis] Client-side frame capture failed, falling back to server:', err)
        }

        const res = await fetch('/api/ai-videos/analyze-video', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            video_url: video.video_url,
            ...(frames && frames.length > 0 && { frames }),
          }),
          signal: controller.signal,
        })

        if (controller.signal.aborted) return

        if (res.ok) {
          const data = await res.json()
          if (data.analysis && !controller.signal.aborted) {
            setVideoAnalysis(data.analysis)
            setMessages([{
              role: 'assistant',
              content: `I can see the video shows: ${data.analysis}\n\nWhat would you like to change?`,
            }])
          }
        } else {
          if (!controller.signal.aborted) {
            setMessages([{
              role: 'assistant',
              content: 'What would you like to change about this video? Describe what you\'d like different.',
            }])
          }
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') return
        if (!controller.signal.aborted) {
          setMessages([{
            role: 'assistant',
            content: 'What would you like to change about this video? Describe what you\'d like different.',
          }])
        }
      } finally {
        if (!controller.signal.aborted) setIsAnalyzing(false)
      }
    }

    analyzeVideo()
    return () => { controller.abort() }
  }, [enableAnalysis, video.status, video.video_url])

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
        // Capture frames eagerly so thumbnails are ready before user clicks Generate
        if (video.video_url) {
          setCapturedFrames([])
          setSelectedFrameIndex(null)
          captureFrames(video.video_url)
            .then(frames => setCapturedFrames(frames))
            .catch(() => {})
        }
      } else if (data.message) {
        setMessages(prev => [...prev, { role: 'assistant', content: data.message }])
      }
    } catch {
      setMessages(prev => [...prev, { role: 'assistant', content: 'Network error. Please try again.' }])
    } finally {
      setIsTyping(false)
    }
  }, [messages, isTyping, video, videoAnalysis])

  const turnCount = messages.filter(m => m.role === 'user').length

  function handleInputChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    setInput(e.target.value)
    const el = e.target
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 120) + 'px'
  }

  return {
    messages,
    input,
    isTyping,
    isAnalyzing,
    turnCount,
    capturedFrames,
    selectedFrameIndex,
    setSelectedFrameIndex,
    messagesEndRef,
    textareaRef,
    sendMessage,
    handleInputChange,
    setInput,
  }
}

// ── Shared message list + input UI ───────────────────────────

interface SwapFrameConfig {
  videoUrl: string
  videoId: string
  isEligible: boolean // true if seedance + supabase URL + completed
}

type SwapFlowState = 'idle' | 'generating' | 'reviewing' | 'approved' | 'error'

interface RefinementChatMessagesProps {
  messages: ChatMessage[]
  isTyping: boolean
  isAnalyzing: boolean
  turnCount: number
  input: string
  messagesEndRef: React.RefObject<HTMLDivElement | null>
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
  availableSlots: number
  capturedFrames: string[]
  selectedFrameIndex: number | null
  onSelectFrame: (idx: number | null) => void
  onSend: (text: string) => void
  onInputChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void
  onUsePrompt: (prompt: string) => void
  onGenerateNow: (prompt: string, frameBase64?: string) => void
  onSwapFrameGenerate?: (prompt: string, frameUrl: string) => void
  swapFrameConfig?: SwapFrameConfig
  onKeyDown?: (e: React.KeyboardEvent) => void
}

// ── Fun rotating messages during image generation ───────────────────

const IMAGE_GEN_MESSAGES = [
  'Interpreting the scene...',
  'Laying out composition...',
  'Rendering the subject...',
  'Painting light and shadow...',
  'Blending colors and tones...',
  'Crafting fine details...',
  'Texturing surfaces...',
  'Adjusting depth of field...',
  'Balancing the palette...',
  'Adding atmosphere...',
  'Sharpening edges...',
  'Simulating materials...',
  'Applying finishing touches...',
  'Polishing reflections...',
  'Breathing life into pixels...',
  'Almost ready...',
]

function useRotatingMessage(active: boolean, intervalMs = 3000) {
  const [index, setIndex] = useState(() => Math.floor(Math.random() * IMAGE_GEN_MESSAGES.length))
  const usedRef = useRef<Set<number>>(new Set())

  useEffect(() => {
    if (!active) {
      usedRef.current.clear()
      return
    }
    const id = setInterval(() => {
      if (usedRef.current.size >= IMAGE_GEN_MESSAGES.length) usedRef.current.clear()
      let next: number
      do { next = Math.floor(Math.random() * IMAGE_GEN_MESSAGES.length) } while (usedRef.current.has(next))
      usedRef.current.add(next)
      setIndex(next)
    }, intervalMs)
    return () => clearInterval(id)
  }, [active, intervalMs])

  return IMAGE_GEN_MESSAGES[index]
}

// ── Step progress indicator (Lovable/Claude-style) ──────────────────

type StepStatus = 'done' | 'active' | 'pending' | 'error'

function StepIndicator({ label, status }: { label: string; status: StepStatus }) {
  return (
    <div className="flex items-center gap-2 py-0.5">
      {status === 'done' && <Check className="h-3 w-3 text-primary shrink-0" />}
      {status === 'active' && <Loader2 className="h-3 w-3 animate-spin text-primary shrink-0" />}
      {status === 'pending' && <div className="h-3 w-3 rounded-full border border-muted-foreground/30 shrink-0" />}
      {status === 'error' && <AlertTriangle className="h-3 w-3 text-destructive shrink-0" />}
      <span className={`text-[11px] ${
        status === 'active' ? 'text-foreground font-medium' :
        status === 'done' ? 'text-muted-foreground' :
        status === 'error' ? 'text-destructive' :
        'text-muted-foreground/50'
      }`}>
        {label}
      </span>
    </div>
  )
}

// ── Refined prompt card with collapsible prompt + step progress ──────

function RefinedPromptCard({
  refinedPrompt,
  availableSlots,
  showSwapFrame,
  isLatest,
  isSwapLoading,
  swapState,
  swapFrameUrl,
  swapError,
  swapMismatch,
  cachedFrameUrl,
  onGenerateNow,
  onUsePrompt,
  onSwapFrame,
  onSwapApprove,
  onSwapRetry,
  onSwapCancel,
}: {
  refinedPrompt: string
  availableSlots: number
  showSwapFrame: boolean
  isLatest: boolean
  isSwapLoading: boolean
  swapState: SwapFlowState
  swapFrameUrl: string | null
  swapError: string
  swapMismatch: string
  onGenerateNow: (prompt: string) => void
  onUsePrompt: (prompt: string) => void
  onSwapFrame: (prompt: string) => void
  cachedFrameUrl: string | null
  onSwapApprove: () => void
  onSwapRetry: () => void
  onSwapCancel: () => void
}) {
  const [promptExpanded, setPromptExpanded] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [editedPrompt, setEditedPrompt] = useState(refinedPrompt)
  const editTextareaRef = useRef<HTMLTextAreaElement>(null)
  const isActive = isLatest && swapState !== 'idle' && swapState !== 'approved'
  const rotatingMsg = useRotatingMessage(isLatest && isSwapLoading)

  // The prompt to use for all actions (edited or original)
  const activePrompt = isEditing ? editedPrompt : (editedPrompt !== refinedPrompt ? editedPrompt : refinedPrompt)

  // Truncate to "Refined prompt · first few words..."
  const promptPreview = activePrompt.split(/\s+/).slice(0, 4).join(' ') + '...'

  // Determine step statuses
  const getStepStatuses = (): { refine: StepStatus; image: StepStatus; video: StepStatus } => {
    if (swapState === 'idle') return { refine: 'done', image: 'pending', video: 'pending' }
    if (swapState === 'generating') return { refine: 'done', image: 'active', video: 'pending' }
    if (swapState === 'reviewing') return { refine: 'done', image: 'done', video: 'pending' }
    if (swapState === 'approved') return { refine: 'done', image: 'done', video: 'active' }
    if (swapState === 'error') return { refine: 'done', image: 'error', video: 'pending' }
    return { refine: 'done', image: 'active', video: 'pending' }
  }

  const steps = getStepStatuses()

  return (
    <div className="space-y-2">
      {/* Compact collapsible refined prompt — single line */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => { setPromptExpanded(prev => !prev); setIsEditing(false) }}
          className="flex-1 min-w-0 flex items-center gap-1.5 bg-muted/50 border border-border rounded-lg px-2.5 py-1.5 text-left hover:bg-muted/80 transition-colors"
        >
          <ChevronRight className={`h-3 w-3 text-muted-foreground shrink-0 transition-transform ${promptExpanded ? 'rotate-90' : ''}`} />
          <span className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide shrink-0">Prompt</span>
          <span className="text-[11px] text-foreground/70 truncate">{promptPreview}</span>
        </button>
        {isLatest && (
          <button
            type="button"
            onClick={() => { setPromptExpanded(true); setIsEditing(true); setTimeout(() => editTextareaRef.current?.focus(), 50) }}
            className="shrink-0 p-1.5 rounded-md border border-border hover:bg-muted transition-colors text-muted-foreground hover:text-foreground"
            title="Edit prompt"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {promptExpanded && (
        <div className="bg-muted/30 border border-border rounded-lg px-3 py-2">
          {isEditing && isLatest ? (
            <div className="space-y-1.5">
              <textarea
                ref={editTextareaRef}
                value={editedPrompt}
                onChange={(e) => setEditedPrompt(e.target.value)}
                className="w-full text-xs text-foreground leading-relaxed bg-transparent border-none outline-none resize-none min-h-[60px]"
                rows={4}
                maxLength={1500}
              />
              <div className="flex items-center gap-1.5 justify-end">
                <span className="text-[9px] text-muted-foreground mr-auto">{editedPrompt.length}/1500</span>
                <button
                  type="button"
                  onClick={() => { setEditedPrompt(refinedPrompt); setIsEditing(false) }}
                  className="text-[10px] text-muted-foreground hover:text-foreground transition-colors px-1.5 py-0.5"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => { setIsEditing(false) }}
                  className="text-[10px] font-medium text-primary hover:text-primary/80 transition-colors px-1.5 py-0.5"
                >
                  Save
                </button>
              </div>
            </div>
          ) : (
            <p className="text-xs text-foreground leading-relaxed">{activePrompt}</p>
          )}
        </div>
      )}

      {/* Step progress — shown when swap flow is active */}
      {showSwapFrame && isActive && (
        <div className="rounded-lg border border-border bg-card px-3 py-2.5 space-y-1">
          <StepIndicator label="Prompt refined" status={steps.refine} />
          <StepIndicator
            label={
              steps.image === 'error' ? 'Image generation failed'
              : steps.image === 'active' ? rotatingMsg
              : steps.image === 'done' ? 'First frame ready'
              : 'Generate first frame'
            }
            status={steps.image}
          />
          <StepIndicator label="Generate video" status={steps.video} />

          {isSwapLoading && (
            <button
              type="button"
              onClick={onSwapCancel}
              className="mt-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors"
            >
              Cancel
            </button>
          )}
        </div>
      )}

      {/* Cached frame for previous (non-latest) refined prompts */}
      {!isLatest && cachedFrameUrl && (
        <div className="rounded-lg overflow-hidden border border-border opacity-70">
          <img
            src={cachedFrameUrl}
            alt="Previously generated frame"
            className="w-full aspect-video object-cover"
          />
          <div className="px-2 py-1 bg-muted/50 text-[10px] text-muted-foreground flex items-center gap-1">
            <ImageIcon className="h-2.5 w-2.5" />
            Previous frame
          </div>
        </div>
      )}

      {/* Frame preview on review — only on latest */}
      {isLatest && swapState === 'reviewing' && swapFrameUrl && (
        <div className="space-y-2">
          <div className="rounded-lg overflow-hidden border border-border">
            <img
              src={swapFrameUrl}
              alt="Generated first frame"
              className="w-full aspect-video object-cover"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onSwapRetry}
              className="inline-flex items-center gap-1 rounded-md border border-input bg-background px-2 py-1 text-[10px] font-medium text-foreground hover:bg-accent transition-colors"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              Regenerate
            </button>
            <button
              type="button"
              onClick={onSwapApprove}
              className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-1 text-[10px] font-medium text-white hover:bg-primary/90 transition-colors"
            >
              <Check className="h-2.5 w-2.5" />
              Use frame & generate video
            </button>
            <button
              type="button"
              onClick={onSwapCancel}
              className="ml-auto text-[10px] text-muted-foreground hover:text-foreground transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Error state — only on latest */}
      {isLatest && swapState === 'error' && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 space-y-2">
          <p className="text-[11px] text-destructive">{swapError}</p>

          {/* Collapsible prompt used for this generation */}
          <div className="space-y-1.5">
            <button
              type="button"
              onClick={() => setPromptExpanded(prev => !prev)}
              className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors"
            >
              <ChevronRight className={`h-2.5 w-2.5 transition-transform ${promptExpanded ? 'rotate-90' : ''}`} />
              View prompt used
            </button>
            {promptExpanded && (
              <div className="bg-background/60 border border-border rounded-md px-2.5 py-2">
                {isEditing ? (
                  <div className="space-y-1.5">
                    <textarea
                      ref={editTextareaRef}
                      value={editedPrompt}
                      onChange={(e) => setEditedPrompt(e.target.value)}
                      className="w-full text-xs text-foreground leading-relaxed bg-transparent border-none outline-none resize-none min-h-[60px]"
                      rows={4}
                      maxLength={1500}
                    />
                    <div className="flex items-center gap-1.5 justify-end">
                      <span className="text-[9px] text-muted-foreground mr-auto">{editedPrompt.length}/1500</span>
                      <button type="button" onClick={() => { setEditedPrompt(refinedPrompt); setIsEditing(false) }}
                        className="text-[10px] text-muted-foreground hover:text-foreground transition-colors px-1.5 py-0.5">Cancel</button>
                      <button type="button" onClick={() => setIsEditing(false)}
                        className="text-[10px] font-medium text-primary hover:text-primary/80 transition-colors px-1.5 py-0.5">Save</button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-1.5">
                    <p className="text-xs text-foreground/80 leading-relaxed flex-1">{activePrompt}</p>
                    <button
                      type="button"
                      onClick={() => { setIsEditing(true); setTimeout(() => editTextareaRef.current?.focus(), 50) }}
                      className="shrink-0 p-1 rounded hover:bg-muted transition-colors text-muted-foreground hover:text-foreground"
                      title="Edit prompt"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onSwapFrame(activePrompt)}
              className="inline-flex items-center gap-1 rounded-md border border-input bg-background px-2 py-1 text-[10px] font-medium text-foreground hover:bg-accent transition-colors"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              {editedPrompt !== refinedPrompt ? 'Retry with edited prompt' : 'Try Again'}
            </button>
            <button
              type="button"
              onClick={onSwapCancel}
              className="text-[10px] text-muted-foreground hover:text-foreground transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Action buttons — hidden during active swap flow */}
      {isLatest && !isActive && (
        <>
          <GenerateButtonGroup
            refinedPrompt={activePrompt}
            availableSlots={availableSlots}
            showSwapFrame={showSwapFrame}
            isSwapLoading={isSwapLoading}
            onGenerateNow={onGenerateNow}
            onUsePrompt={onUsePrompt}
            onSwapFrame={onSwapFrame}
          />
          {availableSlots <= 0 && (
            <p className="text-[10px] text-amber-400 mt-1">Max concurrent videos reached — wait for a video to finish before generating.</p>
          )}
        </>
      )}
    </div>
  )
}

// ── Split button: "Generate now" with dropdown for secondary options ──

function GenerateButtonGroup({
  refinedPrompt,
  availableSlots,
  showSwapFrame,
  isSwapLoading,
  onGenerateNow,
  onUsePrompt,
  onSwapFrame,
}: {
  refinedPrompt: string
  availableSlots: number
  showSwapFrame: boolean
  isSwapLoading: boolean
  onGenerateNow: (prompt: string) => void
  onUsePrompt: (prompt: string) => void
  onSwapFrame: (prompt: string) => void
}) {
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  // Close dropdown on outside click
  useEffect(() => {
    if (!dropdownOpen) return
    function handleClick(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [dropdownOpen])

  const disabled = availableSlots <= 0

  // Primary action: if swap-eligible → swap frame + generate, else → generate directly
  function handlePrimary() {
    if (showSwapFrame) {
      onSwapFrame(refinedPrompt)
    } else {
      onGenerateNow(refinedPrompt)
    }
  }

  return (
    <div className="flex items-center gap-2 flex-wrap">
      {/* Split button */}
      <div className="relative inline-flex" ref={dropdownRef}>
        <button
          type="button"
          onClick={handlePrimary}
          disabled={disabled || isSwapLoading}
          className="inline-flex items-center gap-1 rounded-l-md bg-primary px-2.5 py-1 text-[11px] font-medium text-white hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          title={disabled ? 'No available slots — wait for a video to finish' : showSwapFrame ? 'Generate corrected frame, then create video' : 'Generate video with this prompt'}
        >
          <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          Generate now
        </button>
        <button
          type="button"
          onClick={() => setDropdownOpen(prev => !prev)}
          disabled={disabled}
          className="inline-flex items-center rounded-r-md border-l border-white/20 bg-primary px-1 py-1 text-white hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          aria-label="More generate options"
        >
          <ChevronDown className="h-3 w-3" />
        </button>

        {/* Dropdown menu */}
        {dropdownOpen && (
          <div className="absolute right-0 top-full mt-1 z-50 min-w-[160px] rounded-md border border-border bg-popover shadow-md py-1">
            <button
              type="button"
              onClick={() => {
                setDropdownOpen(false)
                onUsePrompt(refinedPrompt)
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-[11px] text-foreground hover:bg-accent transition-colors"
            >
              <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
              </svg>
              Use this prompt
            </button>
            {showSwapFrame && (
              <button
                type="button"
                onClick={() => {
                  setDropdownOpen(false)
                  onGenerateNow(refinedPrompt)
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-[11px] text-foreground hover:bg-accent transition-colors"
              >
                <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                Generate without frame
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export function RefinementChatMessages({
  messages,
  isTyping,
  isAnalyzing,
  turnCount,
  input,
  messagesEndRef,
  textareaRef,
  availableSlots,
  capturedFrames,
  selectedFrameIndex,
  onSelectFrame,
  onSend,
  onInputChange,
  onUsePrompt,
  onGenerateNow,
  onSwapFrameGenerate,
  swapFrameConfig,
  onKeyDown,
}: RefinementChatMessagesProps) {
  const [swapState, setSwapState] = useState<SwapFlowState>('idle')
  const [swapFrameUrl, setSwapFrameUrl] = useState<string | null>(null)
  const [swapError, setSwapError] = useState('')
  const [swapMismatch, setSwapMismatch] = useState('')
  const [swapPromptForGenerate, setSwapPromptForGenerate] = useState('')
  const swapAbortRef = useRef<AbortController | null>(null)
  const autoSwapTriggeredRef = useRef<string | null>(null)
  const [frameCache, setFrameCache] = useState<Record<string, string>>({})
  const [expandedPrompts, setExpandedPrompts] = useState<Set<number>>(new Set())

  function toggleExpand(idx: number) {
    setExpandedPrompts(prev => {
      const next = new Set(prev)
      next.has(idx) ? next.delete(idx) : next.add(idx)
      return next
    })
  }

  // Cleanup on unmount
  useEffect(() => {
    return () => { swapAbortRef.current?.abort() }
  }, [])

  const isSwapEligible = swapFrameConfig?.isEligible && !!onSwapFrameGenerate

  // Auto-start image generation when a new refined prompt appears (swap-eligible videos only)
  const latestRefinedPrompt = messages.filter(m => m.role === 'assistant' && (m as { refinedPrompt?: string }).refinedPrompt).pop()
  const latestRefinedPromptText = (latestRefinedPrompt as { refinedPrompt?: string } | undefined)?.refinedPrompt
  // Reset swap state when a NEW refined prompt arrives (user refined again)
  useEffect(() => {
    if (latestRefinedPromptText && latestRefinedPromptText !== autoSwapTriggeredRef.current) {
      swapAbortRef.current?.abort()
      setSwapState('idle')
      setSwapFrameUrl(null)
      setSwapError('')
      setSwapMismatch('')
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestRefinedPromptText])

  // Auto-start image generation for the latest refined prompt
  useEffect(() => {
    if (
      isSwapEligible &&
      latestRefinedPromptText &&
      latestRefinedPromptText !== autoSwapTriggeredRef.current &&
      swapState === 'idle' &&
      availableSlots > 0
    ) {
      autoSwapTriggeredRef.current = latestRefinedPromptText
      handleSwapFrame(latestRefinedPromptText)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestRefinedPromptText, isSwapEligible, swapState, availableSlots])

  async function handleSwapFrame(refinedPrompt: string) {
    if (!swapFrameConfig?.videoId) return

    const controller = new AbortController()
    swapAbortRef.current = controller
    setSwapState('generating')
    setSwapError('')
    setSwapFrameUrl(null)
    setSwapPromptForGenerate(refinedPrompt)

    try {
      const res = await fetch('/api/ai-videos/swap-frame', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoId: swapFrameConfig.videoId,
          refinedPrompt,
        }),
        signal: controller.signal,
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: 'Something went wrong' }))
        throw new Error(data.error || 'Failed to generate frame')
      }

      const data = await res.json()
      if (controller.signal.aborted) return

      setSwapFrameUrl(data.frameUrl)
      setSwapMismatch(data.mismatchSummary || '')
      setSwapState('reviewing')
      setFrameCache(prev => ({ ...prev, [refinedPrompt]: data.frameUrl }))
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      setSwapError((err as Error).message || 'Something went wrong')
      setSwapState('error')
    }
  }

  function handleSwapApprove() {
    if (swapFrameUrl && swapPromptForGenerate && onSwapFrameGenerate) {
      setSwapState('approved')
      onSwapFrameGenerate(swapPromptForGenerate, swapFrameUrl)
    }
  }

  function handleSwapRetry() {
    if (swapPromptForGenerate) {
      handleSwapFrame(swapPromptForGenerate)
    }
  }

  function handleSwapCancel() {
    swapAbortRef.current?.abort()
    setSwapState('idle')
    setSwapFrameUrl(null)
    setSwapError('')
  }

  const isSwapLoading = swapState === 'generating'
  const showSwapFrame = isSwapEligible


  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      onSend(input)
    }
    onKeyDown?.(e)
  }

  return (
    <>
      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {(() => {
          // Find index of the last message with a refined prompt
          let lastRefinedIdx = -1
          for (let j = messages.length - 1; j >= 0; j--) {
            if (messages[j].role === 'assistant' && (messages[j] as { refinedPrompt?: string }).refinedPrompt) {
              lastRefinedIdx = j
              break
            }
          }
          return messages.map((msg, i) => (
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
                  {/* Step 1: Frame picker — shown only for latest message while no frame selected */}
                  {capturedFrames.length > 0 && i === messages.length - 1 && selectedFrameIndex === null && (
                    <div className="bg-muted/50 border border-border rounded-lg px-3 py-2.5 space-y-2">
                      <p className="text-xs text-foreground">Which frame best represents the visual style you want to keep?</p>
                      <div className="flex flex-col gap-2">
                        {capturedFrames.map((frame, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => onSelectFrame(idx)}
                            className="relative w-full rounded-md overflow-hidden border-2 border-transparent hover:border-primary/60 transition-colors aspect-video"
                            title={`Frame ${idx + 1}`}
                          >
                            <img
                              src={`data:image/jpeg;base64,${frame}`}
                              alt={`Frame ${idx + 1}`}
                              className="w-full h-full object-cover"
                            />
                            <span className="absolute bottom-1 left-1 bg-black/50 text-white text-[9px] px-1 rounded">
                              {idx + 1}
                            </span>
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => onGenerateNow(msg.refinedPrompt!)}
                        className="text-[10px] text-muted-foreground hover:text-foreground transition-colors underline underline-offset-2"
                      >
                        Skip — generate without a reference frame
                      </button>
                    </div>
                  )}

                  {/* Step 2: After frame selected (or no frames available) — show refined prompt + actions */}
                  {(selectedFrameIndex !== null || capturedFrames.length === 0 || i !== messages.length - 1) && (
                    <>
                      {/* Collapsed reference badge */}
                      {selectedFrameIndex !== null && i === messages.length - 1 && capturedFrames[selectedFrameIndex] && (
                        <div className="flex items-center gap-2">
                          <img
                            src={`data:image/jpeg;base64,${capturedFrames[selectedFrameIndex]}`}
                            alt="Selected reference frame"
                            className="w-10 h-6 rounded object-cover flex-shrink-0"
                          />
                          <span className="text-[10px] text-muted-foreground">Visual reference selected</span>
                          <button
                            type="button"
                            onClick={() => onSelectFrame(null)}
                            className="text-[10px] text-muted-foreground hover:text-foreground transition-colors underline underline-offset-2 ml-auto"
                          >
                            Change
                          </button>
                        </div>
                      )}

                      <div className="bg-muted/50 border border-border rounded-lg px-3 py-2 space-y-1.5">
                        <p className="text-xs text-foreground leading-relaxed">{msg.content}</p>
                        <button
                          type="button"
                          onClick={() => toggleExpand(i)}
                          className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors"
                        >
                          {expandedPrompts.has(i) ? (
                            <>Hide full prompt <ChevronUp className="h-3 w-3" /></>
                          ) : (
                            <>View full prompt <ChevronDown className="h-3 w-3" /></>
                          )}
                        </button>
                        {expandedPrompts.has(i) && (
                          <div className="border-t border-border pt-1.5">
                            <p className="text-[10px] text-muted-foreground leading-relaxed max-h-32 overflow-y-auto">
                              {msg.refinedPrompt}
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => onUsePrompt(msg.refinedPrompt!)}
                          className="gap-1 text-xs"
                        >
                          <Pencil className="h-3 w-3" />
                          Use this prompt
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            const frameBase64 = selectedFrameIndex !== null ? capturedFrames[selectedFrameIndex] : undefined
                            onGenerateNow(msg.refinedPrompt!, frameBase64)
                          }}
                          disabled={availableSlots <= 0}
                          className="gap-1 text-xs"
                          title={availableSlots <= 0 ? 'No available slots — wait for a video to finish' : undefined}
                        >
                          <Play className="h-3 w-3" />
                          Generate now
                        </Button>
                      </div>
                      {availableSlots <= 0 && (
                        <p className="text-xs text-muted-foreground mt-1">Max concurrent videos reached — wait for a video to finish before generating.</p>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        ))})()}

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
              onChange={onInputChange}
              onKeyDown={handleKeyDown}
              placeholder="Describe what to change..."
              rows={1}
              className="flex-1 resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
              disabled={isTyping}
              maxLength={2000}
            />
            <button
              type="button"
              onClick={() => onSend(input)}
              disabled={!input.trim() || isTyping}
              className="shrink-0 h-9 w-9 rounded-lg bg-primary text-white flex items-center justify-center hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isTyping ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
            </button>
          </div>
        )}
      </div>
    </>
  )
}
