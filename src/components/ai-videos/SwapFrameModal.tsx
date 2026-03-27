'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import { X, Check, RotateCcw, Loader2, AlertTriangle, ImageIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { captureFrames } from './capture-frame'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'

type SwapState = 'capturing' | 'analyzing' | 'generating' | 'reviewing' | 'error' | 'exhausted'

interface SwapFrameModalProps {
  video: AiVideoGeneration
  isOpen: boolean
  onClose: () => void
  onApprove: (frameUrl: string, originalPrompt: string) => void
}

const MAX_ATTEMPTS = 3

const STATE_LABELS: Record<SwapState, string> = {
  capturing: 'Capturing frames...',
  analyzing: 'Analyzing video...',
  generating: 'Generating corrected frame...',
  reviewing: '',
  error: '',
  exhausted: '',
}

export function SwapFrameModal({ video, isOpen, onClose, onApprove }: SwapFrameModalProps) {
  const [state, setState] = useState<SwapState>('capturing')
  const [attempt, setAttempt] = useState(1)
  const [frameUrl, setFrameUrl] = useState<string | null>(null)
  const [mismatchSummary, setMismatchSummary] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [capturedFramesB64, setCapturedFramesB64] = useState<string[]>([])

  const abortRef = useRef<AbortController | null>(null)
  const hasStartedRef = useRef(false)

  const runSwapFlow = useCallback(async (frames: string[], retryCount: number, prevMismatch: string) => {
    const controller = new AbortController()
    abortRef.current = controller

    try {
      // Step 1: Analyze + Generate via API
      setState('analyzing')

      const res = await fetch('/api/ai-videos/swap-frame', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoId: video.id,
          frames,
          retryCount,
          previousMismatch: prevMismatch,
        }),
        signal: controller.signal,
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: 'Unknown error' }))
        throw new Error(data.error || `Request failed (${res.status})`)
      }

      // The API does analysis + generation in one call, but we show "generating" state
      // after a brief delay to give visual feedback
      setState('generating')

      const data = await res.json()
      setFrameUrl(data.frameUrl)
      setMismatchSummary(data.mismatchSummary || '')
      setState('reviewing')
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      console.error('[SwapFrameModal] Error:', err)
      setErrorMessage((err as Error).message || 'Something went wrong')
      setState('error')
    }
  }, [video.id])

  // Start the flow when modal opens
  useEffect(() => {
    if (!isOpen || hasStartedRef.current) return
    hasStartedRef.current = true

    async function start() {
      setState('capturing')
      try {
        const frames = await captureFrames(video.video_url!)
        if (frames.length === 0) {
          throw new Error('Could not capture frames from this video')
        }
        setCapturedFramesB64(frames)
        await runSwapFlow(frames, 0, '')
      } catch (err) {
        if ((err as Error).name === 'AbortError') return
        setErrorMessage((err as Error).message || 'Failed to capture frames')
        setState('error')
      }
    }
    start()
  }, [isOpen, video.video_url, runSwapFlow])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  const handleReject = useCallback(() => {
    const nextAttempt = attempt + 1
    if (nextAttempt > MAX_ATTEMPTS) {
      setState('exhausted')
      return
    }
    setAttempt(nextAttempt)
    setFrameUrl(null)
    runSwapFlow(capturedFramesB64, nextAttempt - 1, mismatchSummary)
  }, [attempt, capturedFramesB64, mismatchSummary, runSwapFlow])

  const handleApprove = useCallback(() => {
    if (frameUrl) {
      onApprove(frameUrl, video.prompt)
    }
  }, [frameUrl, video.prompt, onApprove])

  const handleClose = useCallback(() => {
    abortRef.current?.abort()
    onClose()
  }, [onClose])

  const handleRetryError = useCallback(() => {
    setErrorMessage('')
    runSwapFlow(capturedFramesB64, attempt - 1, mismatchSummary)
  }, [capturedFramesB64, attempt, mismatchSummary, runSwapFlow])

  if (!isOpen) return null

  const isLoading = state === 'capturing' || state === 'analyzing' || state === 'generating'

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-center justify-center"
      onClick={handleClose}
    >
      <div
        className="bg-card border border-border rounded-xl shadow-2xl w-full max-w-md mx-4 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ImageIcon className="h-4 w-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
              Swap Frame
            </h3>
          </div>
          <button
            onClick={handleClose}
            className="p-1 rounded hover:bg-muted transition-colors text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5">
          {/* Loading states */}
          {isLoading && (
            <div className="flex flex-col items-center justify-center py-12 gap-4">
              <Loader2 className="h-8 w-8 text-primary animate-spin" />
              <div className="text-center">
                <p className="text-sm font-medium text-foreground font-['Montserrat',sans-serif]">
                  {STATE_LABELS[state]}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  {state === 'capturing' && 'Extracting frames from video...'}
                  {state === 'analyzing' && 'AI is comparing frames against your prompt...'}
                  {state === 'generating' && 'Creating a corrected first frame...'}
                </p>
              </div>
            </div>
          )}

          {/* Review state */}
          {state === 'reviewing' && frameUrl && (
            <div className="space-y-4">
              {/* Generated frame */}
              <div className="relative rounded-lg overflow-hidden border border-border bg-muted">
                <img
                  src={frameUrl}
                  alt="Corrected frame"
                  className="w-full aspect-[9/16] object-cover"
                />
              </div>

              {/* Mismatch summary */}
              {mismatchSummary && (
                <div className="flex gap-2 p-3 rounded-lg bg-muted/50 border border-border">
                  <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                  <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                    <span className="font-medium text-foreground">Identified: </span>
                    {mismatchSummary}
                  </p>
                </div>
              )}

              {/* Attempt counter */}
              <p className="text-[10px] text-muted-foreground text-center">
                Attempt {attempt} of {MAX_ATTEMPTS}
              </p>
            </div>
          )}

          {/* Error state */}
          {state === 'error' && (
            <div className="flex flex-col items-center justify-center py-12 gap-4">
              <div className="w-12 h-12 rounded-full bg-destructive/10 flex items-center justify-center">
                <AlertTriangle className="h-5 w-5 text-destructive" />
              </div>
              <div className="text-center">
                <p className="text-sm font-medium text-foreground font-['Montserrat',sans-serif]">
                  Something went wrong
                </p>
                <p className="text-xs text-muted-foreground mt-1 max-w-xs">
                  {errorMessage}
                </p>
              </div>
            </div>
          )}

          {/* Exhausted state */}
          {state === 'exhausted' && (
            <div className="flex flex-col items-center justify-center py-12 gap-4">
              <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center">
                <ImageIcon className="h-5 w-5 text-muted-foreground" />
              </div>
              <div className="text-center">
                <p className="text-sm font-medium text-foreground font-['Montserrat',sans-serif]">
                  Unable to generate a matching frame
                </p>
                <p className="text-xs text-muted-foreground mt-1 max-w-xs">
                  Try using <strong>Refine Prompt</strong> for more control over the correction.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className="px-5 py-4 border-t border-border flex items-center justify-end gap-2">
          {state === 'reviewing' && (
            <>
              <Button variant="outline" size="sm" onClick={handleReject}>
                <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                Try Again
              </Button>
              <Button size="sm" onClick={handleApprove}>
                <Check className="h-3.5 w-3.5 mr-1.5" />
                Approve & Generate Video
              </Button>
            </>
          )}

          {state === 'error' && (
            <>
              <Button variant="outline" size="sm" onClick={handleClose}>
                Cancel
              </Button>
              <Button size="sm" onClick={handleRetryError}>
                <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                Try Again
              </Button>
            </>
          )}

          {state === 'exhausted' && (
            <Button variant="outline" size="sm" onClick={handleClose}>
              Close
            </Button>
          )}

          {isLoading && (
            <Button variant="outline" size="sm" onClick={handleClose}>
              Cancel
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
