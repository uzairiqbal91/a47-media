'use client'

import { useState, useCallback, useRef, useEffect } from 'react'
import { Loader2, X } from 'lucide-react'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import type { ChatMessage } from './utils'
import { renderMarkdown } from '@/lib/render-markdown'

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

    /** Capture 3-4 frames from a video URL using an offscreen video+canvas */
    async function captureFrames(url: string): Promise<string[]> {
      return new Promise((resolve, reject) => {
        const vid = document.createElement('video')
        vid.crossOrigin = 'anonymous'
        vid.muted = true
        vid.preload = 'auto'
        let settled = false

        function cleanup() {
          vid.onseeked = null
          vid.onloadedmetadata = null
          vid.onerror = null
          vid.src = ''
          vid.load()
        }

        vid.onloadedmetadata = () => {
          const duration = vid.duration
          if (!isFinite(duration) || duration <= 0 || vid.videoWidth === 0) {
            settled = true
            clearTimeout(timer)
            cleanup()
            reject(new Error('Video has invalid duration or dimensions'))
            return
          }
          const pcts = duration < 6 ? [0.25, 0.5, 0.75] : [0.25, 0.4, 0.6, 0.8]
          const timestamps = pcts.map(p => Math.max(0.1, p * duration))
          const frames: string[] = []
          let idx = 0

          const canvas = document.createElement('canvas')
          const ctx = canvas.getContext('2d')!
          // Scale down to 720px wide
          const scale = Math.min(1, 720 / vid.videoWidth)
          canvas.width = vid.videoWidth * scale
          canvas.height = vid.videoHeight * scale

          vid.onseeked = () => {
            if (settled) return
            ctx.drawImage(vid, 0, 0, canvas.width, canvas.height)
            const dataUrl = canvas.toDataURL('image/jpeg', 0.8)
            frames.push(dataUrl.split(',')[1]) // strip data:image/jpeg;base64,
            idx++
            if (idx < timestamps.length) {
              vid.currentTime = timestamps[idx]
            } else {
              settled = true
              clearTimeout(timer)
              cleanup()
              resolve(frames)
            }
          }

          vid.currentTime = timestamps[0]
        }

        vid.onerror = () => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          cleanup()
          reject(new Error('Failed to load video for frame capture'))
        }
        const timer = setTimeout(() => {
          if (settled) return
          settled = true
          cleanup()
          reject(new Error('Frame capture timeout'))
        }, 15000)
        vid.src = url
      })
    }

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
  onSend,
  onInputChange,
  onUsePrompt,
  onGenerateNow,
  onKeyDown,
}: RefinementChatMessagesProps) {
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
                      onClick={() => onGenerateNow(msg.refinedPrompt!)}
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
    </>
  )
}
