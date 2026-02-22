'use client'

import { useState, useEffect, type ReactNode } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { ArticleImage } from '@/components/articles/ArticleImage'
import { KeywordSearchPanel } from './KeywordSearchPanel'
import { RecipeCard } from './right-panels/RecipeCard'
import type { WizardData } from './ContentWizard'

interface Step1Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  userId: string
  nextStep: () => void
  onCancel: () => void
  autoOpenSearch?: boolean
  onRightPanelUpdate?: (content: ReactNode, key: string) => void
}

export function Step1SelectArticle({
  wizardData,
  updateWizardData,
  userId,
  nextStep,
  onCancel,
  autoOpenSearch,
  onRightPanelUpdate
}: Step1Props) {
  const article = wizardData.article
  const [showSearchPanel, setShowSearchPanel] = useState(autoOpenSearch ?? false)

  // Push article preview to right panel when article is selected
  useEffect(() => {
    if (article && onRightPanelUpdate) {
      onRightPanelUpdate(
        <RecipeCard article={article} lens={null} format={null} />,
        `step1-article-${article.news_id}`
      )
    }
  }, [article, onRightPanelUpdate])

  const getViralityLevel = (trendingVelocity: string | null): 'high' | 'medium' | 'low' => {
    if (!trendingVelocity) return 'low'
    const lower = trendingVelocity.toLowerCase()
    if (lower.includes('high') || lower.includes('explosive')) return 'high'
    if (lower.includes('medium') || lower.includes('moderate')) return 'medium'
    return 'low'
  }

  const handleContinue = () => {
    if (article) {
      nextStep()
    }
  }

  const handleChangeArticle = () => {
    // Clear the article from wizard data
    updateWizardData({ article: null })
  }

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

      {/* Pre-selected Article or Empty State */}
      {article ? (
        /* Pre-selected Article Card */
        <div className="mb-8">
          <div className="bg-muted/50 rounded-xl border-2 border-primary p-6">
            {/* Meta Info */}
            <div className="flex items-center gap-3 mb-4 flex-wrap">
              <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-primary/10 text-primary">
                {article.category || 'Uncategorized'}
              </span>

              {article['Geo region'] && (
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold bg-muted text-foreground">
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M8 3.935V5.5A2.5 2.5 0 0010.5 8h.5a2 2 0 012 2 2 2 0 104 0 2 2 0 012-2h1.064M15 20.488V18a2 2 0 012-2h3.064M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  {article['Geo region']}
                </span>
              )}

              {article.trending_velocity && (
                <span className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold ${
                  getViralityLevel(article.trending_velocity) === 'high'
                    ? 'bg-rose-50 text-rose-600'
                    : getViralityLevel(article.trending_velocity) === 'medium'
                    ? 'bg-amber-50 text-amber-600'
                    : 'bg-muted/50 text-muted-foreground'
                }`}>
                  <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                    <path d="M2 10.5a1.5 1.5 0 113 0v6a1.5 1.5 0 01-3 0v-6zM6 10.333v5.43a2 2 0 001.106 1.79l.05.025A4 4 0 008.943 18h5.416a2 2 0 001.962-1.608l1.2-6A2 2 0 0015.56 8H12V4a2 2 0 00-2-2 1 1 0 00-1 1v.667a4 4 0 01-.8 2.4L6.8 7.933a4 4 0 00-.8 2.4z" />
                  </svg>
                  {getViralityLevel(article.trending_velocity).charAt(0).toUpperCase() + getViralityLevel(article.trending_velocity).slice(1)} Virality
                </span>
              )}

              <span className="text-xs text-muted-foreground ml-auto">
                {new Date(article.date || article.created_at || '').toLocaleDateString('en-US', {
                  year: 'numeric',
                  month: 'long',
                  day: 'numeric'
                })}
              </span>
            </div>

            {/* Title */}
            <h4 className="text-xl font-bold text-foreground mb-4">
              {article.title}
            </h4>

            {/* Image Banner */}
            {article.image_scrape_url && (
              <ArticleImage
                src={article.image_scrape_url}
                alt={article.title}
                className="relative w-full h-48 rounded-lg overflow-hidden mb-4"
              />
            )}

            {/* Summary */}
            <p className="text-foreground leading-relaxed mb-4">
              {article.summary || article.blurb}
            </p>

            {/* Change Article Button */}
            <Link href="/dashboard/articles">
              <Button
                variant="ghost"
                size="default"
                className="w-full sm:w-auto"
                onClick={handleChangeArticle}
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                </svg>
                Change Article
              </Button>
            </Link>
          </div>
        </div>
      ) : (
        /* Empty State - Two Tiles + Search Panel */
        <div className="mb-8">
          {!showSearchPanel ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Tile 1: Browse A47 Articles */}
              <Link href="/dashboard/articles">
                <div className="bg-muted/50 rounded-xl border-2 border-dashed border p-8 hover:border-primary hover:bg-primary/5 transition-all cursor-pointer group h-full">
                  <div className="text-center">
                    <div className="w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-4 group-hover:bg-primary/20 transition-colors">
                      <svg className="w-8 h-8 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 20H5a2 2 0 01-2-2V6a2 2 0 012-2h10a2 2 0 012 2v1m2 13a2 2 0 01-2-2V7m2 13a2 2 0 002-2V9a2 2 0 00-2-2h-2m-4-3H9M7 16h6M7 8h6v4H7V8z" />
                      </svg>
                    </div>
                    <h4 className="text-lg font-bold text-foreground mb-2 group-hover:text-primary transition-colors">
                      Browse A47 Articles
                    </h4>
                    <p className="text-sm text-muted-foreground mb-4">
                      Choose from A47&apos;s curated news feed
                    </p>
                    <div className="inline-flex items-center gap-2 text-primary font-semibold text-sm group-hover:gap-3 transition-all">
                      Browse Articles
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                      </svg>
                    </div>
                  </div>
                </div>
              </Link>

              {/* Tile 2: Search the Web */}
              <button
                onClick={() => setShowSearchPanel(true)}
                className="bg-muted/50 rounded-xl border-2 border-dashed border p-8 hover:border-primary hover:bg-primary/5 transition-all cursor-pointer group h-full text-left"
              >
                <div className="text-center">
                  <div className="w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-4 group-hover:bg-primary/20 transition-colors">
                    <svg className="w-8 h-8 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                    </svg>
                  </div>
                  <h4 className="text-lg font-bold text-foreground mb-2 group-hover:text-primary transition-colors">
                    Search the Web
                  </h4>
                  <p className="text-sm text-muted-foreground mb-4">
                    Find trending articles on any topic
                  </p>
                  <div className="inline-flex items-center gap-2 text-primary font-semibold text-sm group-hover:gap-3 transition-all mx-auto">
                    Search
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                  </div>
                </div>
              </button>
            </div>
          ) : (
            <KeywordSearchPanel
              onArticleSelected={(article) => {
                updateWizardData({ article })
                setShowSearchPanel(false)
              }}
              onClose={() => setShowSearchPanel(false)}
              userId={userId}
            />
          )}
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
