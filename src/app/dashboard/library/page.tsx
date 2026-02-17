'use client'

import { useState, useEffect, useMemo } from 'react'
import { useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import Link from 'next/link'
import { cn } from '@/lib/utils/cn'

const ITEMS_PER_PAGE = 9

type TabType = 'sources' | 'generated'

export default function LibraryPage() {
  const searchParams = useSearchParams()
  const initialTab = searchParams.get('tab') === 'generated' ? 'generated' : 'sources'

  const [activeTab, setActiveTab] = useState<TabType>(initialTab)
  const [loading, setLoading] = useState(true)

  // Sources (Articles) state
  const [articles, setArticles] = useState<any[]>([])
  const [articleSearch, setArticleSearch] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('all')
  const [selectedRegion, setSelectedRegion] = useState('all')
  const [articleVisibleCount, setArticleVisibleCount] = useState(ITEMS_PER_PAGE)

  // Generated (History) state
  const [runs, setRuns] = useState<any[]>([])
  const [runSearch, setRunSearch] = useState('')
  const [runVisibleCount, setRunVisibleCount] = useState(ITEMS_PER_PAGE)

  useEffect(() => {
    fetchData()
  }, [])

  const fetchData = async () => {
    const supabase = createClient()

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      setLoading(false)
      return
    }

    const [articlesResult, runsResult] = await Promise.all([
      supabase
        .from('news')
        .select('*')
        .or(`source_type.eq.editorial,publisher_id.eq.${user.id}`)
        .order('date', { ascending: false }),
      supabase
        .from('runs')
        .select(`
          id,
          status,
          created_at,
          completed_at,
          automation_id,
          news!runs_news_id_fkey (
            news_id,
            title,
            category
          ),
          lens_versions!runs_lens_version_id_fkey (
            id,
            lenses!lens_versions_lens_id_fkey (
              id,
              name
            )
          ),
          format_specs!runs_format_spec_id_fkey (
            id,
            spec_name,
            format
          ),
          content_outputs!content_outputs_run_id_fkey (
            id,
            status
          )
        `)
        .eq('publisher_id', user.id)
        .eq('status', 'completed')
        .not('content_outputs', 'is', null)
        .order('created_at', { ascending: false })
    ])

    if (articlesResult.data) setArticles(articlesResult.data)
    if (runsResult.data) setRuns(runsResult.data)

    setLoading(false)
  }

  // Article filters
  const categories = useMemo(() => {
    const cats = new Set(articles.map(a => a.category).filter(Boolean))
    return ['all', ...Array.from(cats)]
  }, [articles])

  const regions = useMemo(() => {
    const regs = new Set(articles.map(a => a['Geo region']).filter(Boolean))
    return ['all', ...Array.from(regs)]
  }, [articles])

  const filteredArticles = useMemo(() => {
    return articles.filter(article => {
      const matchesSearch = articleSearch === '' ||
        article.title?.toLowerCase().includes(articleSearch.toLowerCase()) ||
        article.summary?.toLowerCase().includes(articleSearch.toLowerCase())
      const matchesCategory = selectedCategory === 'all' || article.category === selectedCategory
      const matchesRegion = selectedRegion === 'all' || article['Geo region'] === selectedRegion
      return matchesSearch && matchesCategory && matchesRegion
    })
  }, [articles, articleSearch, selectedCategory, selectedRegion])

  const visibleArticles = filteredArticles.slice(0, articleVisibleCount)
  const hasMoreArticles = articleVisibleCount < filteredArticles.length

  // Run filters
  const filteredRuns = useMemo(() => {
    return runs.filter(run => {
      const article = run.news as any
      const matchesSearch = runSearch === '' ||
        article?.title?.toLowerCase().includes(runSearch.toLowerCase())
      return matchesSearch
    })
  }, [runs, runSearch])

  const visibleRuns = filteredRuns.slice(0, runVisibleCount)
  const hasMoreRuns = runVisibleCount < filteredRuns.length

  const getViralityBadge = (trendingVelocity: string | null): { level: string; color: string } => {
    if (!trendingVelocity) return { level: 'Low', color: 'bg-neutral-100 text-neutral-600' }
    const lower = trendingVelocity.toLowerCase()
    if (lower.includes('high') || lower.includes('explosive'))
      return { level: 'High', color: 'bg-rose-100 text-rose-700' }
    if (lower.includes('medium') || lower.includes('moderate'))
      return { level: 'Medium', color: 'bg-amber-100 text-amber-700' }
    return { level: 'Low', color: 'bg-neutral-100 text-neutral-600' }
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
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-neutral-900 mb-2">Library</h1>
        <p className="text-neutral-600">Your source articles and generated content</p>
      </div>

      {/* Tab Switcher */}
      <div className="glass-card rounded-xl p-1.5 inline-flex mb-6">
        <button
          onClick={() => setActiveTab('sources')}
          className={cn(
            'px-4 py-2 rounded-lg text-sm font-medium transition-all',
            activeTab === 'sources'
              ? 'bg-white text-brand shadow-sm'
              : 'text-neutral-600 hover:text-neutral-900'
          )}
        >
          Sources
          <span className="ml-2 px-1.5 py-0.5 text-xs rounded bg-neutral-100 text-neutral-600">
            {articles.length}
          </span>
        </button>
        <button
          onClick={() => setActiveTab('generated')}
          className={cn(
            'px-4 py-2 rounded-lg text-sm font-medium transition-all',
            activeTab === 'generated'
              ? 'bg-white text-brand shadow-sm'
              : 'text-neutral-600 hover:text-neutral-900'
          )}
        >
          Generated
          <span className="ml-2 px-1.5 py-0.5 text-xs rounded bg-neutral-100 text-neutral-600">
            {runs.length}
          </span>
        </button>
      </div>

      {/* Sources Tab */}
      {activeTab === 'sources' && (
        <>
          {/* Search and Filters */}
          <div className="glass-card rounded-2xl p-6 mb-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-1">
                <label className="block text-sm font-medium text-neutral-700 mb-2">Search</label>
                <div className="relative">
                  <input
                    type="text"
                    value={articleSearch}
                    onChange={(e) => {
                      setArticleSearch(e.target.value)
                      setArticleVisibleCount(ITEMS_PER_PAGE)
                    }}
                    placeholder="Search articles..."
                    className="w-full bg-white/60 border border-neutral-200 rounded-xl px-4 py-2.5 pl-10 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-smooth"
                  />
                  <svg className="w-5 h-5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                  </svg>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-neutral-700 mb-2">Category</label>
                <select
                  value={selectedCategory}
                  onChange={(e) => {
                    setSelectedCategory(e.target.value)
                    setArticleVisibleCount(ITEMS_PER_PAGE)
                  }}
                  className="w-full bg-white/60 border border-neutral-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-smooth"
                >
                  {categories.map(cat => (
                    <option key={cat} value={cat}>
                      {cat === 'all' ? 'All Categories' : cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-neutral-700 mb-2">Region</label>
                <select
                  value={selectedRegion}
                  onChange={(e) => {
                    setSelectedRegion(e.target.value)
                    setArticleVisibleCount(ITEMS_PER_PAGE)
                  }}
                  className="w-full bg-white/60 border border-neutral-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-smooth"
                >
                  {regions.map(reg => (
                    <option key={reg} value={reg}>
                      {reg === 'all' ? 'All Regions' : reg}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="mt-4 pt-4 border-t border-neutral-200">
              <p className="text-sm text-neutral-600">
                Showing <span className="font-semibold text-neutral-900">{visibleArticles.length}</span> of {filteredArticles.length} articles
              </p>
            </div>
          </div>

          {/* Articles Grid */}
          {filteredArticles.length === 0 ? (
            <div className="glass-card rounded-2xl p-12 text-center">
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

                  return (
                    <Link
                      key={article.news_id}
                      href={`/dashboard/articles/${article.news_id}`}
                      className="glass-card rounded-2xl shadow-sm card-lift border-glow-hover group flex flex-col overflow-hidden"
                    >
                      <div className="relative w-full h-40 bg-neutral-100">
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
                            <svg className="w-12 h-12 text-neutral-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                            </svg>
                          </div>
                        )}
                      </div>

                      <div className="p-5 flex flex-col flex-1">
                        <div className="flex items-start justify-between mb-2">
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-brand/10 text-brand">
                            {article.category || 'News'}
                          </span>
                          {article['Geo region'] && (
                            <span className="text-xs text-neutral-500">
                              {article['Geo region']}
                            </span>
                          )}
                        </div>

                        <h3 className="text-base font-semibold text-neutral-900 mb-3 line-clamp-2 group-hover:text-brand transition-colors">
                          {article.title}
                        </h3>

                        <div className="mt-auto flex items-center justify-between pt-3 border-t border-neutral-100">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium ${viralityColor}`}>
                            {viralityLevel}
                          </span>
                          <span className="text-xs text-neutral-500">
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

              {hasMoreArticles && (
                <div className="flex justify-center mt-8">
                  <button
                    onClick={() => setArticleVisibleCount(prev => prev + ITEMS_PER_PAGE)}
                    className="glass-card hover:bg-white/80 rounded-xl px-8 py-3 text-sm font-medium text-neutral-700 hover:text-brand transition-smooth shadow-sm flex items-center gap-2"
                  >
                    Load More
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* Generated Tab */}
      {activeTab === 'generated' && (
        <>
          {/* Search */}
          <div className="glass-card rounded-2xl p-6 mb-6">
            <div className="flex items-center gap-4">
              <div className="flex-1 relative">
                <input
                  type="text"
                  value={runSearch}
                  onChange={(e) => {
                    setRunSearch(e.target.value)
                    setRunVisibleCount(ITEMS_PER_PAGE)
                  }}
                  placeholder="Search generated content..."
                  className="w-full bg-white/60 border border-neutral-200 rounded-xl px-4 py-2.5 pl-10 text-sm focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-smooth"
                />
                <svg className="w-5 h-5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
              </div>
              <div className="text-sm text-neutral-600">
                <span className="font-semibold text-neutral-900">{filteredRuns.length}</span> pieces
              </div>
            </div>
          </div>

          {/* Runs List */}
          {filteredRuns.length === 0 ? (
            <div className="glass-card rounded-2xl p-12 text-center">
              <svg className="w-16 h-16 text-neutral-300 mx-auto mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <h3 className="text-xl font-semibold text-neutral-900 mb-2">No completed content yet</h3>
              <p className="text-neutral-600 mb-6">Start creating content to see your history here</p>
              <Link
                href="/dashboard/create"
                className="inline-flex items-center gap-2 px-6 py-3 bg-brand text-white rounded-xl font-semibold hover:bg-brand/90 transition-colors"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                </svg>
                Create Content
              </Link>
            </div>
          ) : (
            <>
              <div className="space-y-4">
                {visibleRuns.map((run) => {
                  const article = run.news as any
                  const lensVersion = run.lens_versions as any
                  const lens = lensVersion?.lenses
                  const format = run.format_specs as any

                  return (
                    <Link
                      key={run.id}
                      href={`/dashboard/history/${run.id}`}
                      className="block glass-card rounded-2xl shadow-sm card-lift border-glow-hover p-6 group"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex-1 min-w-0">
                          <h3 className="text-lg font-semibold text-neutral-900 mb-2 group-hover:text-brand transition-colors line-clamp-2">
                            {article?.title || 'Untitled Article'}
                          </h3>

                          <div className="flex flex-wrap items-center gap-3 text-sm text-neutral-600">
                            <div className="flex items-center gap-1.5">
                              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                              </svg>
                              <span>{lens?.name || 'Unknown Lens'}</span>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 4v16M17 4v16M3 8h4m10 0h4M3 12h18M3 16h4m10 0h4M4 20h16a1 1 0 001-1V5a1 1 0 00-1-1H4a1 1 0 00-1 1v14a1 1 0 001 1z" />
                              </svg>
                              <span>{format?.spec_name || 'Unknown Format'}</span>
                            </div>

                            {article?.category && (
                              <span className="px-2 py-0.5 bg-neutral-100 text-neutral-700 rounded-lg text-xs font-medium">
                                {article.category}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-col items-end gap-2 flex-shrink-0">
                          <div className="flex items-center gap-2">
                            {(run as any).automation_id && (
                              <span className="px-2 py-0.5 bg-violet-100 text-violet-700 rounded-lg text-xs font-medium">
                                Automated
                              </span>
                            )}
                            <span className="px-3 py-1 bg-emerald-100 text-emerald-700 rounded-full text-xs font-semibold">
                              Completed
                            </span>
                          </div>
                          <span className="text-sm text-neutral-500">
                            {new Date(run.completed_at || run.created_at).toLocaleDateString('en-US', {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            })}
                          </span>
                        </div>
                      </div>
                    </Link>
                  )
                })}
              </div>

              {hasMoreRuns && (
                <div className="flex justify-center mt-8">
                  <button
                    onClick={() => setRunVisibleCount(prev => prev + ITEMS_PER_PAGE)}
                    className="glass-card hover:bg-white/80 rounded-xl px-8 py-3 text-sm font-medium text-neutral-700 hover:text-brand transition-smooth shadow-sm flex items-center gap-2"
                  >
                    Load More
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
