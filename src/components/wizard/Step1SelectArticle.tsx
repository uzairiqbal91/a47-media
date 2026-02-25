'use client'

import { useReducer, useState, useEffect, useCallback, type ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { ArticleImage } from '@/components/articles/ArticleImage'
import { ArticleDetailClient } from '@/components/articles/ArticleDetailClient'
import { KeywordSearchPanel } from './KeywordSearchPanel'
import { TopicCreationPanel } from './TopicCreationPanel'
import { ArticleListView } from './right-panels/ArticleListView'
import { RightPanelLayout } from './right-panels/RightPanelLayout'
import { Check, Lightbulb } from 'lucide-react'
import type { WizardData, WizardArticle } from '@/types/wizard'

// ── State machine ──

type Step1View =
  | { view: 'tiles' }
  | { view: 'browsing' }
  | { view: 'searching' }
  | { view: 'topic' }
  | { view: 'detail'; article: WizardArticle; returnTo: 'browsing' | 'searching' | 'topic' }
  | { view: 'searchPreview'; article: WizardArticle }
  | { view: 'topicPreview'; article: WizardArticle }
  | { view: 'selected' }

type Step1Action =
  | { type: 'browse' }
  | { type: 'search' }
  | { type: 'openTopic' }
  | { type: 'viewDetail'; article: WizardArticle; returnTo: 'browsing' | 'searching' | 'topic' }
  | { type: 'searchPreview'; article: WizardArticle }
  | { type: 'topicComplete'; article: WizardArticle }
  | { type: 'select' }
  | { type: 'back' }
  | { type: 'reset' }

function step1Reducer(state: Step1View, action: Step1Action): Step1View {
  switch (action.type) {
    case 'browse':
      return { view: 'browsing' }
    case 'search':
      return { view: 'searching' }
    case 'openTopic':
      return { view: 'topic' }
    case 'viewDetail':
      return { view: 'detail', article: action.article, returnTo: action.returnTo }
    case 'searchPreview':
      return { view: 'searchPreview', article: action.article }
    case 'topicComplete':
      return { view: 'topicPreview', article: action.article }
    case 'select':
      return { view: 'selected' }
    case 'back':
      if (state.view === 'detail') return { view: state.returnTo }
      if (state.view === 'searchPreview') return { view: 'searching' }
      if (state.view === 'topicPreview') return { view: 'topic' }
      if (state.view === 'browsing' || state.view === 'searching' || state.view === 'topic') return { view: 'tiles' }
      if (state.view === 'selected') return { view: 'tiles' }
      return state
    case 'reset':
      return { view: 'tiles' }
    default:
      return state
  }
}

// ── Component ──

const PAGE_SIZE = 9

interface Step1Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  userId: string
  nextStep: () => void
  onCancel: () => void
  autoOpenSearch?: boolean
  onRightPanelUpdate: (content: ReactNode, key: string) => void
}

