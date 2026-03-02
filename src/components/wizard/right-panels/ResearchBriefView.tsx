'use client'

import { useState, useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Loader2, CheckCircle2, ExternalLink, AlertCircle, ArrowLeft } from 'lucide-react'
import type { WizardArticle, Step1State } from '@/types/wizard'

interface ResearchSource {
  name: string
  url: string
  date?: string
}

interface ResearchBriefViewProps {
  state: Extract<Step1State, { view: 'research-processing' } | { view: 'research-brief' }>
  sources?: ResearchSource[]
  error?: string | null
  onCreateContent: (article: WizardArticle) => void
  onTryDifferent: () => void
  onCancel: () => void
  onRetry: () => void
}

function ElapsedTimer({ startTime }: { startTime: number }) {
  const [elapsed, setElapsed] = useState(0)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    timerRef.current = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startTime) / 1000))
    }, 1000)
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [startTime])

  return <span>{elapsed}s elapsed</span>
}

function getStatusMessage(elapsed: number): string {
  if (elapsed < 5) return 'Searching the web...'
  if (elapsed < 15) return 'Analyzing sources...'
  if (elapsed < 25) return 'Synthesizing research brief...'
  return 'Almost done...'
}

function SkeletonLine({ className }: { className?: string }) {
  return <div className={`h-4 bg-muted rounded animate-pulse ${className ?? ''}`} />
}

function ProcessingSkeleton({ query, startTime }: { query: string; startTime: number }) {
  const [elapsed, setElapsed] = useState(0)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    timerRef.current = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startTime) / 1000))
    }, 1000)
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [startTime])

  return (
    <div className="space-y-6 min-h-[480px]">
      {/* Status header */}
      <div className="bg-primary/5 border border-primary/20 rounded-lg p-4">
        <div className="flex items-center gap-3">
          <Loader2 className="w-5 h-5 text-primary animate-spin flex-shrink-0" />
          <div>
            <p className="text-sm font-semibold text-foreground font-['Montserrat',sans-serif]">
              {getStatusMessage(elapsed)}
            </p>
            <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
              &quot;{query}&quot; &middot; <ElapsedTimer startTime={startTime} />
            </p>
          </div>
        </div>
      </div>

      {/* Skeleton brief */}
      <div className="space-y-4">
        <h3 className="text-base font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
          Research Brief
        </h3>
        <div className="space-y-3">
          <SkeletonLine className="w-3/4" />
          <SkeletonLine className="w-full" />
          <SkeletonLine className="w-5/6" />
          <SkeletonLine className="w-2/3" />
        </div>

        <div className="space-y-2 mt-6">
          <span className="text-xs text-muted-foreground font-['Montserrat',sans-serif] font-semibold uppercase tracking-wide">
            Key Facts
          </span>
          <SkeletonLine className="w-4/5" />
          <SkeletonLine className="w-3/5" />
          <SkeletonLine className="w-4/5" />
        </div>

        <div className="space-y-2 mt-6">
          <span className="text-xs text-muted-foreground font-['Montserrat',sans-serif] font-semibold uppercase tracking-wide">
            Sources
          </span>
          <SkeletonLine className="w-2/3" />
          <SkeletonLine className="w-1/2" />
          <SkeletonLine className="w-3/5" />
        </div>
      </div>
    </div>
  )
}

