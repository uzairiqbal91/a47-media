'use client'

import { useState, useEffect, useMemo } from 'react'
import { createClient } from '@/lib/supabase/client'
import Link from 'next/link'
import { Button } from '@/components/ui/Button'

const ARTICLES_PER_PAGE = 6

export default function DashboardPage() {
  const [user, setUser] = useState<any>(null)
  const [stats, setStats] = useState({ lensCount: 0, contentCount: 0, monthlyCount: 0 })
  const [activeLens, setActiveLens] = useState<any>(null)
  const [allArticles, setAllArticles] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('all')
  const [visibleCount, setVisibleCount] = useState(ARTICLES_PER_PAGE)

  useEffect(() => {
    fetchData()
  }, [])

  const fetchData = async () => {
    const supabase = createClient()

    // Get current user
    const { data: { user: currentUser } } = await supabase.auth.getUser()
    setUser(currentUser)

    if (currentUser) {
      // Fetch stats in parallel
      const [lensResult, contentResult, monthlyResult, activeLensResult, articlesResult] = await Promise.all([
        // Total lenses
        supabase
          .from('lenses')
          .select('*', { count: 'exact', head: true })
          .eq('publisher_id', currentUser.id),
        // Total content pieces
        supabase
          .from('content_outputs')
          .select('*', { count: 'exact', head: true }),
        // Content this month
        supabase
          .from('content_outputs')
          .select('*', { count: 'exact', head: true })
          .gte('created_at', new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString()),
        // Get most recent lens (active/last used)
        supabase
          .from('lenses')
          .select(`
            id,
            name,
            lens_versions (
              id,
              is_definitive,
              created_at
            )
          `)
          .eq('publisher_id', currentUser.id)
          .order('created_at', { ascending: false })
          .limit(1),
        // Fetch articles
        supabase
          .from('news')
          .select('*')
          .order('date', { ascending: false })
      ])

      setStats({
        lensCount: lensResult.count || 0,
        contentCount: contentResult.count || 0,
        monthlyCount: monthlyResult.count || 0
      })

      if (activeLensResult.data && activeLensResult.data.length > 0) {
        setActiveLens(activeLensResult.data[0])
      }

      if (articlesResult.data) {
        setAllArticles(articlesResult.data)
      }
    }

    setLoading(false)
  }

  // Extract unique categories
  const categories = useMemo(() => {
    const cats = new Set(allArticles.map(a => a.category).filter(Boolean))
    return ['all', ...Array.from(cats)]
  }, [allArticles])

  // Filter articles
  const filteredArticles = useMemo(() => {
    return allArticles.filter(article => {
      const matchesSearch = searchQuery === '' ||
        article.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        article.summary?.toLowerCase().includes(searchQuery.toLowerCase())
      const matchesCategory = selectedCategory === 'all' || article.category === selectedCategory
      return matchesSearch && matchesCategory
    })
  }, [allArticles, searchQuery, selectedCategory])

  // Visible articles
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
  }, [searchQuery, selectedCategory])

  // Virality badge
  const getViralityBadge = (trendingVelocity: string | null): { level: string; color: string } => {
    if (!trendingVelocity) return { level: 'Low', color: 'bg-neutral-50 text-neutral-600' }
    const lower = trendingVelocity.toLowerCase()
    if (lower.includes('high') || lower.includes('explosive'))
      return { level: 'High', color: 'bg-rose-50 text-rose-600' }
    if (lower.includes('medium') || lower.includes('moderate'))
      return { level: 'Medium', color: 'bg-amber-50 text-amber-600' }
    return { level: 'Low', color: 'bg-neutral-50 text-neutral-600' }
  }

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto">
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand"></div>
        </div>
      </div>
    )
  }

  const hasLens = stats.lensCount > 0

  return (
    <div className="max-w-4xl mx-auto">
      {/* Welcome & Stats Row */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-neutral-900 mb-4">
          Welcome back{user?.user_metadata?.display_name ? `, ${user.user_metadata.display_name}` : ''}
        </h1>

        <div className="flex flex-wrap gap-4">
          <div className="bg-white/60 backdrop-blur-xl rounded-xl border border-white/80 px-4 py-3 shadow-sm">
            <span className="text-2xl font-bold text-brand">{stats.monthlyCount}</span>
            <span className="text-sm text-neutral-600 ml-2">pieces this month</span>
          </div>
          <div className="bg-white/60 backdrop-blur-xl rounded-xl border border-white/80 px-4 py-3 shadow-sm">
            <span className="text-2xl font-bold text-neutral-900">{stats.contentCount}</span>
            <span className="text-sm text-neutral-600 ml-2">total pieces</span>
          </div>
        </div>
      </div>

      {/* No Lens Prompt */}
      {!hasLens && (
        <div className="bg-gradient-to-r from-brand to-brand-light rounded-2xl p-6 text-white mb-6">
          <div className="flex items-start gap-4">
            <div className="w-10 h-10 bg-white/20 rounded-xl flex items-center justify-center flex-shrink-0">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
              </svg>
            </div>
            <div className="flex-1">
              <h3 className="text-lg font-bold mb-1">Create Your House Lens First</h3>
              <p className="text-white/90 text-sm mb-4">
                Before creating content, set up your House Lens to define your brand voice and editorial style.
              </p>
              <Link href="/dashboard/lens">
                <Button variant="outline" size="sm" className="bg-white text-brand hover:bg-white/90">
                  Create Your Lens
                </Button>
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Active Lens Section */}
      {hasLens && activeLens && (
        <div className="bg-white/60 backdrop-blur-xl rounded-xl border border-white/80 p-4 mb-6 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-brand/10 rounded-xl flex items-center justify-center">
                <svg className="w-5 h-5 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                </svg>
              </div>
              <div>
                <p className="text-xs text-neutral-500 uppercase tracking-wide">Active Lens</p>
                <p className="font-semibold text-neutral-900">{activeLens.name}</p>
              </div>
            </div>
            <Link
              href="/dashboard/lens"
              className="text-sm text-brand hover:text-brand/80 font-medium"
            >
              Manage Lenses
            </Link>
          </div>
        </div>
      )}

      {/* Trending News Section */}
      <div className="mb-6">
        <h2 className="text-lg font-bold text-neutral-900 mb-4">
          Trending News
        </h2>

        {/* Search and Filters */}
        <div className="bg-white/40 backdrop-blur-xl rounded-xl border border-white/80 p-4 mb-4 shadow-sm">
          <div className="flex flex-col sm:flex-row gap-3">
            {/* Search */}
            <div className="flex-1 relative">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search articles..."
                className="w-full bg-white/60 border border-neutral-200 rounded-lg px-4 py-2 pl-9 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-all"
              />
              <svg className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
            </div>

            {/* Category Filter */}
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="bg-white/60 border border-neutral-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-all"
            >
              {categories.map(cat => (
                <option key={cat} value={cat}>
                  {cat === 'all' ? 'All Categories' : cat}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Articles List */}
        {filteredArticles.length === 0 ? (
          <div className="bg-white/40 backdrop-blur-xl rounded-xl border border-white/80 p-8 text-center">
            <p className="text-neutral-600">No articles found. Try adjusting your search.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {visibleArticles.map((article) => {
              const { level: viralityLevel, color: viralityColor } = getViralityBadge(article.trending_velocity)

              return (
                <Link
                  key={article.news_id}
                  href={hasLens ? `/dashboard/create?article=${article.news_id}` : '/dashboard/lens'}
                  className="block bg-white/60 backdrop-blur-xl rounded-xl border border-white/80 p-4 shadow-sm hover:shadow-md hover:border-brand/30 transition-all group"
                >
                  <div className="flex gap-4">
                    {/* Thumbnail */}
                    <div className="w-20 h-20 flex-shrink-0 rounded-lg overflow-hidden bg-neutral-100">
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
                          <svg className="w-8 h-8 text-neutral-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                          </svg>
                        </div>
                      )}
                    </div>

                    {/* Content */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2 mb-1">
                        <h3 className="font-semibold text-neutral-900 group-hover:text-brand transition-colors line-clamp-2 text-sm">
                          {article.title}
                        </h3>
                        <span className={`flex-shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium ${viralityColor}`}>
                          {viralityLevel}
                        </span>
                      </div>

                      <div className="flex items-center gap-3 text-xs text-neutral-500">
                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-neutral-100 text-neutral-600 font-medium">
                          {article.category || 'News'}
                        </span>
                        <span>
                          {new Date(article.date || article.created_at).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric'
                          })}
                        </span>
                      </div>
                    </div>

                    {/* Arrow */}
                    <div className="flex items-center">
                      <svg className="w-5 h-5 text-neutral-400 group-hover:text-brand group-hover:translate-x-1 transition-all" fill="none" viewBox="0 0 24 24" stroke="currentColor">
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
          <div className="flex justify-center mt-4">
            <button
              onClick={loadMore}
              className="bg-white/60 hover:bg-white/80 backdrop-blur-xl border border-neutral-200 hover:border-brand rounded-lg px-6 py-2 text-sm font-medium text-neutral-700 hover:text-brand transition-all flex items-center gap-2"
            >
              Load More
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
