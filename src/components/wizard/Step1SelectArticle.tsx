'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/Button'
import type { WizardData } from './ContentWizard'

interface Step1Props {
  wizardData: WizardData
  updateWizardData: (updates: Partial<WizardData>) => void
  nextStep: () => void
  onCancel: () => void
}

export function Step1SelectArticle({
  wizardData,
  updateWizardData,
  nextStep,
  onCancel
}: Step1Props) {
  const [articles, setArticles] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedArticleId, setSelectedArticleId] = useState<string | null>(
    wizardData.article?.news_id || null
  )

  useEffect(() => {
    fetchArticles()
  }, [])

  const fetchArticles = async () => {
    const supabase = createClient()

    // Fetch recent articles (last 24 hours with fallback)
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

    const { data: recentArticles } = await supabase
      .from('news')
      .select('*')
      .gte('date', twentyFourHoursAgo)
      .order('date', { ascending: false })

    let fetchedArticles = recentArticles || []
    if (fetchedArticles.length < 9) {
      const { data: fallbackArticles } = await supabase
        .from('news')
        .select('*')
        .order('date', { ascending: false })
        .limit(12)
      fetchedArticles = fallbackArticles || []
    }

    setArticles(fetchedArticles)
    setLoading(false)
  }

  const handleSelectArticle = (article: any) => {
    setSelectedArticleId(article.news_id)
  }

  const handleContinue = () => {
    const selectedArticle = articles.find(a => a.news_id === selectedArticleId)
    if (selectedArticle) {
      updateWizardData({ article: selectedArticle })
      nextStep()
    }
  }

  const getViralityLevel = (trendingVelocity: string | null): 'high' | 'medium' | 'low' => {
    if (!trendingVelocity) return 'low'
    const lower = trendingVelocity.toLowerCase()
    if (lower.includes('high') || lower.includes('explosive')) return 'high'
    if (lower.includes('medium') || lower.includes('moderate')) return 'medium'
    return 'low'
  }

  return (
    <div className="p-8">
      <div className="mb-6">
        <h3 className="text-lg font-bold text-neutral-900 mb-2">
          Select a News Article
        </h3>
        <p className="text-neutral-600">
          Choose the article you want to transform into your brand voice
        </p>
      </div>

      {/* Articles Grid */}
      {loading ? (
        <div className="flex items-center justify-center py-20">
          <div className="text-center">
            <svg className="animate-spin h-10 w-10 text-brand mx-auto mb-4" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
            </svg>
            <p className="text-neutral-600">Loading articles...</p>
          </div>
        </div>
      ) : articles.length === 0 ? (
        <div className="text-center py-20">
          <div className="w-16 h-16 bg-neutral-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <svg className="w-8 h-8 text-neutral-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 20H5a2 2 0 01-2-2V6a2 2 0 012-2h10a2 2 0 012 2v1m2 13a2 2 0 01-2-2V7m2 13a2 2 0 002-2V9a2 2 0 00-2-2h-2m-4-3H9M7 16h6M7 8h6v4H7V8z" />
            </svg>
          </div>
          <p className="text-neutral-600">No articles available</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8 max-h-[500px] overflow-y-auto pr-2">
          {articles.map((article) => {
            const virality = getViralityLevel(article.trending_velocity)
            const isSelected = selectedArticleId === article.news_id

            return (
              <button
                key={article.news_id}
                onClick={() => handleSelectArticle(article)}
                className={`
                  text-left p-5 rounded-xl border-2 transition-all
                  ${isSelected
                    ? 'border-brand bg-brand/5 shadow-lg'
                    : 'border-neutral-200 hover:border-neutral-300 bg-white/60'
                  }
                `}
              >
                {/* Header */}
                <div className="flex items-start justify-between mb-3">
                  <span className="inline-flex items-center px-2 py-1 rounded text-xs font-semibold bg-brand/10 text-brand">
                    {article.category || 'Uncategorized'}
                  </span>
                  {article['Geo region'] && (
                    <span className="text-xs text-neutral-500">
                      {article['Geo region']}
                    </span>
                  )}
                </div>

                {/* Title */}
                <h4 className="font-bold text-neutral-900 mb-2 line-clamp-2 text-sm">
                  {article.title}
                </h4>

                {/* Summary */}
                <p className="text-xs text-neutral-600 mb-3 line-clamp-2">
                  {article.summary}
                </p>

                {/* Footer */}
                <div className="flex items-center justify-between">
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold ${
                    virality === 'high'
                      ? 'bg-rose-50 text-rose-600'
                      : virality === 'medium'
                      ? 'bg-amber-50 text-amber-600'
                      : 'bg-neutral-50 text-neutral-600'
                  }`}>
                    {virality.charAt(0).toUpperCase() + virality.slice(1)}
                  </span>
                  <span className="text-xs text-neutral-500">
                    {new Date(article.date || article.created_at).toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric'
                    })}
                  </span>
                </div>

                {/* Selection Indicator */}
                {isSelected && (
                  <div className="mt-3 pt-3 border-t border-brand/20 flex items-center gap-2 text-brand">
                    <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                    </svg>
                    <span className="text-sm font-semibold">Selected</span>
                  </div>
                )}
              </button>
            )
          })}
        </div>
      )}

      {/* Navigation Buttons */}
      <div className="flex items-center justify-between pt-6 border-t border-neutral-200">
        <Button variant="ghost" size="lg" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant="primary"
          size="lg"
          onClick={handleContinue}
          disabled={!selectedArticleId}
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
