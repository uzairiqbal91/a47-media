'use client'

import { useState, useMemo } from 'react'
import Link from 'next/link'
import { useAgenticHome } from '@/components/dashboard/AdHocCreateProvider'

interface Article {
  news_id: string
  title: string
  summary?: string
  category?: string
  date?: string
  created_at?: string
  trending_velocity?: string
  image_scrape_url?: string
}

interface TrendingSourcesProps {
  articles: Article[]
  hasLens: boolean
}

const INITIAL_COUNT = 5

export function TrendingSources({ articles, hasLens }: TrendingSourcesProps) {
  // Phase 1.5 (D2) — staff land in the agentic home; non-staff keep the per-article wizard links.
  const agenticHome = useAgenticHome()
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('all')
  const [visibleCount, setVisibleCount] = useState(INITIAL_COUNT)

  const categories = useMemo(() => {
    const cats = new Set(articles.map(a => a.category).filter(Boolean))
    return ['all', ...Array.from(cats)]
  }, [articles])

  const filteredArticles = useMemo(() => {
    return articles.filter(article => {
      const matchesSearch = searchQuery === '' ||
        article.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        article.summary?.toLowerCase().includes(searchQuery.toLowerCase())
      const matchesCategory = selectedCategory === 'all' || article.category === selectedCategory
      return matchesSearch && matchesCategory
    })
  }, [articles, searchQuery, selectedCategory])

  const visibleArticles = filteredArticles.slice(0, visibleCount)
  const hasMore = visibleCount < filteredArticles.length

  const getViralityBadge = (trendingVelocity: string | null): { level: string; color: string } => {
    if (!trendingVelocity) return { level: 'Low', color: 'bg-muted text-muted-foreground' }
    const lower = trendingVelocity.toLowerCase()
    if (lower.includes('high') || lower.includes('explosive'))
      return { level: 'High', color: 'bg-rose-100 text-rose-700' }
    if (lower.includes('medium') || lower.includes('moderate'))
      return { level: 'Medium', color: 'bg-amber-100 text-amber-700' }
    return { level: 'Low', color: 'bg-muted text-muted-foreground' }
  }

  return (
    <div className="glass-card rounded-2xl p-6 shadow-sm h-full">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg font-semibold text-foreground">Trending Sources</h2>
        <div className="flex items-center gap-3">
          <Link
            href={agenticHome ?? '/dashboard/create?search=true'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-brand text-white text-xs font-semibold rounded-lg hover:bg-brand/90 transition-colors"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            Search the Web
          </Link>
          <Link
            href="/mission-control"
            className="text-sm text-brand hover:text-brand/80 font-medium transition-colors"
          >
            View all
          </Link>
        </div>
      </div>

      {/* Compact Search & Filter */}
      <div className="flex gap-2 mb-4">
        <div className="flex-1 relative">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value)
              setVisibleCount(INITIAL_COUNT)
            }}
            placeholder="Search..."
            className="w-full bg-white/60 border border-border rounded-lg px-3 py-2 pl-8 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-smooth"
          />
          <svg className="w-4 h-4 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
        </div>

        <select
          value={selectedCategory}
          onChange={(e) => {
            setSelectedCategory(e.target.value)
            setVisibleCount(INITIAL_COUNT)
          }}
          className="bg-white/60 border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-smooth"
        >
          {categories.map(cat => (
            <option key={cat} value={cat}>
              {cat === 'all' ? 'All' : cat}
            </option>
          ))}
        </select>
      </div>

      {/* Articles List */}
      {filteredArticles.length === 0 ? (
        <div className="py-8 text-center">
          <p className="text-muted-foreground text-sm">No articles found</p>
        </div>
      ) : (
        <div className="space-y-2">
          {visibleArticles.map((article) => {
            const { level: viralityLevel, color: viralityColor } = getViralityBadge(article.trending_velocity || null)

            return (
              <Link
                key={article.news_id}
                href={hasLens ? (agenticHome ?? `/dashboard/create?article=${article.news_id}`) : '/dashboard/lens'}
                className="group block p-3 rounded-xl hover:bg-white/60 border border-transparent hover:border-brand/20 transition-smooth"
              >
                <div className="flex gap-3">
                  {/* Thumbnail */}
                  <div className="w-14 h-14 flex-shrink-0 rounded-lg overflow-hidden bg-muted">
                    {article.image_scrape_url ? (
                      <img
                        src={article.image_scrape_url}
                        alt=""
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none'
                        }}
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <svg className="w-6 h-6 text-muted-foreground/50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                        </svg>
                      </div>
                    )}
                  </div>

                  {/* Content */}
                  <div className="flex-1 min-w-0">
                    <h3 className="font-medium text-foreground group-hover:text-brand transition-colors line-clamp-2 text-sm leading-tight">
                      {article.title}
                    </h3>
                    <div className="flex items-center gap-2 mt-1.5">
                      <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium ${viralityColor}`}>
                        {viralityLevel}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {new Date(article.date || article.created_at || '').toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric'
                        })}
                      </span>
                    </div>
                  </div>

                  {/* Arrow */}
                  <div className="flex items-center opacity-0 group-hover:opacity-100 transition-opacity">
                    <svg className="w-4 h-4 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                  </div>
                </div>
              </Link>
            )
          })}
        </div>
      )}

      {/* Load More */}
      {hasMore && (
        <button
          onClick={() => setVisibleCount(prev => prev + INITIAL_COUNT)}
          className="w-full mt-4 py-2 text-sm font-medium text-muted-foreground hover:text-brand transition-colors"
        >
          Show more
        </button>
      )}
    </div>
  )
}
