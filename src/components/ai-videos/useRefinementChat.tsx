'use client'

import { useState, useCallback, useRef, useEffect } from 'react'
import { Loader2, Pencil, Play, Send, ChevronDown, ChevronUp } from 'lucide-react'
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
  onKeyDown?: (e: React.KeyboardEvent) => void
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
  onKeyDown,
}: RefinementChatMessagesProps) {
  const [expandedPrompts, setExpandedPrompts] = useState<Set<number>>(new Set())

  function toggleExpand(idx: number) {
    setExpandedPrompts(prev => {
      const next = new Set(prev)
      next.has(idx) ? next.delete(idx) : next.add(idx)
      return next
    })
  }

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
                        <p className="text-xs text-amber-500 mt-1">Max concurrent videos reached — wait for a video to finish before generating.</p>
                      )}
                    </>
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
