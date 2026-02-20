'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import Link from 'next/link'
import Image from 'next/image'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import {
  Search,
  Filter,
  ChevronRight,
  ChevronDown,
  Lightbulb,
  X,
  Loader2,
  Calendar,
  Clock,
  ShieldCheck,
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

function getViralityBadge(trendingVelocity: string | null | undefined): { level: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' } {
  if (!trendingVelocity) return { level: 'Low', variant: 'outline' }
  const lower = trendingVelocity.toLowerCase()
  if (lower.includes('high') || lower.includes('explosive'))
    return { level: 'High', variant: 'destructive' }
  if (lower.includes('medium') || lower.includes('moderate'))
    return { level: 'Medium', variant: 'default' }
  return { level: 'Low', variant: 'outline' }
}

function formatDate(dateStr: string | undefined): string {
  if (!dateStr) return ''
  return new Date(dateStr).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })
}

export default function DashboardPage() {
  const [user, setUser] = useState<{ user_metadata?: { display_name?: string }; email?: string } | null>(null)
  const [hasLens, setHasLens] = useState(false)
  const [allArticles, setAllArticles] = useState<Article[]>([])
  const [loading, setLoading] = useState(true)

  // Search & filter state
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedCategories, setSelectedCategories] = useState<Set<string>>(new Set())
  const [selectedRegions, setSelectedRegions] = useState<Set<string>>(new Set())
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
          .select('*')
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
  const activeFilterCount = selectedCategories.size + selectedRegions.size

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

  const clearFilters = useCallback(() => {
    setSelectedCategories(new Set())
    setSelectedRegions(new Set())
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
          <p className="text-muted-foreground">
            Here&apos;s what&apos;s happening with your content today
          </p>
        </div>
        <Link
          href="/dashboard/automations"
          className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors shrink-0"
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
            <span className="ml-2 text-sm font-normal text-muted-foreground">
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

          {/* Filter Button */}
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
          </div>
        </div>
      </div>

      {/* Filter Panel — multi-column dropdown */}
      {showFilters && (
        <div className="rounded-lg border bg-card shadow-xl">
          <div className="flex items-center justify-between px-4 pt-3 pb-2 border-b border-border">
            <h3 className="text-sm font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground">Filter Articles</h3>
            <div className="flex items-center gap-2">
              {activeFilterCount > 0 && (
                <button className="text-[11px] font-semibold text-[#FF3C51] hover:underline" onClick={clearFilters}>
                  Clear All
                </button>
              )}
              <button onClick={() => setShowFilters(false)} className="text-muted-foreground hover:text-foreground p-0.5 rounded transition-colors">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex divide-x divide-border overflow-x-auto">
            {/* Categories Column */}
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

            {/* Regions Column */}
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
            <p className="text-[11px] text-muted-foreground">
              Showing <span className="font-semibold text-foreground">{filteredArticles.length}</span> of {allArticles.length} articles
            </p>
          </div>
        </div>
      )}

      {/* Article Grid */}
      {filteredArticles.length === 0 ? (
        <div className="py-16 text-center">
          <p className="text-muted-foreground text-sm">No articles found</p>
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
          {visibleArticles.map((article) => {
            const { level: viralityLevel, variant: viralityVariant } = getViralityBadge(article.trending_velocity)
            const linkHref = hasLens
              ? `/dashboard/create?article=${article.news_id}`
              : '/dashboard/lens'

            return (
              <Link
                key={article.news_id}
                href={linkHref}
                className="group relative flex flex-col rounded-[4px] border border-border bg-card overflow-hidden shadow-sm hover:shadow-xl transition-all duration-300 h-full"
              >
                {/* Quick-create — slide in from right */}
                <div className="absolute right-3 top-1/2 -translate-y-1/2 z-30 opacity-0 translate-x-4 pointer-events-none group-hover:pointer-events-auto group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-300 ease-out hidden md:flex">
                  <div className="bg-[#FF3C51] hover:bg-[#d92b3e] text-white h-9 w-9 rounded-full flex items-center justify-center shadow-lg transition-transform hover:scale-105">
                    <ChevronRight className="h-5 w-5" />
                  </div>
                </div>

                {/* Image */}
                <div className="relative aspect-video overflow-hidden bg-muted flex-shrink-0">
                  {article.image_scrape_url ? (
                    <Image
                      src={article.image_scrape_url}
                      alt=""
                      fill
                      className="object-cover transition-transform duration-700 group-hover:scale-105"
                      sizes="(max-width: 640px) 50vw, (max-width: 1024px) 50vw, 33vw"
                      unoptimized
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Calendar className="w-8 h-8 text-muted-foreground/40" />
                    </div>
                  )}

                  {/* Category badge */}
                  {article.category && (
                    <div className="absolute top-2 left-2 z-10">
                      <div className="bg-card/90 backdrop-blur-sm border border-border px-2 py-0.5 rounded-[16px] shadow-sm">
                        <p className="text-[10px] font-medium text-card-foreground">{article.category}</p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Content */}
                <div className="p-4 flex flex-col gap-3 flex-grow bg-card group-hover:bg-card/95 transition-colors">
                  <div className="space-y-2 flex-grow">
                    <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-lg leading-tight text-foreground group-hover:text-primary transition-colors line-clamp-3">
                      {article.title}
                    </h3>
                    {article.summary && (
                      <p className="font-['Montserrat',sans-serif] font-medium text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                        {article.summary}
                      </p>
                    )}
                  </div>

                  {/* Meta Row */}
                  <div className="pt-2 mt-auto border-t border-border flex items-center justify-between">
                    <p className="text-[10px] text-muted-foreground flex items-center gap-1.5">
                      <Clock className="w-3 h-3" />
                      {formatDate(article.date || article.created_at)}
                    </p>
                    <div className="flex items-center gap-2">
                      {article['Geo region'] && (
                        <span className="text-[10px] text-muted-foreground">{article['Geo region']}</span>
                      )}
                      {article.sonar_vs_grok && (
                        <span className="text-[10px] font-bold flex items-center gap-1 text-emerald-600">
                          <ShieldCheck className="w-3 h-3" />
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </Link>
            )
          })}
        </div>
      )}

      {/* Load More / End State */}
      <div className="flex justify-center py-4">
        {hasMore ? (
          <Button
            variant="outline"
            onClick={() => setVisibleCount(prev => prev + ARTICLES_PER_PAGE)}
            className="gap-2"
          >
            Load More
            <ChevronDown className="w-4 h-4" />
          </Button>
        ) : filteredArticles.length > ARTICLES_PER_PAGE ? (
          <p className="text-sm text-muted-foreground">
            That&apos;s all {filteredArticles.length} articles
          </p>
        ) : null}
      </div>
    </div>
  )
}
