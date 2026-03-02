'use client'

import { useState, useEffect, useCallback, useRef, type ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Newspaper, Search, Loader2 } from 'lucide-react'
import { ArticleListView } from './right-panels/ArticleListView'
import { BrowseArticleDetail } from './right-panels/BrowseArticleDetail'
import { ResearchInputPanel } from './right-panels/ResearchInputPanel'
import { ResearchBriefView } from './right-panels/ResearchBriefView'
import { RightPanelLayout } from './right-panels/RightPanelLayout'
import { detectInputType } from '@/lib/search/detect-input-type'
import type { WizardData, WizardArticle, Step1State, Step1ActiveTile } from '@/types/wizard'

// ── Constants ──

const PAGE_SIZE = 9

// ── Types ──

interface ArticleDetailJson {
  publication?: string
  background_context?: string | null
  what_this_involves?: string | null
  why_this_matters?: string | null
  infobox_summary?: string[]
  verified_sources?: Array<{ name: string; url: string }>
  pull_quote?: string | null
}

interface ResearchSource {
  name: string
  url: string
  date?: string
}

interface Step1Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  userId: string
  nextStep: () => void
  onCancel: () => void
  autoOpenSearch?: boolean
  onRightPanelUpdate: (content: ReactNode, key: string) => void
  isActive?: boolean
}

// ── Component ──

