'use client'

import { useState, useCallback, useRef, useEffect } from 'react'
import { Loader2, ImageIcon, RotateCcw, Check, AlertTriangle, ChevronRight, Pencil, PlayCircle, Send } from 'lucide-react'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import type { ChatMessage } from './utils'
import { renderMarkdown } from '@/lib/render-markdown'
import { captureAndUploadFrame, captureFrames } from './capture-frame'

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
        // Capture frames client-side (no ffmpeg on Vercel serverless)
        let frames: string[] = []
        try {
          frames = await captureFrames(video.video_url!)
        } catch {
          // Frame capture failed — send without frames, API will return graceful error
        }

        const res = await fetch('/api/ai-videos/analyze-video', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ frames: frames.length > 0 ? frames : undefined, video_url: video.video_url }),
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
  onSend: (text: string) => void
  onInputChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void
  onUsePrompt: (prompt: string) => void
  onGenerateNow: (prompt: string) => void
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
      {status === 'done' && <Check className="h-3 w-3 text-emerald-500 shrink-0" />}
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
  swapImagePrompt,
  onGenerateNow,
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
  onSwapFrame: (prompt: string) => void
  cachedFrameUrl: string | null
  swapImagePrompt: string
  onSwapApprove: (prompt: string) => void
  onSwapRetry: (editedImagePrompt?: string) => void
  onSwapCancel: () => void
}) {
  const [promptExpanded, setPromptExpanded] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [editedPrompt, setEditedPrompt] = useState(refinedPrompt)
  const editTextareaRef = useRef<HTMLTextAreaElement>(null)
  const [imagePromptExpanded, setImagePromptExpanded] = useState(false)
  const [isEditingImagePrompt, setIsEditingImagePrompt] = useState(false)
  const [editedImagePrompt, setEditedImagePrompt] = useState(swapImagePrompt)
  const imagePromptTextareaRef = useRef<HTMLTextAreaElement>(null)
  // User's choice: preview frame first or generate directly
  const [userChoice, setUserChoice] = useState<'undecided' | 'preview' | 'direct'>('undecided')
  // Sync when swapImagePrompt changes (new frame generated)
  useEffect(() => { setEditedImagePrompt(swapImagePrompt) }, [swapImagePrompt])
  const imagePromptEdited = editedImagePrompt !== swapImagePrompt && editedImagePrompt.length > 0
  const isActive = isLatest && swapState !== 'idle' && swapState !== 'approved'
  const rotatingMsg = useRotatingMessage(isLatest && isSwapLoading)

  // The prompt to use for all actions (edited or original)
  const activePrompt = editedPrompt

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
      {/* Video prompt — only shown for non-latest cards, or when user reaches the video prompt step */}
      {!isLatest && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setPromptExpanded(prev => !prev)}
            className="flex-1 min-w-0 flex items-center gap-1.5 bg-muted/50 border border-border rounded-lg px-2.5 py-1.5 text-left hover:bg-muted/80 transition-colors"
          >
            <ChevronRight className={`h-3 w-3 text-muted-foreground shrink-0 transition-transform ${promptExpanded ? 'rotate-90' : ''}`} />
            <span className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide shrink-0">Video Prompt</span>
            <span className="text-[11px] text-foreground/70 truncate">{promptPreview}</span>
          </button>
        </div>
      )}
      {!isLatest && promptExpanded && (
        <div className="bg-muted/30 border border-border rounded-lg px-3 py-2">
          <p className="text-xs text-foreground leading-relaxed">{activePrompt}</p>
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
          {/* 1. Frame image */}
          <div className="rounded-lg overflow-hidden border border-border">
            <img
              src={swapFrameUrl}
              alt="Generated first frame"
              className="w-full aspect-video object-cover"
            />
          </div>

          {/* Warning if reference capture failed */}
          {swapMismatch && (
            <p className="text-[10px] text-amber-500 flex items-center gap-1">
              <AlertTriangle className="h-3 w-3 shrink-0" />
              {swapMismatch}
            </p>
          )}

          {/* 2. Image prompt — editable, with regenerate */}
          {swapImagePrompt && (
            <div>
              <button
                type="button"
                onClick={() => { setImagePromptExpanded(prev => !prev); setIsEditingImagePrompt(false) }}
                className="flex items-center gap-1.5 bg-muted/50 border border-border rounded-lg px-2.5 py-1.5 text-left hover:bg-muted/80 transition-colors w-full"
              >
                <ChevronRight className={`h-3 w-3 text-muted-foreground shrink-0 transition-transform ${imagePromptExpanded ? 'rotate-90' : ''}`} />
                <span className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide shrink-0">Image Prompt</span>
                <span className="text-[11px] text-foreground/70 truncate">{editedImagePrompt.split(/\s+/).slice(0, 4).join(' ')}...</span>
              </button>
              {imagePromptExpanded && (
                <div className="bg-muted/30 border border-border border-t-0 rounded-b-lg px-3 py-2">
                  {isEditingImagePrompt ? (
                    <div className="space-y-1.5">
                      <textarea
                        ref={imagePromptTextareaRef}
                        value={editedImagePrompt}
                        onChange={(e) => setEditedImagePrompt(e.target.value)}
                        className="w-full text-xs text-foreground leading-relaxed bg-transparent border-none outline-none resize-none min-h-[60px]"
                        rows={4}
                        maxLength={1500}
                      />
                      <div className="flex items-center gap-1.5 justify-end">
                        <span className="text-[9px] text-muted-foreground mr-auto">{editedImagePrompt.length}/1500</span>
                        <button type="button" onClick={() => { setEditedImagePrompt(swapImagePrompt); setIsEditingImagePrompt(false) }}
                          className="text-[10px] text-muted-foreground hover:text-foreground transition-colors px-1.5 py-0.5">Cancel</button>
                        <button type="button" onClick={() => setIsEditingImagePrompt(false)}
                          className="text-[10px] font-medium text-primary hover:text-primary/80 transition-colors px-1.5 py-0.5">Save</button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2">
                      <p className="text-xs text-foreground leading-relaxed flex-1">{editedImagePrompt}</p>
                      <button
                        type="button"
                        onClick={() => { setIsEditingImagePrompt(true); setTimeout(() => imagePromptTextareaRef.current?.focus(), 50) }}
                        className="shrink-0 p-1 rounded hover:bg-muted transition-colors text-muted-foreground hover:text-foreground"
                        title="Edit image prompt"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Image actions: regenerate or approve frame */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onSwapRetry(imagePromptEdited ? editedImagePrompt : undefined)}
              className="inline-flex items-center gap-1 rounded-md border border-input bg-background px-2 py-1 text-[10px] font-medium text-foreground hover:bg-accent transition-colors"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              {imagePromptEdited ? 'Regenerate with new prompt' : 'Regenerate'}
            </button>
            <button
              type="button"
              onClick={onSwapCancel}
              className="text-[10px] text-muted-foreground hover:text-foreground transition-colors"
            >
              Cancel
            </button>
          </div>

          {/* 3. Video prompt — shown last, editable, with final approve */}
          <div className="border-t border-border pt-2 space-y-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => { setPromptExpanded(prev => !prev); setIsEditing(false) }}
                className="flex-1 min-w-0 flex items-center gap-1.5 bg-muted/50 border border-border rounded-lg px-2.5 py-1.5 text-left hover:bg-muted/80 transition-colors"
              >
                <ChevronRight className={`h-3 w-3 text-muted-foreground shrink-0 transition-transform ${promptExpanded ? 'rotate-90' : ''}`} />
                <span className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide shrink-0">Video Prompt</span>
                <span className="text-[11px] text-foreground/70 truncate">{promptPreview}</span>
              </button>
              <button
                type="button"
                onClick={() => { setPromptExpanded(true); setIsEditing(true); setTimeout(() => editTextareaRef.current?.focus(), 50) }}
                className="shrink-0 p-1.5 rounded-md border border-border hover:bg-muted transition-colors text-muted-foreground hover:text-foreground"
                title="Edit video prompt"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            </div>
            {promptExpanded && (
              <div className="bg-muted/30 border border-border rounded-lg px-3 py-2">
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
                  <p className="text-xs text-foreground leading-relaxed">{activePrompt}</p>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => onSwapApprove(activePrompt)}
              className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-[11px] font-medium text-white hover:bg-primary/90 transition-colors w-full justify-center"
            >
              <Check className="h-3.5 w-3.5" />
              Approve & generate video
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

      {/* Action flow — hidden during active swap flow */}
      {isLatest && !isActive && (
        <>
          {/* Step 1: Ask user if they want to preview frame first */}
          {showSwapFrame && userChoice === 'undecided' && (
            <div className="space-y-2">
              <p className="text-[11px] text-muted-foreground">Would you like to preview the first frame before generating the video?</p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => { setUserChoice('preview'); onSwapFrame(activePrompt) }}
                  disabled={availableSlots <= 0}
                  className="inline-flex items-center gap-1.5 rounded-md border border-input bg-background px-3 py-1.5 text-[11px] font-medium text-foreground hover:bg-accent transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  Yes, preview frame
                </button>
                <button
                  type="button"
                  onClick={() => setUserChoice('direct')}
                  className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-[11px] font-medium text-white hover:bg-primary/90 transition-colors"
                >
                  <PlayCircle className="h-3.5 w-3.5" />
                  No, generate video prompt
                </button>
              </div>
            </div>
          )}

          {/* Step 1 (no swap eligible): go straight to video prompt */}
          {!showSwapFrame && userChoice === 'undecided' && (
            <button
              type="button"
              onClick={() => onGenerateNow(activePrompt)}
              disabled={availableSlots <= 0}
              className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-[11px] font-medium text-white hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <PlayCircle className="h-3.5 w-3.5" />
              Generate video
            </button>
          )}

          {/* Step 2 (direct path): show video prompt + generate button */}
          {userChoice === 'direct' && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => onGenerateNow(activePrompt)}
                disabled={availableSlots <= 0}
                className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-[11px] font-medium text-white hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed w-full justify-center"
              >
                <PlayCircle className="h-3.5 w-3.5" />
                Generate video
              </button>
              <button
                type="button"
                onClick={() => setUserChoice('undecided')}
                className="text-[10px] text-muted-foreground hover:text-foreground transition-colors"
              >
                Back
              </button>
            </div>
          )}

          {availableSlots <= 0 && (
            <p className="text-[10px] text-amber-400 mt-1">Max concurrent videos reached — wait for a video to finish before generating.</p>
          )}
        </>
      )}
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
  onSend,
  onInputChange,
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
  const [swapImagePrompt, setSwapImagePrompt] = useState('')
  const swapAbortRef = useRef<AbortController | null>(null)
  const prevRefinedPromptRef = useRef<string | null>(null)
  // Per-prompt frame cache: maps refinedPrompt text → generated frame URL
  const [frameCache, setFrameCache] = useState<Record<string, string>>({})

  // Cleanup on unmount
  useEffect(() => {
    return () => { swapAbortRef.current?.abort() }
  }, [])

  const isSwapEligible = swapFrameConfig?.isEligible && !!onSwapFrameGenerate

  const latestRefinedPrompt = messages.filter(m => m.role === 'assistant' && (m as { refinedPrompt?: string }).refinedPrompt).pop()
  const latestRefinedPromptText = (latestRefinedPrompt as { refinedPrompt?: string } | undefined)?.refinedPrompt
  // Reset swap state when a NEW refined prompt arrives (user refined again)
  useEffect(() => {
    if (latestRefinedPromptText && latestRefinedPromptText !== prevRefinedPromptRef.current) {
      prevRefinedPromptRef.current = latestRefinedPromptText
      // Abort any in-flight request and reset state for the new prompt
      swapAbortRef.current?.abort()
      setSwapState('idle')
      setSwapFrameUrl(null)
      setSwapError('')
      setSwapMismatch('')
      setSwapImagePrompt('')
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestRefinedPromptText])

  // Frame generation is now manual — user clicks "Generate now" button.
  // This avoids burning credits on every prompt refinement iteration.

  async function handleSwapFrame(refinedPrompt: string, editedImagePrompt?: string) {
    if (!swapFrameConfig?.videoId) return

    const controller = new AbortController()
    swapAbortRef.current = controller
    setSwapState('generating')
    setSwapError('')
    setSwapFrameUrl(null)
    setSwapPromptForGenerate(refinedPrompt)

    try {
      // Capture first frame from original video → upload to Supabase → use as reference for Seedream img2img
      // This preserves scene composition (background, lighting, objects) while applying prompt changes
      // Timeout: if capture/upload takes >20s, proceed without reference image
      let referenceFrameUrl: string | undefined
      if (swapFrameConfig.videoUrl) {
        const captureTimeout = new Promise<null>(resolve => setTimeout(() => resolve(null), 20_000))
        referenceFrameUrl = (await Promise.race([captureAndUploadFrame(swapFrameConfig.videoUrl), captureTimeout])) ?? undefined
        console.log(`[Swap Frame] Reference capture ${referenceFrameUrl ? 'OK' : 'FAILED'} for: ${swapFrameConfig.videoUrl.slice(0, 80)}`)
      }

      const res = await fetch('/api/ai-videos/swap-frame', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoId: swapFrameConfig.videoId,
          refinedPrompt,
          ...(referenceFrameUrl ? { referenceFrameUrl } : {}),
          ...(editedImagePrompt ? { imagePrompt: editedImagePrompt } : {}),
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
      setSwapImagePrompt(data.correctedPrompt || '')
      const warnings: string[] = []
      if (!referenceFrameUrl) {
        warnings.push('Could not capture reference frame from the original video. The generated image may not match the original character.')
      }
      if (data.reuploadFailed) {
        warnings.push('Frame saved temporarily (expires in ~24h). Use it soon or regenerate later.')
      }
      if (data.mismatchSummary) warnings.push(data.mismatchSummary)
      setSwapMismatch(warnings.length > 0 ? warnings.join(' ') : '')
      setSwapState('reviewing')
      // Cache the frame URL for this prompt so it persists across re-refinements
      setFrameCache(prev => ({ ...prev, [refinedPrompt]: data.frameUrl }))
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      setSwapError((err as Error).message || 'Something went wrong')
      setSwapState('error')
    }
  }

  function handleSwapApprove(prompt?: string) {
    if (swapFrameUrl && onSwapFrameGenerate) {
      const finalPrompt = prompt || swapPromptForGenerate
      if (!finalPrompt) return
      setSwapState('approved')
      onSwapFrameGenerate(finalPrompt, swapFrameUrl)
    }
  }

  function handleSwapRetry(editedImagePrompt?: string) {
    if (swapPromptForGenerate) {
      handleSwapFrame(swapPromptForGenerate, editedImagePrompt)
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
                <RefinedPromptCard
                  refinedPrompt={msg.refinedPrompt}
                  availableSlots={availableSlots}
                  showSwapFrame={!!showSwapFrame}
                  isLatest={i === lastRefinedIdx}
                  isSwapLoading={isSwapLoading}
                  swapState={swapState}
                  swapFrameUrl={swapFrameUrl}
                  swapError={swapError}
                  swapMismatch={swapMismatch}
                  swapImagePrompt={swapImagePrompt}
                  cachedFrameUrl={frameCache[msg.refinedPrompt] || null}
                  onGenerateNow={onGenerateNow}

                  onSwapFrame={handleSwapFrame}
                  onSwapApprove={handleSwapApprove}
                  onSwapRetry={handleSwapRetry}
                  onSwapCancel={handleSwapCancel}
                />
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
