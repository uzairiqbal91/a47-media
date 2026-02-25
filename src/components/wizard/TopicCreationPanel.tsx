'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Loader2, ArrowLeft, Sparkles } from 'lucide-react'
import type { WizardArticle } from '@/types/wizard'

// ── State machine ──

type TopicPanelState =
  | { phase: 'input' }
  | { phase: 'researching'; elapsed: number }
  | { phase: 'preview'; article: WizardArticle }
  | { phase: 'error'; message: string }

interface TopicCreationPanelProps {
  onArticleCreated: (article: WizardArticle) => void
  onClose: () => void
}

function getStatusMessage(elapsed: number): string {
  if (elapsed < 10) return 'Searching the web for your topic...'
  if (elapsed <= 25) return 'Analyzing sources and brand knowledge...'
  return 'Synthesizing your article (almost done)...'
}

export function TopicCreationPanel({ onArticleCreated, onClose }: TopicCreationPanelProps) {
  const [state, setState] = useState<TopicPanelState>({ phase: 'input' })
  const [topicInput, setTopicInput] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [])

  const handleCreate = useCallback(async () => {
    const topic = topicInput.trim()
    if (!topic || topic.length < 3) return
    if (state.phase === 'researching') return // Synchronous guard

    // Start researching state synchronously before any await
    setState({ phase: 'researching', elapsed: 0 })

    // Start elapsed timer
    const startTime = Date.now()
    timerRef.current = setInterval(() => {
      setState(prev => {
        if (prev.phase !== 'researching') return prev
        return { phase: 'researching', elapsed: Math.floor((Date.now() - startTime) / 1000) }
      })
    }, 1000)

    // Create new AbortController
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    try {
      const res = await fetch('/api/search/topic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic }),
        signal: controller.signal,
      })

      if (timerRef.current) clearInterval(timerRef.current)

      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: 'Request failed' }))
        setState({ phase: 'error', message: data.error || `Request failed (${res.status})` })
        return
      }

      const data = await res.json()
      if (!data.success || !data.article) {
        setState({ phase: 'error', message: 'No article data returned' })
        return
      }

      setState({ phase: 'preview', article: data.article as WizardArticle })
    } catch (err) {
      if (timerRef.current) clearInterval(timerRef.current)
      if (err instanceof DOMException && err.name === 'AbortError') {
        setState({ phase: 'input' })
        return
      }
      setState({ phase: 'error', message: err instanceof Error ? err.message : 'Topic creation failed' })
    }
  }, [topicInput, state.phase])

  const handleCancel = () => {
    abortRef.current?.abort()
    if (timerRef.current) clearInterval(timerRef.current)
    setState({ phase: 'input' })
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleCreate()
    }
    if (e.key === 'Escape') {
      if (state.phase === 'researching') {
        handleCancel()
      } else {
        onClose()
      }
    }
  }

  // ── Input phase ──
  if (state.phase === 'input' || state.phase === 'error') {
    return (
      <div>
        <div className="flex items-center gap-2 mb-4">
          <button
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <h4 className="text-base font-semibold text-foreground">Create from Topic</h4>
        </div>

        <p className="text-sm text-muted-foreground mb-4">
          Describe your topic or idea. The AI will research the web and your brand knowledge to build a content foundation.
        </p>

        {state.phase === 'error' && (
          <div className="bg-destructive/5 border border-destructive/20 text-destructive rounded-lg p-3 mb-4 text-sm">
            {state.message}
          </div>
        )}

        <textarea
          value={topicInput}
          onChange={(e) => setTopicInput(e.target.value.slice(0, 200))}
          onKeyDown={handleKeyDown}
          placeholder='e.g. "How flowers are beneficial for your health and wellness"'
          className="w-full h-24 px-4 py-3 rounded-lg border bg-background text-foreground placeholder:text-muted-foreground text-sm resize-none focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
          autoFocus
        />
        <div className="flex items-center justify-between mt-2 mb-4">
          <span className="text-xs text-muted-foreground">
            {topicInput.length}/200 characters
          </span>
        </div>

        <Button
          variant="default"
          onClick={handleCreate}
          disabled={topicInput.trim().length < 3}
          className="w-full"
        >
          <Sparkles className="w-4 h-4 mr-2" />
          {state.phase === 'error' ? 'Try Again' : 'Research & Create'}
        </Button>
      </div>
    )
  }

  // ── Researching phase ──
  if (state.phase === 'researching') {
    return (
      <div>
        <div className="flex items-center gap-2 mb-4">
          <h4 className="text-base font-semibold text-foreground">Researching Topic</h4>
        </div>

        <div className="bg-muted/50 rounded-xl border p-6 text-center">
          <Loader2 className="w-8 h-8 text-primary animate-spin mx-auto mb-4" />
          <p className="text-sm font-medium text-foreground mb-1">
            {getStatusMessage(state.elapsed)}
          </p>
          <p className="text-xs text-muted-foreground mb-4">
            {state.elapsed}s elapsed
          </p>
          <Button variant="ghost" size="sm" onClick={handleCancel}>
            Cancel
          </Button>
        </div>
      </div>
    )
  }

  // ── Preview phase ──
  const previewArticle = state.article
  const deepResearch = previewArticle.deep_research_article || ''
  const previewText = deepResearch.length > 600
    ? deepResearch.slice(0, 600) + '...'
    : deepResearch

  return (
    <div>
      <div className="flex items-center gap-2 mb-4">
        <button
          onClick={() => setState({ phase: 'input' })}
          className="text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <h4 className="text-base font-semibold text-foreground">Topic Article Ready</h4>
      </div>

      <div className="bg-muted/50 rounded-xl border p-4 mb-4">
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-primary/10 text-primary mb-2">
          AI-synthesized
        </span>
        <h5 className="text-base font-bold text-foreground mb-2 font-['Saira_Semi_Condensed',sans-serif]">
          {previewArticle.title}
        </h5>
        {previewArticle.summary && (
          <p className="text-sm text-muted-foreground mb-3">
            {previewArticle.summary}
          </p>
        )}
        <div className="text-xs text-muted-foreground whitespace-pre-line leading-relaxed max-h-48 overflow-y-auto scrollbar-thin">
          {previewText}
        </div>
      </div>

      <div className="flex gap-3">
        <Button
          variant="ghost"
          onClick={() => setState({ phase: 'input' })}
          className="flex-1"
        >
          Start Over
        </Button>
        <Button
          variant="default"
          onClick={() => onArticleCreated(previewArticle)}
          className="flex-1"
        >
          Use This Article
        </Button>
      </div>
    </div>
  )
}