export function Step1SelectArticle({
  wizardData,
  updateWizardData,
  userId,
  nextStep,
  onCancel,
  autoOpenSearch,
  onRightPanelUpdate,
  isActive = true,
}: Step1Props) {
  const article = wizardData.article

  // ── Core state ──
  const [activeTile, setActiveTile] = useState<Step1ActiveTile | null>(null)
  const [viewState, setViewState] = useState<Step1State>({ view: 'empty' })
  const isProcessing = viewState.view === 'research-processing'

  // ── Browse data ──
  const [browseArticles, setBrowseArticles] = useState<WizardArticle[]>([])
  const [browseLoading, setBrowseLoading] = useState(false)
  const [browseHasMore, setBrowseHasMore] = useState(true)
  const [browseOffset, setBrowseOffset] = useState(0)

  // ── Research data ──
  const [researchSources, setResearchSources] = useState<ResearchSource[]>([])
  const [researchError, setResearchError] = useState<string | null>(null)

  // ── Refs ──
  const abortRef = useRef<AbortController | null>(null)
  const requestIdRef = useRef(0)
  const isSubmittingRef = useRef(false)
  const extractionCache = useRef<Map<string, ArticleDetailJson>>(new Map())
  const hasInitialized = useRef(false)
  const prevActiveRef = useRef(isActive)

  // ── Cleanup on unmount ──
  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  // ── Article fetch ──
  const fetchArticles = useCallback(async (offset: number) => {
    setBrowseLoading(true)
    try {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('news')
        .select('news_id, title, summary, category, date, created_at, trending_velocity, image_scrape_url, "Geo region", source_type, original_url')
        .or(`source_type.eq.editorial,publisher_id.eq.${userId}`)
        .order('date', { ascending: false })
        .range(offset, offset + PAGE_SIZE - 1)

      if (error) throw error

      const articles = (data || []) as unknown as WizardArticle[]
      setBrowseArticles(prev => {
        const combined = offset === 0 ? articles : [...prev, ...articles]
        const seen = new Set<string | number>()
        return combined.filter(a => {
          if (seen.has(a.news_id)) return false
          seen.add(a.news_id)
          return true
        })
      })
      setBrowseHasMore(articles.length === PAGE_SIZE)
      setBrowseOffset(offset + PAGE_SIZE)
    } catch (err) {
      console.error('Failed to fetch articles:', err)
    } finally {
      setBrowseLoading(false)
    }
  }, [userId])

  // Auto-fetch articles on first browse
  useEffect(() => {
    if (viewState.view === 'browse-list' && browseArticles.length === 0) {
      fetchArticles(0)
    }
  }, [viewState.view, browseArticles.length, fetchArticles])

  const handleLoadMore = useCallback(() => {
    fetchArticles(browseOffset)
  }, [browseOffset, fetchArticles])

  // ── Tile click handlers ──
  const handleBrowseClick = useCallback(() => {
    if (isProcessing) return
    setActiveTile('browse')
    setViewState({ view: 'browse-list' })
  }, [isProcessing])

  const handleResearchClick = useCallback(() => {
    if (isProcessing) return
    setActiveTile('research')
    setViewState({ view: 'research-input' })
    setResearchError(null)
  }, [isProcessing])

  // ── Article actions ──
  const handleArticleClick = useCallback((a: WizardArticle) => {
    setViewState({ view: 'browse-detail', detailArticle: a })
  }, [])

  const handleCreateContent = useCallback((selectedArticle: WizardArticle) => {
    updateWizardData({ article: selectedArticle })
    nextStep()
  }, [updateWizardData, nextStep])

  // ── Research pipeline ──
  const handleResearchSubmit = useCallback(async (input: string) => {
    if (isSubmittingRef.current) return
    isSubmittingRef.current = true

    // Abort any previous request
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const thisRequestId = ++requestIdRef.current

    const { type, normalizedUrl } = detectInputType(input)

    setViewState({ view: 'research-processing', query: input })
    setActiveTile('research')
    setResearchSources([])
    setResearchError(null)

    try {
      if (type === 'url') {
        // URL path: single call to /api/search/process
        const res = await fetch('/api/search/process', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: normalizedUrl,
            title: input,
            keyword: input,
            source_name: '',
          }),
          signal: controller.signal,
        })
        if (!res.ok) throw new Error(`Research failed (${res.status})`)
        if (requestIdRef.current !== thisRequestId) return

        const data = await res.json()

        // Fetch the inserted article from Supabase
        const supabase = createClient()
        const { data: articleData, error: fetchErr } = await supabase
          .from('news')
          .select('news_id, title, summary, category, date, created_at, trending_velocity, image_scrape_url, "Geo region", source_type, original_url, deep_research_article, publisher_id')
          .eq('news_id', data.news_id)
          .single()
        if (fetchErr) throw new Error('Failed to load research result')
        if (requestIdRef.current !== thisRequestId) return

        const researchArticle = articleData as unknown as WizardArticle

        // Extract sources from article data
        setResearchSources([{
          name: data.title || 'Source',
          url: normalizedUrl!,
          date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
        }])

        setViewState({ view: 'research-brief', researchBrief: researchArticle })
      } else {
        // Topic path: call /api/search/topic (does Grok research + Claude synthesis + INSERT)
        const res = await fetch('/api/search/topic', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ topic: input }),
          signal: controller.signal,
        })
        if (!res.ok) {
          const errData = await res.json().catch(() => ({ error: 'Research failed' }))
          throw new Error(errData.error || `Research failed (${res.status})`)
        }
        if (requestIdRef.current !== thisRequestId) return

        const data = await res.json()
        if (!data.success || !data.article) {
          throw new Error('No research data returned')
        }

        const topicArticle = data.article as WizardArticle

        // Extract sources from response
        if (data.article.sources && Array.isArray(data.article.sources)) {
          setResearchSources(
            data.article.sources.map((s: { title?: string; source_name?: string; url?: string }) => ({
              name: s.title || s.source_name || 'Source',
              url: s.url || '',
              date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
            }))
          )
        }

        setViewState({ view: 'research-brief', researchBrief: topicArticle })
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      if (requestIdRef.current !== thisRequestId) return
      setResearchError(err instanceof Error ? err.message : 'Research failed. Please try again.')
    } finally {
      isSubmittingRef.current = false
    }
  }, [])

  const handleCancelResearch = useCallback(() => {
    abortRef.current?.abort()
    isSubmittingRef.current = false
    setViewState({ view: 'research-input' })
    setResearchError(null)
  }, [])

  const handleRetryResearch = useCallback(() => {
    if (viewState.view === 'research-processing') {
      const query = viewState.query
      setResearchError(null)
      setViewState({ view: 'research-input' })
      // Re-submit after state update
      setTimeout(() => handleResearchSubmit(query), 0)
    }
  }, [viewState, handleResearchSubmit])

  // ── Right panel sync function ──
  const syncRightPanel = useCallback(() => {
    switch (viewState.view) {
      case 'empty':
        onRightPanelUpdate(
          <RightPanelLayout label="Welcome">
            <div className="flex flex-col items-center justify-center h-full text-center py-16">
              <h3 className="text-lg font-['Saira_Semi_Condensed',sans-serif] font-semibold text-foreground mb-2">
                Select a source to get started
              </h3>
              <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif] max-w-sm">
                Browse the A47 news feed or research any topic from the web.
              </p>
            </div>
          </RightPanelLayout>,
          'step1-empty'
        )
        break

      case 'browse-list':
        onRightPanelUpdate(
          <ArticleListView
            articles={browseArticles}
            isLoading={browseLoading}
            hasMore={browseHasMore}
            onLoadMore={handleLoadMore}
            onArticleClick={handleArticleClick}
            mode="browse"
          />,
          'step1-browse-list'
        )
        break

      case 'browse-detail':
        onRightPanelUpdate(
          <RightPanelLayout label="Article detail">
            <BrowseArticleDetail
              article={viewState.detailArticle}
              cachedExtraction={extractionCache.current.get(String(viewState.detailArticle.news_id)) ?? null}
              onExtractionLoaded={(data) => extractionCache.current.set(String(viewState.detailArticle.news_id), data)}
              onCreateContent={handleCreateContent}
              onBack={() => setViewState({ view: 'browse-list' })}
            />
          </RightPanelLayout>,
          `step1-detail-${viewState.detailArticle.news_id}`
        )
        break

      case 'research-input':
        onRightPanelUpdate(
          <RightPanelLayout label="Research input">
            <ResearchInputPanel onSubmit={handleResearchSubmit} />
          </RightPanelLayout>,
          'step1-research-input'
        )
        break

      case 'research-processing':
      case 'research-brief':
        onRightPanelUpdate(
          <RightPanelLayout label="Research brief">
            <ResearchBriefView
              state={viewState}
              sources={researchSources}
              error={researchError}
              onCreateContent={handleCreateContent}
              onTryDifferent={() => {
                setViewState({ view: 'research-input' })
                setResearchError(null)
              }}
              onCancel={handleCancelResearch}
              onRetry={handleRetryResearch}
            />
          </RightPanelLayout>,
          'step1-research-brief'
        )
        break
    }
  }, [
    viewState, browseArticles, browseLoading, browseHasMore,
    researchSources, researchError,
    handleLoadMore, handleArticleClick, handleCreateContent,
    handleResearchSubmit, handleCancelResearch, handleRetryResearch,
    onRightPanelUpdate,
  ])

  // ── Right panel push on viewState/data changes ──
  useEffect(() => {
    if (!isActive) return
    syncRightPanel()
  }, [isActive, syncRightPanel])

  // ── Re-sync right panel when step becomes active again (back-navigation) ──
  useEffect(() => {
    if (isActive && !prevActiveRef.current) {
      syncRightPanel()
    }
    prevActiveRef.current = isActive
  }, [isActive, syncRightPanel])

  // ── URL param initialization ──
  useEffect(() => {
    if (hasInitialized.current) return
    if (wizardData.article && viewState.view === 'empty') {
      hasInitialized.current = true
      setActiveTile('browse')
      setViewState({ view: 'browse-detail', detailArticle: wizardData.article })
    } else if (autoOpenSearch && viewState.view === 'empty') {
      hasInitialized.current = true
      setActiveTile('research')
      setViewState({ view: 'research-input' })
    }
  }, [wizardData.article, autoOpenSearch, viewState.view])

  // ── Continue handler ──
  const handleContinue = () => {
    if (article) nextStep()
  }

  // ── Render ──
  return (
    <div className="p-6">
      {/* Header */}
      <div className="mb-6">
        <h3 className="text-lg font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif] mb-1">
          Find Your Source
        </h3>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          Choose the foundation for your content
        </p>
      </div>

      {/* Two Tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">
        {/* Browse Feed */}
        <button
          onClick={handleBrowseClick}
          disabled={isProcessing}
          className={`rounded-xl border-2 p-5 text-left transition-all ${
            isProcessing
              ? 'opacity-50 cursor-not-allowed border-border bg-muted/30'
              : activeTile === 'browse'
              ? 'border-primary bg-primary/5'
              : 'border-dashed border-border hover:border-primary hover:bg-primary/5 cursor-pointer'
          }`}
        >
          <div className="flex items-start gap-3">
            <div className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 transition-colors ${
              activeTile === 'browse' ? 'bg-primary/20' : 'bg-primary/10'
            }`}>
              <Newspaper className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif] mb-0.5">
                Browse Feed
              </h4>
              <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                Browse A47&apos;s curated news feed
              </p>
            </div>
          </div>
        </button>

        {/* Research & Create */}
        <button
          onClick={handleResearchClick}
          disabled={isProcessing}
          className={`rounded-xl border-2 p-5 text-left transition-all ${
            isProcessing
              ? 'opacity-50 cursor-not-allowed border-border bg-muted/30'
              : activeTile === 'research'
              ? 'border-primary bg-primary/5'
              : 'border-dashed border-border hover:border-primary hover:bg-primary/5 cursor-pointer'
          }`}
        >
          <div className="flex items-start gap-3">
            <div className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 transition-colors ${
              activeTile === 'research' ? 'bg-primary/20' : 'bg-primary/10'
            }`}>
              <Search className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif] mb-0.5">
                Research &amp; Create
              </h4>
              <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                Type a topic or paste a URL
              </p>
            </div>
          </div>
        </button>
      </div>

      {/* Contextual fill below tiles */}
      {isProcessing && viewState.view === 'research-processing' && (
        <div className="mb-6 bg-muted/50 rounded-xl border p-4">
          <div className="flex items-center gap-3">
            <Loader2 className="w-4 h-4 text-primary animate-spin flex-shrink-0" />
            <div>
              <p className="text-sm font-semibold text-foreground font-['Montserrat',sans-serif]">
                Researching...
              </p>
              <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif] truncate max-w-[240px]">
                &quot;{viewState.query}&quot;
              </p>
            </div>
          </div>
        </div>
      )}

      {activeTile === 'browse' && !isProcessing && (
        <div className="mb-6 text-xs text-muted-foreground font-['Montserrat',sans-serif]">
          Browse A47&apos;s curated news feed — click any article to preview
        </div>
      )}

      {activeTile === 'research' && !isProcessing && viewState.view === 'research-input' && (
        <div className="mb-6 text-xs text-muted-foreground font-['Montserrat',sans-serif]">
          Enter a topic or paste a URL to research
        </div>
      )}

      {/* Navigation Buttons */}
      <div className="flex items-center justify-between pt-6 border-t">
        <Button variant="ghost" size="lg" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant="default"
          size="lg"
          onClick={handleContinue}
          disabled={!article}
        >
          Continue
          <svg className="w-5 h-5 ml-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </Button>
      </div>
    </div>
  )
}