export function ResearchBriefView({
  state,
  sources,
  error,
  onCreateContent,
  onTryDifferent,
  onCancel,
  onRetry,
}: ResearchBriefViewProps) {
  const startTimeRef = useRef(Date.now())

  // Error state
  if (error) {
    return (
      <div className="space-y-6 min-h-[480px]">
        <div className="bg-destructive/5 border border-destructive/20 rounded-lg p-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-destructive flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-destructive font-['Montserrat',sans-serif]">
                Research failed
              </p>
              <p className="text-xs text-destructive/80 mt-1 font-['Montserrat',sans-serif]">
                {error}
              </p>
            </div>
          </div>
        </div>
        <div className="flex gap-3">
          <Button variant="ghost" onClick={onTryDifferent} className="flex-1">
            <ArrowLeft className="w-4 h-4 mr-1" />
            Try Different Query
          </Button>
          <Button variant="default" onClick={onRetry} className="flex-1">
            Retry
          </Button>
        </div>
      </div>
    )
  }

  // Processing state
  if (state.view === 'research-processing') {
    return (
      <div>
        <ProcessingSkeleton query={state.query} startTime={startTimeRef.current} />
        <div className="mt-4">
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </div>
    )
  }

  // Complete state
  const brief = state.researchBrief

  // Extract key facts from deep_research_article (bullet points starting with -)
  const keyFacts: string[] = []
  if (brief.deep_research_article) {
    const lines = brief.deep_research_article.split('\n')
    for (const line of lines) {
      const trimmed = line.trim()
      if ((trimmed.startsWith('- ') || trimmed.startsWith('• ')) && trimmed.length > 10) {
        keyFacts.push(trimmed.replace(/^[-•]\s*/, ''))
        if (keyFacts.length >= 5) break
      }
    }
  }

  return (
    <div className="space-y-6 min-h-[480px]">
      {/* Success header */}
      <div className="bg-green-500/5 border border-green-500/20 rounded-lg p-4">
        <div className="flex items-center gap-3">
          <CheckCircle2 className="w-5 h-5 text-green-600 flex-shrink-0" />
          <p className="text-sm font-semibold text-foreground font-['Montserrat',sans-serif]">
            Research complete
          </p>
        </div>
      </div>

      {/* Brief content */}
      <div className="space-y-4">
        <div>
          {brief.source_type === 'user_topic' && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-primary/10 text-primary mb-2">
              AI-synthesized
            </span>
          )}
          <h3 className="text-xl font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
            {brief.title}
          </h3>
        </div>

        {brief.summary && (
          <p className="text-sm text-muted-foreground leading-relaxed font-['Montserrat',sans-serif]">
            {brief.summary}
          </p>
        )}
      </div>

      {/* Key facts */}
      {keyFacts.length > 0 && (
        <div className="rounded-lg border border-border bg-muted/30 p-4">
          <h4 className="text-xs font-bold font-['Saira_Semi_Condensed',sans-serif] text-foreground uppercase tracking-wide mb-3">
            Key Facts
          </h4>
          <div className="space-y-2">
            {keyFacts.map((fact, i) => (
              <div key={i} className="flex items-start gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-primary mt-[7px] flex-shrink-0" />
                <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">{fact}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Sources */}
      {sources && sources.length > 0 && (
        <div>
          <h4 className="text-xs font-bold font-['Saira_Semi_Condensed',sans-serif] text-foreground uppercase tracking-wide mb-3">
            Sourced from
          </h4>
          <div className="space-y-2">
            {sources.map((source, i) => (
              <a
                key={i}
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 px-3 py-2 rounded-lg border border-border bg-card hover:border-primary hover:shadow-sm transition-all group"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-green-600 flex-shrink-0" />
                <span className="text-xs font-bold text-foreground font-['Montserrat',sans-serif] flex-1 truncate">
                  {source.name}
                </span>
                {source.date && (
                  <span className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                    {source.date}
                  </span>
                )}
                <ExternalLink className="w-3 h-3 text-muted-foreground group-hover:text-primary" />
              </a>
            ))}
          </div>
        </div>
      )}

      {/* Actions */}
      <div className="sticky bottom-0 bg-background/95 backdrop-blur-sm border-t pt-4 space-y-2">
        <Button
          variant="default"
          size="lg"
          onClick={() => onCreateContent(brief)}
          className="w-full"
        >
          Create Content
          <svg className="w-5 h-5 ml-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </Button>
        <Button
          variant="ghost"
          onClick={onTryDifferent}
          className="w-full"
        >
          <ArrowLeft className="w-4 h-4 mr-1" />
          Try Different Query
        </Button>
      </div>
    </div>
  )
}