export function Step1SelectArticle({
  wizardData,
  updateWizardData,
  userId,
  nextStep,
  onCancel,
  autoOpenSearch,
  onRightPanelUpdate,
}: Step1Props) {
  const article = wizardData.article

  const [state, dispatch] = useReducer(
    step1Reducer,
    autoOpenSearch ? { view: 'searching' as const } : article ? { view: 'selected' as const } : { view: 'tiles' as const }
  )

  // ── Browse data ──
  const [browseArticles, setBrowseArticles] = useState<WizardArticle[]>([])
  const [browseLoading, setBrowseLoading] = useState(false)
  const [browseHasMore, setBrowseHasMore] = useState(true)
  const [browseOffset, setBrowseOffset] = useState(0)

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

  // Auto-fetch on browse entry
  useEffect(() => {
    if (state.view === 'browsing' && browseArticles.length === 0) {
      fetchArticles(0)
    }
  }, [state.view, browseArticles.length, fetchArticles])

  const handleLoadMore = useCallback(() => {
    fetchArticles(browseOffset)
  }, [browseOffset, fetchArticles])

  // ── Right panel updates ──
  useEffect(() => {
    if (state.view === 'browsing') {
      onRightPanelUpdate(
        <ArticleListView
          articles={browseArticles}
          isLoading={browseLoading}
          hasMore={browseHasMore}
          onLoadMore={handleLoadMore}
          onArticleClick={(a) => dispatch({ type: 'viewDetail', article: a, returnTo: 'browsing' })}
          mode="browse"
        />,
        `step1-browse-${browseArticles.length}`
      )
    }
  }, [state.view, browseArticles, browseLoading, browseHasMore, handleLoadMore, onRightPanelUpdate])

  useEffect(() => {
    if (state.view === 'detail') {
      const detailArticle = state.article
      onRightPanelUpdate(
        <RightPanelLayout label="Article detail">
          {/* Article header */}
          <div>
            <h3 className="text-lg font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif] mb-2">
              {detailArticle.title}
            </h3>
            {detailArticle.image_scrape_url && (
              <ArticleImage
                src={detailArticle.image_scrape_url}
                alt={detailArticle.title}
                className="relative w-full h-40 rounded-lg overflow-hidden mb-3"
              />
            )}
            {detailArticle.summary && (
              <p className="text-sm text-muted-foreground leading-relaxed mb-4">
                {detailArticle.summary}
              </p>
            )}
          </div>

          {/* Extracted content */}
          <ArticleDetailClient
            articleId={detailArticle.news_id}
            cachedData={null}
          />

          {/* Actions */}
          <div className="sticky bottom-0 bg-background/95 backdrop-blur-sm border-t py-4 flex gap-3">
            <Button
              variant="ghost"
              onClick={() => dispatch({ type: 'back' })}
            >
              Back to List
            </Button>
            <Button
              variant="default"
              onClick={() => {
                updateWizardData({ article: detailArticle })
                dispatch({ type: 'select' })
              }}
            >
              Create Content
            </Button>
          </div>
        </RightPanelLayout>,
        `step1-detail-${detailArticle.news_id}`
      )
    }
  }, [state, onRightPanelUpdate, updateWizardData])

  // Right panel for search preview (processed article detail)
  useEffect(() => {
    if (state.view === 'searchPreview') {
      const previewArticle = state.article
      onRightPanelUpdate(
        <RightPanelLayout label="Article preview">
          {/* Article header */}
          <div>
            <h3 className="text-lg font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif] mb-2">
              {previewArticle.title}
            </h3>
            {previewArticle.image_scrape_url && (
              <ArticleImage
                src={previewArticle.image_scrape_url}
                alt={previewArticle.title}
                className="relative w-full h-40 rounded-lg overflow-hidden mb-3"
              />
            )}
            {previewArticle.summary && (
              <p className="text-sm text-muted-foreground leading-relaxed mb-4">
                {previewArticle.summary}
              </p>
            )}
          </div>

          {/* Extracted content */}
          <ArticleDetailClient
            articleId={previewArticle.news_id}
            cachedData={null}
          />

          {/* Actions */}
          <div className="sticky bottom-0 bg-background/95 backdrop-blur-sm border-t py-4 flex gap-3">
            <Button
              variant="default"
              onClick={() => {
                updateWizardData({ article: previewArticle })
                dispatch({ type: 'select' })
              }}
            >
              Use This Article
            </Button>
          </div>
        </RightPanelLayout>,
        `step1-search-preview-${previewArticle.news_id}`
      )
    }
  }, [state, onRightPanelUpdate, updateWizardData])

  // Right panel for topic preview (synthesized article detail)
  useEffect(() => {
    if (state.view === 'topicPreview') {
      const topicArticle = state.article
      onRightPanelUpdate(
        <RightPanelLayout label="Synthesized article">
          {/* Article header */}
          <div>
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-primary/10 text-primary mb-2">
              AI-synthesized from topic
            </span>
            <h3 className="text-lg font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif] mb-2">
              {topicArticle.title}
            </h3>
            {topicArticle.summary && (
              <p className="text-sm text-muted-foreground leading-relaxed mb-4">
                {topicArticle.summary}
              </p>
            )}
          </div>

          {/* Full synthesized content */}
          {topicArticle.deep_research_article && (
            <div className="prose prose-sm max-w-none text-foreground">
              <div className="whitespace-pre-line text-sm leading-relaxed">
                {topicArticle.deep_research_article}
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="sticky bottom-0 bg-background/95 backdrop-blur-sm border-t py-4 flex gap-3">
            <Button
              variant="default"
              onClick={() => {
                updateWizardData({ article: topicArticle })
                dispatch({ type: 'select' })
              }}
            >
              Use This Article
            </Button>
          </div>
        </RightPanelLayout>,
        `step1-topic-preview-${topicArticle.news_id}`
      )
    }
  }, [state, onRightPanelUpdate, updateWizardData])

  useEffect(() => {
    if (state.view === 'selected' && article) {
      onRightPanelUpdate(
        <RightPanelLayout label="Article selected">
          <div className="flex items-center gap-3 p-4 bg-primary/5 border border-primary/20 rounded-xl">
            <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
              <Check className="w-4 h-4 text-primary" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-primary mb-0.5">Article Selected</p>
              <p className="text-sm font-bold text-foreground line-clamp-2 font-['Saira_Semi_Condensed',sans-serif]">
                {article.title}
              </p>
            </div>
          </div>
        </RightPanelLayout>,
        `step1-selected-${article.news_id}`
      )
    }
  }, [state.view, article, onRightPanelUpdate])

  // ── Helpers ──
  const getViralityLevel = (v: string | null): 'high' | 'medium' | 'low' => {
    if (!v) return 'low'
    const lower = v.toLowerCase()
    if (lower.includes('high') || lower.includes('explosive')) return 'high'
    if (lower.includes('medium') || lower.includes('moderate')) return 'medium'
    return 'low'
  }

  const handleContinue = () => {
    if (article) nextStep()
  }

  const handleChangeArticle = () => {
    updateWizardData({ article: null })
    dispatch({ type: 'reset' })
  }

  // ── Render ──
  return (
    <div className="p-8">
      <div className="mb-6">
        <h3 className="text-lg font-bold text-foreground mb-2">
          Select a News Article
        </h3>
        <p className="text-muted-foreground">
          Choose the article you want to transform into your brand voice
        </p>
      </div>

      {/* Selected article summary */}
      {(state.view === 'selected' && article) ? (
        <div className="mb-8">
          <div className="bg-muted/50 rounded-xl border-2 border-primary p-6">
            <div className="flex items-center gap-3 mb-4 flex-wrap">
              {article.source_type === 'user_topic' && (
                <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-primary/10 text-primary">
                  AI-synthesized
                </span>
              )}
              <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-primary/10 text-primary">
                {article.category || 'Uncategorized'}
              </span>
              {article['Geo region'] && (
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold bg-muted text-foreground">
                  {article['Geo region']}
                </span>
              )}
              {article.trending_velocity && (() => {
                const level = getViralityLevel(article.trending_velocity)
                return (
                  <span className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold ${
                    level === 'high'
                      ? 'bg-rose-50 text-rose-600'
                      : level === 'medium'
                      ? 'bg-amber-50 text-amber-600'
                      : 'bg-muted/50 text-muted-foreground'
                  }`}>
                    {level.charAt(0).toUpperCase() + level.slice(1)} Virality
                  </span>
                )
              })()}
              <span className="text-xs text-muted-foreground ml-auto">
                {new Date(article.date || article.created_at || '').toLocaleDateString('en-US', {
                  year: 'numeric', month: 'long', day: 'numeric'
                })}
              </span>
            </div>

            <h4 className="text-xl font-bold text-foreground mb-4">
              {article.title}
            </h4>

            {article.image_scrape_url && (
              <ArticleImage
                src={article.image_scrape_url}
                alt={article.title}
                className="relative w-full h-48 rounded-lg overflow-hidden mb-4"
              />
            )}

            <p className="text-foreground leading-relaxed mb-4">
              {article.summary || article.blurb}
            </p>

            <Button variant="ghost" size="default" onClick={handleChangeArticle}>
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
              </svg>
              Change Article
            </Button>
          </div>
        </div>
      ) : (state.view === 'searching' || state.view === 'searchPreview') ? (
        /* Keyword search panel — stays visible during preview */
        <div className="mb-8">
          <KeywordSearchPanel
            onArticleSelected={(selectedArticle) => {
              updateWizardData({ article: selectedArticle })
              dispatch({ type: 'select' })
            }}
            onArticleProcessed={(processedArticle) => {
              dispatch({ type: 'searchPreview', article: processedArticle })
            }}
            onClose={() => dispatch({ type: 'back' })}
            userId={userId}
            onRightPanelUpdate={state.view === 'searchPreview' ? undefined : onRightPanelUpdate}
          />
        </div>
      ) : (state.view === 'topic' || state.view === 'topicPreview') ? (
        /* Topic creation panel */
        <div className="mb-8">
          <TopicCreationPanel
            onArticleCreated={(createdArticle) => {
              updateWizardData({ article: createdArticle })
              dispatch({ type: 'select' })
            }}
            onClose={() => dispatch({ type: 'back' })}
          />
        </div>
      ) : (
        /* Tiles: Browse, Search, or Create from Topic */
        <div className="mb-8">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {/* Browse A47 Articles */}
            <button
              onClick={() => dispatch({ type: 'browse' })}
              className="bg-muted/50 rounded-xl border-2 border-dashed border p-6 hover:border-primary hover:bg-primary/5 transition-all cursor-pointer group h-full text-left"
            >
              <div className="text-center">
                <div className="w-14 h-14 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-3 group-hover:bg-primary/20 transition-colors">
                  <svg className="w-7 h-7 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 20H5a2 2 0 01-2-2V6a2 2 0 012-2h10a2 2 0 012 2v1m2 13a2 2 0 01-2-2V7m2 13a2 2 0 002-2V9a2 2 0 00-2-2h-2m-4-3H9M7 16h6M7 8h6v4H7V8z" />
                  </svg>
                </div>
                <h4 className="text-base font-bold text-foreground mb-1.5 group-hover:text-primary transition-colors">
                  Browse A47 Articles
                </h4>
                <p className="text-sm text-muted-foreground mb-3">
                  Choose from A47&apos;s curated news feed
                </p>
                <div className="inline-flex items-center gap-2 text-primary font-semibold text-sm group-hover:gap-3 transition-all">
                  Browse
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </div>
              </div>
            </button>

            {/* Search the Web */}
            <button
              onClick={() => dispatch({ type: 'search' })}
              className="bg-muted/50 rounded-xl border-2 border-dashed border p-6 hover:border-primary hover:bg-primary/5 transition-all cursor-pointer group h-full text-left"
            >
              <div className="text-center">
                <div className="w-14 h-14 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-3 group-hover:bg-primary/20 transition-colors">
                  <svg className="w-7 h-7 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                  </svg>
                </div>
                <h4 className="text-base font-bold text-foreground mb-1.5 group-hover:text-primary transition-colors">
                  Search the Web
                </h4>
                <p className="text-sm text-muted-foreground mb-3">
                  Find trending articles on any topic
                </p>
                <div className="inline-flex items-center gap-2 text-primary font-semibold text-sm group-hover:gap-3 transition-all">
                  Search
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </div>
              </div>
            </button>

            {/* Create from Topic */}
            <button
              onClick={() => dispatch({ type: 'openTopic' })}
              className="bg-muted/50 rounded-xl border-2 border-dashed border p-6 hover:border-primary hover:bg-primary/5 transition-all cursor-pointer group h-full text-left"
            >
              <div className="text-center">
                <div className="w-14 h-14 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-3 group-hover:bg-primary/20 transition-colors">
                  <Lightbulb className="w-7 h-7 text-primary" />
                </div>
                <h4 className="text-base font-bold text-foreground mb-1.5 group-hover:text-primary transition-colors">
                  Create from Topic
                </h4>
                <p className="text-sm text-muted-foreground mb-3">
                  Start from an idea — AI researches and builds a foundation
                </p>
                <div className="inline-flex items-center gap-2 text-primary font-semibold text-sm group-hover:gap-3 transition-all">
                  Create
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </div>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* Left panel status for browse mode */}
      {state.view === 'browsing' && (
        <div className="mb-8">
          <div className="bg-muted/50 rounded-xl border p-4">
            <p className="text-sm text-muted-foreground">
              <span className="font-semibold text-foreground">Browsing articles</span> — Select an article from the list on the right panel
            </p>
            <button
              onClick={() => dispatch({ type: 'back' })}
              className="mt-2 text-xs text-muted-foreground hover:text-foreground transition-colors underline"
            >
              Back to options
            </button>
          </div>
        </div>
      )}

      {/* Left panel status for topic preview */}
      {state.view === 'topicPreview' && (
        <div className="mb-8">
          <div className="bg-muted/50 rounded-xl border p-4">
            <p className="text-sm text-muted-foreground">
              <span className="font-semibold text-foreground">Topic article ready</span> — Review the synthesized article on the right and click &quot;Use This Article&quot; to proceed
            </p>
            <button
              onClick={() => dispatch({ type: 'back' })}
              className="mt-2 text-xs text-muted-foreground hover:text-foreground transition-colors underline"
            >
              Back to topic input
            </button>
          </div>
        </div>
      )}

      {/* Left panel status for detail view */}
      {state.view === 'detail' && (
        <div className="mb-8">
          <div className="bg-muted/50 rounded-xl border p-4">
            <p className="text-sm text-muted-foreground">
              <span className="font-semibold text-foreground">Viewing article</span> — Read the full article on the right and click "Create Content" to proceed
            </p>
            <button
              onClick={() => dispatch({ type: 'back' })}
              className="mt-2 text-xs text-muted-foreground hover:text-foreground transition-colors underline"
            >
              Back to list
            </button>
          </div>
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
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </Button>
      </div>
    </div>
  )
}
