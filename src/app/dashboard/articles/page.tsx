'use client'

import { useState, useEffect, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import Link from 'next/link'

const ARTICLES_PER_PAGE = 9

export default function ArticlesPage() {
  const [allArticles, setAllArticles] = useState<any[]>([])
  const [displayedArticles, setDisplayedArticles] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('all')
  const [selectedRegion, setSelectedRegion] = useState('all')
  const [visibleCount, setVisibleCount] = useState(ARTICLES_PER_PAGE)
  const [expandedCards, setExpandedCards] = useState<Set<string>>(new Set())

  useEffect(() => {
    fetchArticles()
  }, [])

  const fetchArticles = async () => {
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()

    // Show editorial articles (visible to all) + user's own searched articles (private)
    const { data: articles, error } = await supabase
      .from('news')
      .select('*')
      .or(`source_type.eq.editorial,publisher_id.eq.${user?.id}`)
      .order('date', { ascending: false })

    if (!error && articles) {
      setAllArticles(articles)
      setDisplayedArticles(articles.slice(0, ARTICLES_PER_PAGE))
    }

    setLoading(false)
  }

  // Extract unique categories and regions
  const categories = useMemo(() => {
    const cats = new Set(allArticles.map(a => a.category).filter(Boolean))
    return ['all', ...Array.from(cats)]
  }, [allArticles])

  const regions = useMemo(() => {
    const regs = new Set(allArticles.map(a => a['Geo region']).filter(Boolean))
    return ['all', ...Array.from(regs)]
  }, [allArticles])

  // Filter articles based on search and filters
  const filteredArticles = useMemo(() => {
    return allArticles.filter(article => {
      // Search filter (title and summary)
      const matchesSearch = searchQuery === '' ||
        article.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        article.summary?.toLowerCase().includes(searchQuery.toLowerCase())

      // Category filter
      const matchesCategory = selectedCategory === 'all' || article.category === selectedCategory

      // Region filter
      const matchesRegion = selectedRegion === 'all' || article['Geo region'] === selectedRegion

      return matchesSearch && matchesCategory && matchesRegion
    })
  }, [allArticles, searchQuery, selectedCategory, selectedRegion])

  // Get currently visible articles based on filters and pagination
  const visibleArticles = useMemo(() => {
    return filteredArticles.slice(0, visibleCount)
  }, [filteredArticles, visibleCount])

  const hasMore = visibleCount < filteredArticles.length

  const loadMore = () => {
    setVisibleCount(prev => prev + ARTICLES_PER_PAGE)
  }

  // Reset visible count when filters change
  useEffect(() => {
    setVisibleCount(ARTICLES_PER_PAGE)
  }, [searchQuery, selectedCategory, selectedRegion])

  // Get virality level and badge color
  const getViralityBadge = (trendingVelocity: string | null): { level: string; color: string } => {
    if (!trendingVelocity) return { level: 'Low', color: 'bg-neutral-50 text-neutral-600' }
    const lower = trendingVelocity.toLowerCase()
    if (lower.includes('high') || lower.includes('explosive'))
      return { level: 'High', color: 'bg-rose-50 text-rose-600' }
    if (lower.includes('medium') || lower.includes('moderate'))
      return { level: 'Medium', color: 'bg-amber-50 text-amber-600' }
    return { level: 'Low', color: 'bg-neutral-50 text-neutral-600' }
  }

  // Truncate blurb to 30 words
  const truncateBlurb = (text: string | null): string => {
    if (!text) return ''
    const words = text.split(/\s+/)
    if (words.length <= 30) return text
    return words.slice(0, 30).join(' ') + '...'
  }

  const toggleExpand = (articleId: string, e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setExpandedCards(prev => {
      const newSet = new Set(prev)
      if (newSet.has(articleId)) {
        newSet.delete(articleId)
      } else {
        newSet.add(articleId)
      }
      return newSet
    })
  }

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto">
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand"></div>
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-7xl mx-auto">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-neutral-900 mb-2">
          Browse Articles
        </h1>
        <p className="text-neutral-600">
          Select an article to transform into your brand voice
        </p>
      </div>

      {/* Search and Filters */}
      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 p-6 mb-6 shadow-lg shadow-black/5">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Search Input */}
          <div className="md:col-span-1">
            <label className="block text-sm font-semibold text-neutral-700 mb-2">
              Search
            </label>
            <div className="relative">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by title or summary..."
                className="w-full bg-white/60 border border-neutral-200 rounded-xl px-4 py-2.5 pl-10 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-all"
              />
              <svg className="w-5 h-5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
            </div>
          </div>

          {/* Category Filter */}
          <div>
            <label className="block text-sm font-semibold text-neutral-700 mb-2">
              Category
            </label>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="w-full bg-white/60 border border-neutral-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-all"
            >
              {categories.map(cat => (
                <option key={cat} value={cat}>
                  {cat === 'all' ? 'All Categories' : cat}
                </option>
              ))}
            </select>
          </div>

          {/* Region Filter */}
          <div>
            <label className="block text-sm font-semibold text-neutral-700 mb-2">
              Region
            </label>
            <select
              value={selectedRegion}
              onChange={(e) => setSelectedRegion(e.target.value)}
              className="w-full bg-white/60 border border-neutral-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-all"
            >
              {regions.map(reg => (
                <option key={reg} value={reg}>
                  {reg === 'all' ? 'All Regions' : reg}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Results Count */}
        <div className="mt-4 pt-4 border-t border-neutral-200">
          <p className="text-sm text-neutral-600">
            Showing <span className="font-bold text-neutral-900">{visibleArticles.length}</span> of {filteredArticles.length} articles
            {filteredArticles.length !== allArticles.length && (
              <span className="text-neutral-500"> (filtered from {allArticles.length} total)</span>
            )}
          </p>
        </div>
      </div>

      {/* Articles Grid */}
      {filteredArticles.length === 0 ? (
        <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 p-12 shadow-lg shadow-black/5 text-center">
          <div className="w-16 h-16 bg-neutral-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <svg className="w-8 h-8 text-neutral-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <p className="text-neutral-600 text-lg mb-2">No articles found</p>
          <p className="text-neutral-500 text-sm">Try adjusting your search or filters</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {visibleArticles.map((article) => {
              const { level: viralityLevel, color: viralityColor } = getViralityBadge(article.trending_velocity)
              const isExpanded = expandedCards.has(article.news_id)
              const blurbText = article.blurb || article.summary || ''
              const truncatedBlurb = truncateBlurb(blurbText)
              const needsTruncation = blurbText.split(/\s+/).length > 30

              return (
                <Link
                  key={article.news_id}
                  href={`/dashboard/articles/${article.news_id}`}
                  className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 hover:shadow-xl hover:-translate-y-1 transition-all duration-300 group flex flex-col overflow-hidden"
                >
                  {/* Article Image */}
                  <div className="relative w-full h-48 bg-neutral-100">
                    {article.image_scrape_url ? (
                      <img
                        src={article.image_scrape_url}
                        alt={article.title}
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          e.currentTarget.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="400" height="300"%3E%3Crect fill="%23f3f4f6" width="400" height="300"/%3E%3Ctext fill="%239ca3af" font-family="sans-serif" font-size="18" x="50%25" y="50%25" text-anchor="middle" dominant-baseline="middle"%3ENo Image%3C/text%3E%3C/svg%3E'
                        }}
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <svg className="w-16 h-16 text-neutral-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                        </svg>
                      </div>
                    )}
                  </div>

                  {/* Card Content */}
                  <div className="p-6 flex flex-col flex-1">
                    {/* Header with Category & Region */}
                    <div className="flex items-start justify-between mb-3">
                      <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-brand/10 text-brand">
                        {article.category || 'Uncategorized'}
                      </span>
                      {article['Geo region'] && (
                        <span className="text-xs text-neutral-500 flex items-center gap-1">
                          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M8 3.935V5.5A2.5 2.5 0 0010.5 8h.5a2 2 0 012 2 2 2 0 104 0 2 2 0 012-2h1.064M15 20.488V18a2 2 0 012-2h3.064M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                          </svg>
                          {article['Geo region']}
                        </span>
                      )}
                    </div>

                    {/* Title */}
                    <h3 className="text-lg font-bold text-neutral-900 mb-3 line-clamp-2 group-hover:text-brand transition-colors">
                      {article.title}
                    </h3>

                    {/* Blurb (expandable) */}
                    <div className="flex-1 mb-4">
                      <p className={`text-sm text-neutral-600 leading-relaxed ${!isExpanded && needsTruncation ? 'line-clamp-3' : ''}`}>
                        {isExpanded || !needsTruncation ? blurbText : truncatedBlurb}
                      </p>
                      {needsTruncation && (
                        <button
                          onClick={(e) => toggleExpand(article.news_id, e)}
                          className="text-xs font-semibold text-brand hover:text-brand/80 mt-2 transition-colors"
                        >
                          {isExpanded ? 'See less' : 'See more'}
                        </button>
                      )}
                    </div>

                    {/* Footer with Metadata */}
                    <div className="flex items-center justify-between pt-4 border-t border-neutral-200">
                      {/* Trending Velocity Badge */}
                      <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold ${viralityColor}`}>
                        <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                          <path d="M2 10.5a1.5 1.5 0 113 0v6a1.5 1.5 0 01-3 0v-6zM6 10.333v5.43a2 2 0 001.106 1.79l.05.025A4 4 0 008.943 18h5.416a2 2 0 001.962-1.608l1.2-6A2 2 0 0015.56 8H12V4a2 2 0 00-2-2 1 1 0 00-1 1v.667a4 4 0 01-.8 2.4L6.8 7.933a4 4 0 00-.8 2.4z" />
                        </svg>
                        {viralityLevel}
                      </span>

                      {/* Date */}
                      <span className="text-xs text-neutral-500 flex items-center gap-1">
                        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                        </svg>
                        {new Date(article.date || article.created_at).toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric'
                        })}
                      </span>
                    </div>
                  </div>
                </Link>
              )
            })}
          </div>

          {/* Load More Button */}
          {hasMore && (
            <div className="flex justify-center mt-8">
              <button
                onClick={loadMore}
                className="bg-white/60 hover:bg-white/80 backdrop-blur-xl border border-neutral-200 hover:border-brand rounded-xl px-8 py-3 text-sm font-semibold text-neutral-700 hover:text-brand transition-all shadow-lg shadow-black/5 hover:shadow-xl flex items-center gap-2"
              >
                <span>Load More Articles</span>
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
