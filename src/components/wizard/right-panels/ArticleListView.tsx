'use client'

import React from 'react'
import Image from 'next/image'
import { motion } from 'motion/react'
import { Calendar, TrendingUp } from 'lucide-react'
import { sectionCardItem } from '@/lib/animations'
import { RightPanelLayout } from './RightPanelLayout'
import type { WizardArticle } from '@/types/wizard'

interface ArticleListViewProps {
  articles: WizardArticle[]
  isLoading: boolean
  hasMore: boolean
  onLoadMore: () => void
  onArticleClick: (article: WizardArticle) => void
  /** Search mode: single-select radio + Process button */
  mode: 'browse' | 'search'
  /** Search mode only — currently selected article URL for processing */
  selectedUrl?: string | null
  onSelectUrl?: (url: string) => void
  onProcessSelected?: () => void
  isProcessing?: boolean
  searchQuery?: string
}

function formatRelativeDate(dateStr: string | null | undefined): string {
  if (!dateStr) return ''
  const date = new Date(dateStr)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60))

  if (diffHours < 1) return 'Just now'
  if (diffHours < 24) return `${diffHours}h ago`
  const diffDays = Math.floor(diffHours / 24)
  if (diffDays === 1) return 'Yesterday'
  if (diffDays < 7) return `${diffDays}d ago`
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function getViralityColor(trending: string | null | undefined): string {
  if (!trending) return ''
  const lower = trending.toLowerCase()
  if (lower.includes('high') || lower.includes('explosive')) return 'text-rose-500'
  if (lower.includes('medium') || lower.includes('moderate')) return 'text-amber-500'
  return 'text-muted-foreground'
}

export const ArticleListView = React.memo(function ArticleListView({
  articles,
  isLoading,
  hasMore,
  onLoadMore,
  onArticleClick,
  mode,
  selectedUrl,
  onSelectUrl,
  onProcessSelected,
  isProcessing,
  searchQuery,
}: ArticleListViewProps) {
  const label = mode === 'browse' ? 'Article list' : `Search results for "${searchQuery}"`

  return (
    <RightPanelLayout label={label}>
      {/* Header */}
      <motion.div variants={sectionCardItem}>
        <h3 className="text-base font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif] mb-1">
          {mode === 'browse' ? 'Trending News Feed' : `Results for "${searchQuery}"`}
        </h3>
        <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
          {mode === 'browse'
            ? `${articles.length} articles · Click to view details`
            : `${articles.length} articles found · Select one to process`}
        </p>
      </motion.div>

      {/* Article List */}
      <motion.div variants={sectionCardItem} className="space-y-2">
        {articles.map((article) => {
          const isSelected = mode === 'search' && selectedUrl === article.original_url

          return (
            <button
              key={article.news_id}
              onClick={() => {
                if (mode === 'search' && article.original_url && onSelectUrl) {
                  onSelectUrl(article.original_url)
                } else {
                  onArticleClick(article)
                }
              }}
              className={`w-full flex items-start gap-3 p-3 rounded-xl text-left transition-all ${
                isSelected
                  ? 'bg-primary/5 border-2 border-primary'
                  : 'bg-background/60 border border-border hover:bg-muted/50 hover:border-muted-foreground/20'
              }`}
            >
              {/* Radio button (search mode only) */}
              {mode === 'search' && (
                <div className="mt-1 flex-shrink-0">
                  <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                    isSelected ? 'border-primary' : 'border-muted-foreground/40'
                  }`}>
                    {isSelected && <div className="w-2 h-2 rounded-full bg-primary" />}
                  </div>
                </div>
              )}

              {/* Thumbnail */}
              <div className="w-12 h-12 rounded-lg overflow-hidden flex-shrink-0 bg-muted flex items-center justify-center">
                {article.image_scrape_url ? (
                  <Image
                    src={article.image_scrape_url}
                    alt=""
                    width={48}
                    height={48}
                    className="w-full h-full object-cover"
                    sizes="48px"
                  />
                ) : (
                  <Calendar className="w-5 h-5 text-muted-foreground" />
                )}
              </div>

              {/* Content */}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-foreground line-clamp-2 font-['Saira_Semi_Condensed',sans-serif]">
                  {article.title}
                </p>
                <div className="flex items-center gap-2 mt-1 text-xs text-muted-foreground">
                  {article.category && (
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-muted text-xs font-medium">
                      {article.category}
                    </span>
                  )}
                  <span>{formatRelativeDate(article.date || article.created_at)}</span>
                  {article.trending_velocity && (
                    <span className={`inline-flex items-center gap-0.5 ${getViralityColor(article.trending_velocity)}`}>
                      <TrendingUp className="w-3 h-3" />
                    </span>
                  )}
                </div>
              </div>
            </button>
          )
        })}
      </motion.div>

      {/* Loading skeleton */}
      {isLoading && (
        <motion.div variants={sectionCardItem} className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="flex items-start gap-3 p-3 rounded-xl bg-background/60 border border-border animate-pulse">
              <div className="w-12 h-12 rounded-lg bg-muted flex-shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-4 bg-muted rounded w-3/4" />
                <div className="h-3 bg-muted rounded w-1/2" />
              </div>
            </div>
          ))}
        </motion.div>
      )}

      {/* Empty state */}
      {!isLoading && articles.length === 0 && (
        <motion.div variants={sectionCardItem} className="text-center py-8">
          <p className="text-sm text-muted-foreground">No articles found</p>
        </motion.div>
      )}

      {/* Load More (browse mode) */}
      {mode === 'browse' && hasMore && !isLoading && (
        <motion.div variants={sectionCardItem}>
          <button
            onClick={onLoadMore}
            className="w-full py-2.5 text-sm font-medium text-primary hover:text-primary/80 hover:bg-primary/5 rounded-xl transition-colors"
          >
            Load More Articles
          </button>
        </motion.div>
      )}

      {/* Process button (search mode) */}
      {mode === 'search' && (
        <motion.div variants={sectionCardItem}>
          <button
            onClick={onProcessSelected}
            disabled={!selectedUrl || isProcessing}
            className="w-full flex items-center justify-center gap-2 px-6 py-3 bg-primary text-white font-semibold rounded-xl hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isProcessing ? (
              <>
                <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
                Processing...
              </>
            ) : (
              <>
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
                Process Article
              </>
            )}
          </button>
        </motion.div>
      )}
    </RightPanelLayout>
  )
})
