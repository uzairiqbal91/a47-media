'use client'

import { Button } from '@/components/ui/button'
import { ArticleImage } from '@/components/articles/ArticleImage'
import { ArticleDetailClient } from '@/components/articles/ArticleDetailClient'
import { ArrowLeft } from 'lucide-react'
import type { WizardArticle } from '@/types/wizard'

interface ArticleDetailJson {
  publication?: string
  background_context?: string | null
  what_this_involves?: string | null
  why_this_matters?: string | null
  infobox_summary?: string[]
  verified_sources?: Array<{ name: string; url: string }>
  pull_quote?: string | null
}

interface BrowseArticleDetailProps {
  article: WizardArticle
  cachedExtraction: ArticleDetailJson | null
  onExtractionLoaded: (data: ArticleDetailJson) => void
  onCreateContent: (article: WizardArticle) => void
  onBack: () => void
}

function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return ''
  const date = new Date(dateStr)
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
}

export function BrowseArticleDetail({
  article,
  cachedExtraction,
  onCreateContent,
  onBack,
}: BrowseArticleDetailProps) {
  return (
    <div className="space-y-4">
      {/* Back button */}
      <button
        onClick={onBack}
        className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        <span className="font-['Montserrat',sans-serif] font-medium">Back to list</span>
      </button>

      {/* Hero image */}
      {article.image_scrape_url && (
        <ArticleImage
          src={article.image_scrape_url}
          alt={article.title}
          className="relative w-full h-48 rounded-lg overflow-hidden"
        />
      )}

      {/* Metadata */}
      <div className="flex items-center gap-2 flex-wrap text-xs text-muted-foreground font-['Montserrat',sans-serif]">
        {article.category && (
          <span className="inline-flex items-center px-2 py-0.5 rounded bg-muted font-medium">
            {article.category}
          </span>
        )}
        {article['Geo region'] && (
          <span className="inline-flex items-center px-2 py-0.5 rounded bg-muted font-medium">
            {article['Geo region']}
          </span>
        )}
        <span>{formatDate(article.date || article.created_at)}</span>
      </div>

      {/* Title */}
      <h3 className="text-xl font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
        {article.title}
      </h3>

      {/* Summary */}
      {article.summary && (
        <p className="text-sm text-muted-foreground leading-relaxed font-['Montserrat',sans-serif]">
          {article.summary}
        </p>
      )}

      {/* Separator */}
      <div className="h-px bg-border" />

      {/* Extracted content */}
      <ArticleDetailClient
        articleId={article.news_id}
        cachedData={cachedExtraction}
      />

      {/* Create Content */}
      <div className="sticky bottom-0 bg-background/95 backdrop-blur-sm border-t py-4">
        <Button
          variant="default"
          size="lg"
          onClick={() => onCreateContent(article)}
          className="w-full"
        >
          Create Content
          <svg className="w-5 h-5 ml-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </Button>
      </div>
    </div>
  )
}
