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
  ChevronDown,
  Loader2,
  Calendar,
  Globe,
  TrendingUp,
  Frown,
} from 'lucide-react'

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

export default function ArticlesPage() {
  const [allArticles, setAllArticles] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('all')
  const [selectedRegion, setSelectedRegion] = useState('all')
  const [visibleCount, setVisibleCount] = useState(ARTICLES_PER_PAGE)
  const [showFilters, setShowFilters] = useState(false)

  useEffect(() => {
    fetchArticles()
  }, [])

  const fetchArticles = async () => {
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()

    const { data: articles, error } = await supabase
      .from('news')
      .select('news_id, title, summary, blurb, category, date, created_at, trending_velocity, image_scrape_url, "Geo region", sonar_vs_grok, source_type')
      .or(`source_type.eq.editorial,publisher_id.eq.${user?.id}`)
      .order('date', { ascending: false })
      .limit(200)

    if (!error && articles) {
      setAllArticles(articles)
    }
    setLoading(false)
  }

  const categories = useMemo(() => {
    const cats = new Set(allArticles.map(a => a.category).filter(Boolean))
    return ['all', ...Array.from(cats).sort()]
  }, [allArticles])

  const regions = useMemo(() => {
    const regs = new Set(allArticles.map(a => a['Geo region']).filter(Boolean))
    return ['all', ...Array.from(regs).sort()]
  }, [allArticles])

  const filteredArticles = useMemo(() => {
    return allArticles.filter(article => {
      const matchesSearch = searchQuery === '' ||
        article.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        article.summary?.toLowerCase().includes(searchQuery.toLowerCase())
      const matchesCategory = selectedCategory === 'all' || article.category === selectedCategory
      const matchesRegion = selectedRegion === 'all' || article['Geo region'] === selectedRegion
      return matchesSearch && matchesCategory && matchesRegion
    })
  }, [allArticles, searchQuery, selectedCategory, selectedRegion])

  const visibleArticles = filteredArticles.slice(0, visibleCount)
  const hasMore = visibleCount < filteredArticles.length

  // Reset visible count when filters change
  useEffect(() => {
    setVisibleCount(ARTICLES_PER_PAGE)
  }, [searchQuery, selectedCategory, selectedRegion])

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto">
        <div className="flex items-center justify-center h-64">
          <Loader2 className="w-8 h-8 animate-spin text-primary" />
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-3xl lg:text-4xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground mb-1">
          Browse Sources
        </h1>
        <p className="text-sm text-muted-foreground">
          Select an article to transform into your brand voice
        </p>
      </div>

      {/* Search and Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by title or summary..."
            className="pl-9 bg-card"
          />
        </div>
        <Button
          variant="outline"
          onClick={() => setShowFilters(!showFilters)}
          className="gap-2"
        >
          <Filter className="w-4 h-4" />
          Filters
        </Button>
      </div>

      {showFilters && (
        <div className="rounded-lg border bg-card p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">
                Category
              </label>
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {categories.map(cat => (
                  <option key={cat} value={cat}>
                    {cat === 'all' ? 'All Categories' : cat}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">
                Region
              </label>
              <select
                value={selectedRegion}
                onChange={(e) => setSelectedRegion(e.target.value)}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {regions.map(reg => (
                  <option key={reg} value={reg}>
                    {reg === 'all' ? 'All Regions' : reg}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="mt-3 pt-3 border-t">
            <p className="text-xs text-muted-foreground">
              Showing <span className="font-semibold text-foreground">{filteredArticles.length}</span> of {allArticles.length} articles
            </p>
          </div>
        </div>
      )}

      {/* Articles Grid */}
      {filteredArticles.length === 0 ? (
        <div className="py-16 text-center">
          <Frown className="w-12 h-12 text-muted-foreground/40 mx-auto mb-3" />
          <p className="text-muted-foreground mb-1">No articles found</p>
          <p className="text-xs text-muted-foreground">Try adjusting your search or filters</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {visibleArticles.map((article) => {
              const { level: viralityLevel, variant: viralityVariant } = getViralityBadge(article.trending_velocity)

              return (
                <Link
                  key={article.news_id}
                  href={`/dashboard/articles/${article.news_id}`}
                  className="group flex flex-col rounded-[4px] border bg-card overflow-hidden hover:shadow-xl transition-all duration-300"
                >
                  {/* Image */}
                  <div className="relative aspect-[16/9] bg-muted overflow-hidden">
                    {article.image_scrape_url ? (
                      <Image
                        src={article.image_scrape_url}
                        alt=""
                        fill
                        className="object-cover group-hover:scale-105 transition-transform duration-700"
                        sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <Calendar className="w-8 h-8 text-muted-foreground/40" />
                      </div>
                    )}
                    <div className="absolute top-2 left-2 flex gap-1">
                      {article.source_type === 'user_topic' && (
                        <Badge className="bg-primary/90 backdrop-blur-sm text-white rounded-[16px] text-[10px] font-semibold border-none">
                          AI-synthesized
                        </Badge>
                      )}
                      {article.category && (
                        <Badge variant="secondary" className="bg-card/90 backdrop-blur-sm rounded-[16px] text-foreground text-[10px] font-semibold">
                          {article.category}
                        </Badge>
                      )}
                    </div>
                  </div>

                  {/* Content */}
                  <div className="flex-1 p-4 flex flex-col gap-2">
                    <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground text-lg leading-tight line-clamp-2 group-hover:text-primary transition-colors">
                      {article.title}
                    </h3>
                    {(article.blurb || article.summary) && (
                      <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">
                        {article.blurb || article.summary}
                      </p>
                    )}
                    <div className="flex items-center gap-2 mt-auto pt-2 border-t border-border">
                      <Badge variant={viralityVariant} className="text-[10px]">
                        {viralityLevel}
                      </Badge>
                      <span className="text-[10px] text-muted-foreground">
                        {new Date(article.date || article.created_at).toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                        })}
                      </span>
                      {article['Geo region'] && (
                        <span className="text-[10px] text-muted-foreground ml-auto flex items-center gap-1">
                          <Globe className="w-3 h-3" />
                          {article['Geo region']}
                        </span>
                      )}
                    </div>
                  </div>
                </Link>
              )
            })}
          </div>

          {/* Load More */}
          <div className="flex justify-center py-4">
            {hasMore ? (
              <Button
                variant="outline"
                onClick={() => setVisibleCount(prev => prev + ARTICLES_PER_PAGE)}
                className="gap-2"
              >
                Load More Articles
                <ChevronDown className="w-4 h-4" />
              </Button>
            ) : visibleArticles.length > ARTICLES_PER_PAGE ? (
              <p className="text-sm text-muted-foreground">
                That&apos;s all {filteredArticles.length} articles
              </p>
            ) : null}
          </div>
        </>
      )}
    </div>
  )
}
