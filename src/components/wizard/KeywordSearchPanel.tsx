'use client'

import { useState, useEffect, useRef, type ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Spinner } from '@/components/ui/spinner'
import { SearchResultCard } from './SearchResultCard'
import { ProcessingOverlay, type ProcessingArticle, type ProcessingStage } from './ProcessingOverlay'
import { ArticleListView } from './right-panels/ArticleListView'
import { RightPanelLayout } from './right-panels/RightPanelLayout'
import type { WizardArticle } from '@/types/wizard'

interface SearchResult {
  title: string
  summary: string
  executive_summary: string
  url: string
  source_name: string
  published_date: string
  relevance_score: number
}

interface KeywordSearchPanelProps {
  onArticleSelected: (article: WizardArticle) => void
  onArticleProcessed?: (article: WizardArticle) => void
  onClose: () => void
  userId: string
  onRightPanelUpdate?: (content: ReactNode, key: string) => void
}

type PanelState = 'input' | 'searching' | 'results' | 'processing' | 'complete'

export function KeywordSearchPanel({
  onArticleSelected,
  onArticleProcessed,
  onClose,
  userId,
  onRightPanelUpdate,
}: KeywordSearchPanelProps) {
  const [panelState, setPanelState] = useState<PanelState>('input')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResult[]>([])
  const [selectedUrl, setSelectedUrl] = useState<string | null>(null)
  const [processingArticles, setProcessingArticles] = useState<ProcessingArticle[]>([])
  const [processedNewsIds, setProcessedNewsIds] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)

  // Refs for timer cleanup on unmount
  const stageTimerRefs = useRef<NodeJS.Timeout[]>([])
  useEffect(() => {
    return () => {
      stageTimerRefs.current.forEach(clearTimeout)
    }
  }, [])

  // ── Push search results to right panel ──
  useEffect(() => {
    if (!onRightPanelUpdate) return

    if (panelState === 'results' && results.length > 0) {
      // Convert search results to WizardArticle-like objects for ArticleListView
      const searchArticles: WizardArticle[] = results.map((r, i) => ({
        news_id: `search-${i}`,
        title: r.title,
        summary: r.summary,
        category: r.source_name,
        date: r.published_date,
        original_url: r.url,
      }))

      onRightPanelUpdate(
        <ArticleListView
          articles={searchArticles}
          isLoading={false}
          hasMore={false}
          onLoadMore={() => {}}
          onArticleClick={() => {}}
          mode="search"
          selectedUrl={selectedUrl}
          onSelectUrl={setSelectedUrl}
          onProcessSelected={handleProcess}
          searchQuery={query}
        />,
        `step1-search-results-${selectedUrl || 'none'}`
      )
    } else if (panelState === 'searching') {
      onRightPanelUpdate(
        <RightPanelLayout label="Searching">
          <div className="space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-start gap-3 p-3 rounded-xl bg-background/60 border border-border animate-pulse">
                <div className="w-12 h-12 rounded-lg bg-muted flex-shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 bg-muted rounded w-3/4" />
                  <div className="h-3 bg-muted rounded w-1/2" />
                </div>
              </div>
            ))}
          </div>
        </RightPanelLayout>,
        'step1-search-loading'
      )
    } else if (panelState === 'processing' || panelState === 'complete') {
      onRightPanelUpdate(
        <RightPanelLayout label="Processing article">
          <ProcessingOverlay
            articles={processingArticles}
            onCancel={handleCancel}
            onComplete={handleComplete}
            isAllDone={isAllDone}
          />
        </RightPanelLayout>,
        `step1-processing-${processingArticles.map(a => a.stage).join('-')}`
      )
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelState, results, selectedUrl, processingArticles, onRightPanelUpdate])

  // ── Search ──
  const handleSearch = async () => {
    if (!query.trim()) return

    setError(null)
    setPanelState('searching')

    try {
      const response = await fetch('/api/search/keyword', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: query.trim() }),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Search failed')
      }

      if (data.results.length === 0) {
        setError('No articles found. Try a different keyword.')
        setPanelState('input')
        return
      }

      setResults(data.results)
      setSelectedUrl(null)
      setPanelState('results')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed')
      setPanelState('input')
    }
  }

  // ── Process selected article (single-select) ──
  const handleProcess = async () => {
    const selected = results.find(r => r.url === selectedUrl)
    if (!selected) return

    setPanelState('processing')

    const initialArticles: ProcessingArticle[] = [{
      url: selected.url,
      title: selected.title,
      stage: 'scraping' as ProcessingStage,
    }]
    setProcessingArticles(initialArticles)

    const newsIds: string[] = []

    try {
      const stageTimer1 = setTimeout(() => {
        setProcessingArticles(prev => prev.map(a => ({ ...a, stage: 'deep_research' })))
      }, 3000)

      const stageTimer2 = setTimeout(() => {
        setProcessingArticles(prev => prev.map(a => ({ ...a, stage: 'summarizing' })))
      }, 15000)

      stageTimerRefs.current = [stageTimer1, stageTimer2]

      const response = await fetch('/api/search/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: selected.url,
          title: selected.title,
          keyword: query.trim(),
          source_name: selected.source_name,
        }),
      })

      clearTimeout(stageTimer1)
      clearTimeout(stageTimer2)
      stageTimerRefs.current = []

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Processing failed')
      }

      newsIds.push(data.news_id)
      setProcessingArticles([{
        url: selected.url,
        title: selected.title,
        stage: 'done',
        newsId: data.news_id,
      }])
    } catch (err) {
      setProcessingArticles([{
        url: selected.url,
        title: selected.title,
        stage: 'failed',
        error: err instanceof Error ? err.message : 'Processing failed',
      }])
    }

    setProcessedNewsIds(newsIds)
    setPanelState('complete')
  }

  // ── Complete: fetch processed article and return ──
  const handleComplete = async () => {
    if (processedNewsIds.length === 0) return

    const supabase = createClient()
    const { data: article } = await supabase
      .from('news')
      .select('*')
      .eq('news_id', processedNewsIds[0])
      .single()

    if (article) {
      if (onArticleProcessed) {
        // Preview mode: show article detail before confirming
        onArticleProcessed(article)
        // Reset search panel to results so user can pick a different article
        setPanelState('results')
        setProcessingArticles([])
        setProcessedNewsIds([])
      } else {
        // Direct mode: select immediately (legacy behavior)
        onArticleSelected(article)
      }
    }
  }

  // ── Cancel ──
  const handleCancel = () => {
    setPanelState('input')
    setResults([])
    setSelectedUrl(null)
    setProcessingArticles([])
    setProcessedNewsIds([])
    setError(null)
  }

  const isAllDone = panelState === 'complete' ||
    (processingArticles.length > 0 && processingArticles.every(a => a.stage === 'done' || a.stage === 'failed'))

  return (
    <div className="mt-6">
      {/* Back button */}
      <button
        onClick={onClose}
        className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-4"
      >
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
        </svg>
        Back
      </button>

      {/* Search input — always visible when not processing */}
      {(panelState === 'input' || panelState === 'searching' || panelState === 'results') && (
        <div className="bg-muted/50 rounded-xl border p-6">
          <h4 className="text-base font-bold text-foreground mb-1">Search the Web</h4>
          <p className="text-sm text-muted-foreground mb-4">
            Find trending articles from the last 48 hours on any topic
          </p>

          <div className="flex gap-3">
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleSearch()}
              placeholder="e.g. restaurant trends Dubai"
              disabled={panelState === 'searching'}
              className="flex-1 px-4 py-2.5 rounded-xl border border bg-white text-sm placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all disabled:opacity-50"
            />
            <button
              onClick={handleSearch}
              disabled={panelState === 'searching' || !query.trim()}
              className="px-5 py-2.5 bg-primary text-white text-sm font-semibold rounded-xl hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
            >
              {panelState === 'searching' ? (
                <>
                  <Spinner className="w-4 h-4" />
                  Searching...
                </>
              ) : (
                <>
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                  </svg>
                  Search
                </>
              )}
            </button>
          </div>

          {error && (
            <p className="mt-3 text-sm text-destructive">{error}</p>
          )}

          {/* Results status on left panel */}
          {panelState === 'results' && (
            <div className="mt-4 pt-4 border-t">
              <p className="text-sm text-muted-foreground">
                <span className="font-semibold text-foreground">{results.length} results found</span> — Select an article from the right panel to process
              </p>
              {selectedUrl && (
                <p className="text-xs text-primary mt-1">
                  1 article selected
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Processing status on left panel */}
      {(panelState === 'processing' || panelState === 'complete') && (
        <div className="bg-muted/50 rounded-xl border p-6">
          <h4 className="text-base font-bold text-foreground mb-1">Processing Article</h4>
          <p className="text-sm text-muted-foreground">
            {isAllDone ? 'Article processed — view details on the right panel' : 'Analyzing and summarizing the article...'}
          </p>
        </div>
      )}
    </div>
  )
}
