'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import Link from 'next/link'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { DashboardArticleCard } from '@/components/dashboard/DashboardArticleCard'
import {
  Search,
  Filter,
  ChevronRight,
  ChevronDown,
  Lightbulb,
  X,
  Loader2,
  Calendar,
  Check,
} from 'lucide-react'

interface Article {
  news_id: string
  title: string
  summary?: string
  category?: string
  date?: string
  created_at?: string
  trending_velocity?: string
  image_scrape_url?: string
  'Geo region'?: string
  sonar_vs_grok?: string
}

const ARTICLES_PER_PAGE = 9

export default function DashboardPage() {
  const [user, setUser] = useState<{ user_metadata?: { display_name?: string }; email?: string } | null>(null)
  const [hasLens, setHasLens] = useState(false)
  const [allArticles, setAllArticles] = useState<Article[]>([])
  const [loading, setLoading] = useState(true)

  // Search & filter state
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedCategories, setSelectedCategories] = useState<Set<string>>(new Set())
  const [selectedRegions, setSelectedRegions] = useState<Set<string>>(new Set())
  const [selectedSources, setSelectedSources] = useState<Set<string>>(new Set(['Trending', 'Recent']))
  const [showFilters, setShowFilters] = useState(false)
  const [visibleCount, setVisibleCount] = useState(ARTICLES_PER_PAGE)

  useEffect(() => {
    fetchData()
  }, [])

  const fetchData = async () => {
    const supabase = createClient()
    const { data: { user: currentUser } } = await supabase.auth.getUser()
    setUser(currentUser)

    if (currentUser) {
      const [lensResult, articlesResult] = await Promise.all([
        supabase
          .from('lenses')
          .select('*', { count: 'exact', head: true })
          .eq('publisher_id', currentUser.id),
        supabase
          .from('news')
          .select('news_id, title, summary, category, date, created_at, trending_velocity, image_scrape_url, "Geo region", sonar_vs_grok')
          .eq('source_type', 'editorial')
          .order('date', { ascending: false })
          .limit(50),
      ])

      setHasLens((lensResult.count || 0) > 0)
      if (articlesResult.data) setAllArticles(articlesResult.data)
    }

    setLoading(false)
  }

  // Extract unique categories and regions for filters
  const categories = useMemo(() => {
    const cats = new Set(allArticles.map(a => a.category).filter(Boolean) as string[])
    return Array.from(cats).sort()
  }, [allArticles])

  const regions = useMemo(() => {
    const regs = new Set(allArticles.map(a => a['Geo region']).filter(Boolean) as string[])
    return Array.from(regs).sort()
  }, [allArticles])

  // Filter articles
  const filteredArticles = useMemo(() => {
    return allArticles.filter(article => {
      const matchesSearch = searchQuery === '' ||
        article.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        article.summary?.toLowerCase().includes(searchQuery.toLowerCase())
      const matchesCategory = selectedCategories.size === 0 ||
        (article.category && selectedCategories.has(article.category))
      const matchesRegion = selectedRegions.size === 0 ||
        (article['Geo region'] && selectedRegions.has(article['Geo region']))
      return matchesSearch && matchesCategory && matchesRegion
    })
  }, [allArticles, searchQuery, selectedCategories, selectedRegions])

  const visibleArticles = filteredArticles.slice(0, visibleCount)
  const hasMore = visibleCount < filteredArticles.length
  const activeFilterCount = selectedCategories.size + selectedRegions.size + selectedSources.size

  const toggleCategory = useCallback((cat: string) => {
    setSelectedCategories(prev => {
      const next = new Set(prev)
      if (next.has(cat)) next.delete(cat)
      else next.add(cat)
      return next
    })
    setVisibleCount(ARTICLES_PER_PAGE)
  }, [])

  const toggleRegion = useCallback((reg: string) => {
    setSelectedRegions(prev => {
      const next = new Set(prev)
      if (next.has(reg)) next.delete(reg)
      else next.add(reg)
      return next
    })
    setVisibleCount(ARTICLES_PER_PAGE)
  }, [])

  const toggleSource = useCallback((src: string) => {
    setSelectedSources(prev => {
      const next = new Set(prev)
      if (next.has(src)) next.delete(src)
      else next.add(src)
      return next
    })
    setVisibleCount(ARTICLES_PER_PAGE)
  }, [])

  const clearFilters = useCallback(() => {
    setSelectedCategories(new Set())
    setSelectedRegions(new Set())
    setSelectedSources(new Set(['Trending', 'Recent']))
    setVisibleCount(ARTICLES_PER_PAGE)
  }, [])

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto">
        <div className="flex items-center justify-center h-64">
          <Loader2 className="w-8 h-8 animate-spin text-primary" />
        </div>
      </div>
    )
  }

  const displayName = user?.user_metadata?.display_name || user?.email?.split('@')[0] || ''

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Welcome Section */}
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl lg:text-4xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground">
            Welcome back{displayName ? `, ${displayName}` : ''}
          </h1>
          <p className="text-muted-foreground font-['Montserrat',sans-serif]">
            Here&apos;s what&apos;s happening with your content today
          </p>
        </div>
        <Link
          href="/dashboard/automations"
          className="flex items-center gap-2 text-sm font-['Montserrat',sans-serif] font-medium text-muted-foreground hover:text-foreground transition-colors shrink-0"
        >
          <Calendar className="w-4 h-4" />
          <span className="hidden sm:inline">Schedule &amp; Automate</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {/* No Lens Prompt */}
      {!hasLens && (
        <div className="rounded-lg border border-primary/20 bg-primary/5 p-5">
          <div className="flex items-start gap-4">
            <div className="w-10 h-10 bg-primary/10 rounded-lg flex items-center justify-center flex-shrink-0">
              <Lightbulb className="w-5 h-5 text-primary" />
            </div>
            <div className="flex-1">
              <h3 className="text-base font-display font-semibold text-foreground mb-1">
                Create your House Lens first
              </h3>
              <p className="text-sm text-muted-foreground mb-4">
                Define your brand voice and editorial perspective to start transforming content.
              </p>
              <Link href="/dashboard/lens">
                <Button size="sm">Create Your Lens</Button>
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Trending Sources Header + Search */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-1 w-8 bg-[#FF3C51] rounded-full" />
          <h2 className="text-2xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground">
            Trending Sources
            <span className="ml-2 text-sm font-normal text-muted-foreground font-['Montserrat',sans-serif]">
              ({allArticles.length} articles)
            </span>
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          <div className="relative flex-1 md:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value)
                setVisibleCount(ARTICLES_PER_PAGE)
              }}
              placeholder="Search topics..."
              className="pl-9 bg-card"
            />
          </div>

          {/* Filter Button + Dropdown */}
          <div className="relative">
            <Button
              variant="outline"
              onClick={() => setShowFilters(!showFilters)}
              className={cn(
                'text-muted-foreground border-border',
                showFilters && 'bg-[#FF3C51]/10 border-[#FF3C51] text-[#FF3C51]'
              )}
            >
              <Filter className="h-4 w-4 mr-2" />
              Filter
              {activeFilterCount > 0 && (
                <span className="ml-1.5 bg-[#FF3C51] text-white text-[10px] font-bold rounded-full h-4 w-4 flex items-center justify-center">
                  {activeFilterCount}
                </span>
              )}
            </Button>

            {/* Filter Dropdown Overlay */}
            {showFilters && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowFilters(false)} />
                <div className="absolute right-0 top-full mt-2 z-50 bg-card border border-border rounded-lg shadow-xl animate-in fade-in slide-in-from-top-2 duration-200 min-w-[480px] md:min-w-[560px]">
                  <div className="flex items-center justify-between px-4 pt-3 pb-2 border-b border-border">
                    <h3 className="text-sm font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground">Filter Articles</h3>
                    <div className="flex items-center gap-2">
                      {activeFilterCount > 0 && (
                        <button className="text-[11px] font-['Montserrat',sans-serif] font-semibold text-[#FF3C51] hover:underline" onClick={clearFilters}>
                          Clear All
                        </button>
                      )}
                      <button onClick={() => setShowFilters(false)} className="text-muted-foreground hover:text-foreground p-0.5 rounded transition-colors">
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="flex divide-x divide-border overflow-x-auto">
                    {/* Source Types */}
                    <div className="flex-1 p-3 min-w-[140px]">
                      <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider mb-2">Source Types</p>
                      <div className="flex flex-col gap-1">
                        {['Trending', 'Recent', 'Archives'].map(type => {
                          const isActive = selectedSources.has(type)
                          return (
                            <button
                              key={type}
                              className={cn(
                                'flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-left text-xs transition-colors',
                                isActive ? 'bg-[#FF3C51]/10 text-[#FF3C51] font-semibold' : 'text-foreground hover:bg-muted'
                              )}
                              onClick={() => toggleSource(type)}
                            >
                              <span className="truncate">{type}</span>
                              {isActive && <Check className="h-3 w-3 text-[#FF3C51]/70" />}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {/* Categories */}
                    {categories.length > 0 && (
                      <div className="flex-1 p-3 min-w-[160px]">
                        <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider mb-2">Categories</p>
                        <div className="flex flex-col gap-1 max-h-52 overflow-y-auto pr-1">
                          {categories.map(cat => {
                            const isActive = selectedCategories.has(cat)
                            const count = allArticles.filter(a => a.category === cat).length
                            return (
                              <button
                                key={cat}
                                className={cn(
                                  'flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-left text-xs transition-colors',
                                  isActive ? 'bg-[#FF3C51]/10 text-[#FF3C51] font-semibold' : 'text-foreground hover:bg-muted'
                                )}
                                onClick={() => toggleCategory(cat)}
                              >
                                <span className="truncate">{cat}</span>
                                <span className={cn('text-[10px] tabular-nums', isActive ? 'text-[#FF3C51]/70' : 'text-muted-foreground')}>{count}</span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}

                    {/* Regions */}
                    {regions.length > 0 && (
                      <div className="flex-1 p-3 min-w-[140px]">
                        <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider mb-2">Regions</p>
                        <div className="flex flex-col gap-1 max-h-52 overflow-y-auto pr-1">
                          {regions.map(reg => {
                            const isActive = selectedRegions.has(reg)
                            const count = allArticles.filter(a => a['Geo region'] === reg).length
                            return (
                              <button
                                key={reg}
                                className={cn(
                                  'flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-left text-xs transition-colors',
                                  isActive ? 'bg-[#FF3C51]/10 text-[#FF3C51] font-semibold' : 'text-foreground hover:bg-muted'
                                )}
                                onClick={() => toggleRegion(reg)}
                              >
                                <span className="truncate">{reg}</span>
                                <span className={cn('text-[10px] tabular-nums', isActive ? 'text-[#FF3C51]/70' : 'text-muted-foreground')}>{count}</span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="px-4 py-2.5 border-t border-border bg-muted/30 rounded-b-lg">
                    <p className="text-[11px] text-muted-foreground font-['Montserrat',sans-serif]">
                      Showing <span className="font-semibold text-foreground">{filteredArticles.length}</span> of {allArticles.length} articles
                    </p>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Article Grid */}
      {filteredArticles.length === 0 ? (
        <div className="py-16 text-center">
          <p className="text-muted-foreground text-sm font-['Montserrat',sans-serif]">No articles found</p>
          {activeFilterCount > 0 && (
            <button
              onClick={clearFilters}
              className="text-sm text-primary hover:text-primary/80 font-medium mt-2 transition-colors"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 md:gap-6">
          {visibleArticles.map((article) => (
            <DashboardArticleCard key={article.news_id} article={article} />
          ))}
        </div>
      )}

      {/* Load More */}
      <div className="flex justify-center py-4">
        {hasMore ? (
          <Button
            variant="outline"
            onClick={() => setVisibleCount(prev => prev + ARTICLES_PER_PAGE)}
            className="gap-2 px-8 border-border text-muted-foreground hover:border-primary"
          >
            Load More
            <ChevronDown className="w-4 h-4" />
          </Button>
        ) : filteredArticles.length > ARTICLES_PER_PAGE ? (
          <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
            That&apos;s all {filteredArticles.length} articles
          </p>
        ) : null}
      </div>
    </div>
  )
}
