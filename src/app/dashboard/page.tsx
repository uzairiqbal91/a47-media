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
  SlidersHorizontal,
  ArrowRight,
  ChevronDown,
  Lightbulb,
  X,
  Loader2,
  Calendar,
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
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-foreground">
            Welcome back{displayName ? `, ${displayName}` : ''}
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Browse trending sources and create content with your House Lens
          </p>
        </div>
        <Link
          href="/dashboard/automations"
          className="text-sm font-medium text-primary hover:text-primary/80 transition-colors"
        >
          Schedule &amp; Automate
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

      {/* Search & Filter Bar */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value)
              setVisibleCount(ARTICLES_PER_PAGE)
            }}
            placeholder="Search articles..."
            className="pl-9"
          />
        </div>
        <Button
          variant="outline"
          onClick={() => setShowFilters(!showFilters)}
          className={cn(
            'gap-2',
            activeFilterCount > 0 && 'border-primary text-primary'
          )}
        >
          <SlidersHorizontal className="w-4 h-4" />
          Filters
          {activeFilterCount > 0 && (
            <Badge variant="default" className="ml-1 h-5 px-1.5 text-xs">
              {activeFilterCount}
            </Badge>
          )}
        </Button>
        <Link href="/dashboard/create?search=true">
          <Button variant="outline" className="gap-2 w-full sm:w-auto">
            <Search className="w-4 h-4" />
            Search the Web
          </Button>
        </Link>
      </div>

      {/* Filter Panel */}
      {showFilters && (
        <div className="rounded-lg border bg-card p-4 space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-foreground">
              {filteredArticles.length} of {allArticles.length} articles
            </span>
            {activeFilterCount > 0 && (
              <button
                onClick={clearFilters}
                className="text-xs text-primary hover:text-primary/80 font-medium transition-colors"
              >
                Clear All
              </button>
            )}
          </div>

          {/* Categories */}
          {categories.length > 0 && (
            <div>
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">
                Categories
              </p>
              <div className="flex flex-wrap gap-2">
                {categories.map(cat => (
                  <button
                    key={cat}
                    onClick={() => toggleCategory(cat)}
                    className={cn(
                      'inline-flex items-center px-3 py-1 rounded-full text-xs font-medium transition-colors',
                      selectedCategories.has(cat)
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted text-muted-foreground hover:bg-muted/80'
                    )}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Regions */}
          {regions.length > 0 && (
            <div>
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">
                Regions
              </p>
              <div className="flex flex-wrap gap-2">
                {regions.map(reg => (
                  <button
                    key={reg}
                    onClick={() => toggleRegion(reg)}
                    className={cn(
                      'inline-flex items-center px-3 py-1 rounded-full text-xs font-medium transition-colors',
                      selectedRegions.has(reg)
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted text-muted-foreground hover:bg-muted/80'
                    )}
                  >
                    {reg}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Trending Sources Header */}
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-display font-semibold text-foreground">
          Trending Sources
        </h2>
        <Link
          href="/dashboard/articles"
          className="text-sm text-primary hover:text-primary/80 font-medium transition-colors"
        >
          View all
        </Link>
      </div>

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
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {visibleArticles.map((article) => {
            const { level: viralityLevel, variant: viralityVariant } = getViralityBadge(article.trending_velocity)
            const linkHref = hasLens
              ? `/dashboard/create?article=${article.news_id}`
              : '/dashboard/lens'

            return (
              <Link
                key={article.news_id}
                href={linkHref}
                className="group relative flex flex-col rounded-lg border bg-card overflow-hidden hover:shadow-md transition-shadow"
              >
                {/* Image */}
                <div className="relative aspect-[16/9] bg-muted overflow-hidden">
                  {article.image_scrape_url ? (
                    <Image
                      src={article.image_scrape_url}
                      alt=""
                      fill
                      className="object-cover group-hover:scale-105 transition-transform duration-300"
                      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                      unoptimized
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Calendar className="w-8 h-8 text-muted-foreground/40" />
                    </div>
                  )}

                  {/* Category badge overlay */}
                  {article.category && (
                    <div className="absolute top-2 left-2">
                      <Badge variant="secondary" className="bg-white/90 backdrop-blur-sm text-foreground text-[10px] font-semibold">
                        {article.category}
                      </Badge>
                    </div>
                  )}

                  {/* Quick-create arrow — desktop hover only */}
                  <div className="absolute bottom-2 right-2 opacity-0 translate-x-2 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-200 hidden sm:block">
                    <div className="w-8 h-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow-lg shadow-primary/25">
                      <ArrowRight className="w-4 h-4" />
                    </div>
                  </div>
                </div>

                {/* Content */}
                <div className="flex-1 p-4 flex flex-col gap-2">
                  <h3 className="font-display font-semibold text-foreground text-sm leading-tight line-clamp-2 group-hover:text-primary transition-colors">
                    {article.title}
                  </h3>
                  {article.summary && (
                    <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">
                      {article.summary}
                    </p>
                  )}
                  <div className="flex items-center gap-2 mt-auto pt-2">
                    <Badge variant={viralityVariant} className="text-[10px]">
                      {viralityLevel}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {formatDate(article.date || article.created_at)}
                    </span>
                    {article['Geo region'] && (
                      <span className="text-xs text-muted-foreground ml-auto">
                        {article['Geo region']}
                      </span>
                    )}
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
