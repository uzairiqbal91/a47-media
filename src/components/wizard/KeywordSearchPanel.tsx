'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { SearchResultCard } from './SearchResultCard'
import { ProcessingOverlay, type ProcessingArticle, type ProcessingStage } from './ProcessingOverlay'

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
  onArticleSelected: (article: any) => void
  onClose: () => void
  userId: string
}

type PanelState = 'input' | 'searching' | 'results' | 'processing' | 'complete'

export function KeywordSearchPanel({
  onArticleSelected,
  onClose,
  userId,
}: KeywordSearchPanelProps) {
  const [panelState, setPanelState] = useState<PanelState>('input')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResult[]>([])
  const [selectedUrls, setSelectedUrls] = useState<Set<string>>(new Set())
  const [processingArticles, setProcessingArticles] = useState<ProcessingArticle[]>([])
  const [processedNewsIds, setProcessedNewsIds] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)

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
      setSelectedUrls(new Set())
      setPanelState('results')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed')
      setPanelState('input')
    }
  }

  // ── Toggle selection ──
  const toggleSelection = (url: string) => {
    setSelectedUrls(prev => {
      const next = new Set(prev)
      if (next.has(url)) {
        next.delete(url)
      } else {
        next.add(url)
      }
      return next
    })
  }

  // ── Process selected articles ──
  const handleProcess = async () => {
    const selected = results.filter(r => selectedUrls.has(r.url))
    if (selected.length === 0) return

    setPanelState('processing')

    // Initialize processing state
    const initialArticles: ProcessingArticle[] = selected.map(r => ({
      url: r.url,
      title: r.title,
      stage: 'queued' as ProcessingStage,
    }))
    setProcessingArticles(initialArticles)

    const newsIds: string[] = []

    // Process articles sequentially to avoid rate limits
    for (let i = 0; i < selected.length; i++) {
      const article = selected[i]

      // Update stage to scraping
      setProcessingArticles(prev => prev.map((a, idx) =>
        idx === i ? { ...a, stage: 'scraping' } : a
      ))

      try {
        // Simulate stage progression via single API call
        // The API does scrape → deep research → summarize → save internally
        // We update the UI stage on a timer to show progress
        const stageTimer1 = setTimeout(() => {
          setProcessingArticles(prev => prev.map((a, idx) =>
            idx === i ? { ...a, stage: 'deep_research' } : a
          ))
        }, 3000)

        const stageTimer2 = setTimeout(() => {
          setProcessingArticles(prev => prev.map((a, idx) =>
            idx === i ? { ...a, stage: 'summarizing' } : a
          ))
        }, 15000)

        const response = await fetch('/api/search/process', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: article.url,
            title: article.title,
            keyword: query.trim(),
            source_name: article.source_name,
          }),
        })

        clearTimeout(stageTimer1)
        clearTimeout(stageTimer2)

        const data = await response.json()

        if (!response.ok) {
          throw new Error(data.error || 'Processing failed')
        }

        newsIds.push(data.news_id)

        setProcessingArticles(prev => prev.map((a, idx) =>
          idx === i ? { ...a, stage: 'done', newsId: data.news_id } : a
        ))
      } catch (err) {
        setProcessingArticles(prev => prev.map((a, idx) =>
          idx === i ? {
            ...a,
            stage: 'failed',
            error: err instanceof Error ? err.message : 'Processing failed'
          } : a
        ))
      }
    }

    setProcessedNewsIds(newsIds)
    setPanelState('complete')
  }

  // ── Complete: select first processed article and return to wizard ──
  const handleComplete = async () => {
    if (processedNewsIds.length === 0) return

    // Fetch the full news row for the first processed article
    const supabase = createClient()
    const { data: article } = await supabase
      .from('news')
      .select('*')
      .eq('news_id', processedNewsIds[0])
      .single()

    if (article) {
      onArticleSelected(article)
    }
  }

  // ── Cancel processing ──
  const handleCancel = () => {
    setPanelState('input')
    setResults([])
    setSelectedUrls(new Set())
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
        className="flex items-center gap-1.5 text-sm text-neutral-500 hover:text-neutral-700 transition-colors mb-4"
      >
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
        </svg>
        Back
      </button>

      {/* ── Input state ── */}
      {(panelState === 'input' || panelState === 'searching') && (
        <div className="bg-white/60 backdrop-blur-sm rounded-xl border border-white/80 p-6">
          <h4 className="text-base font-bold text-neutral-900 mb-1">Search the Web</h4>
          <p className="text-sm text-neutral-500 mb-4">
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
              className="flex-1 px-4 py-2.5 rounded-xl border border-neutral-200 bg-white text-sm placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all disabled:opacity-50"
            />
            <button
              onClick={handleSearch}
              disabled={panelState === 'searching' || !query.trim()}
              className="px-5 py-2.5 bg-primary text-white text-sm font-semibold rounded-xl hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
            >
              {panelState === 'searching' ? (
                <>
                  <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                  </svg>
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
            <p className="mt-3 text-sm text-red-600">{error}</p>
          )}
        </div>
      )}

      {/* ── Results state ── */}
      {panelState === 'results' && (
        <div>
          <div className="flex items-center justify-between mb-4">
            <div>
              <h4 className="text-base font-bold text-neutral-900">
                Results for "{query}"
              </h4>
              <p className="text-sm text-neutral-500">
                {results.length} articles found · {selectedUrls.size} selected
              </p>
            </div>
            <button
              onClick={() => { setPanelState('input'); setResults([]); setSelectedUrls(new Set()) }}
              className="text-sm text-neutral-500 hover:text-neutral-700 transition-colors"
            >
              New search
            </button>
          </div>

          <div className="space-y-3 mb-5">
            {results.map(result => (
              <SearchResultCard
                key={result.url}
                result={result}
                isSelected={selectedUrls.has(result.url)}
                onToggle={() => toggleSelection(result.url)}
              />
            ))}
          </div>

          {/* Process button */}
          <button
            onClick={handleProcess}
            disabled={selectedUrls.size === 0}
            className="w-full flex items-center justify-center gap-2 px-6 py-3 bg-primary text-white font-semibold rounded-xl hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
            Process {selectedUrls.size} Article{selectedUrls.size !== 1 ? 's' : ''}
          </button>
        </div>
      )}

      {/* ── Processing / Complete state ── */}
      {(panelState === 'processing' || panelState === 'complete') && (
        <ProcessingOverlay
          articles={processingArticles}
          onCancel={handleCancel}
          onComplete={handleComplete}
          isAllDone={isAllDone}
        />
      )}
    </div>
  )
}
