'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import Link from 'next/link'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { DashboardArticleCard } from '@/components/dashboard/DashboardArticleCard'
import { OnboardingChecklist } from '@/components/dashboard/OnboardingChecklist'
import { splitInterests, sanitizeInterestForFilter, isInterestMatch } from './interest-utils'
import { useNewsSearch, type SearchScope } from '@/hooks/useNewsSearch'
import type { WizardArticle } from '@/types/wizard'
import {
  Search,
  Filter,
  ChevronRight,
  ChevronDown,
  X,
  Loader2,
  Calendar,
  Sparkles,
  Settings,
} from 'lucide-react'

const ARTICLES_PER_PAGE = 9

export default function DashboardPage() {
  const [user, setUser] = useState<{ user_metadata?: { display_name?: string; full_name?: string }; email?: string } | null>(null)
  const [hasLens, setHasLens] = useState(false)
  const [hasCompletedRun, setHasCompletedRun] = useState(false)
  const [allArticles, setAllArticles] = useState<WizardArticle[]>([])
  const [matchedArticles, setMatchedArticles] = useState<WizardArticle[]>([])
  const [userInterests, setUserInterests] = useState<string[]>([])
  const [loading, setLoading] = useState(true)

  // Search & filter state
  const [searchQuery, setSearchQuery] = useState('')
  const [searchScope, setSearchScope] = useState<SearchScope>(7)
  const [selectedCategories, setSelectedCategories] = useState<Set<string>>(new Set())
  const [selectedRegions, setSelectedRegions] = useState<Set<string>>(new Set())
  const [showFilters, setShowFilters] = useState(false)
  const [visibleCount, setVisibleCount] = useState(ARTICLES_PER_PAGE)

  // Server-side search (Postgres FTS over news).
  const search = useNewsSearch(searchQuery, searchScope)
  const isSearching = searchQuery.trim().length >= 2

  // New queries always start in the 7-day window.
  useEffect(() => {
    setSearchScope(7)
    setVisibleCount(ARTICLES_PER_PAGE)
  }, [searchQuery])

  useEffect(() => {
    fetchData()
  }, [])

  const fetchData = async () => {
    const supabase = createClient()
    const { data: { user: currentUser } } = await supabase.auth.getUser()
    setUser(currentUser)

    if (currentUser) {
      const selectCols = 'news_id, title, summary, category, date, created_at, trending_velocity, image_scrape_url, "Geo region", sonar_vs_grok, topic_tags'

      // Fetch publisher interests in parallel with other queries
      const [publisherResult, lensResult, runsResult, articlesResult] = await Promise.all([
        supabase
          .from('publishers')
          .select('interests')
          .eq('id', currentUser.id)
          .single(),
        supabase
          .from('lenses')
          .select('*', { count: 'exact', head: true })
          .eq('publisher_id', currentUser.id)
          .is('archived_at', null),
        supabase
          .from('runs')
          .select('*', { count: 'exact', head: true })
          .eq('publisher_id', currentUser.id)
          .eq('status', 'completed'),
        supabase
          .from('news')
          .select(selectCols)
          .eq('source_type', 'editorial')
          .order('date', { ascending: false })
          .limit(100),
      ])

      if (publisherResult.error) console.error('[dashboard] Publisher fetch error:', publisherResult.error.message)
      if (articlesResult.error) console.error('[dashboard] Articles fetch error:', articlesResult.error.message)

      const interests: string[] = publisherResult.data?.interests || []
      setUserInterests(interests)
      setHasLens((lensResult.count || 0) > 0)
      setHasCompletedRun((runsResult.count || 0) > 0)
      if (articlesResult.data) setAllArticles(articlesResult.data)

      // Build and execute matched articles query if user has interests
      if (interests.length > 0) {
        const { mappedCategories, customInterests, presetInterests } = splitInterests(interests)
        const allInterestsLower = [...presetInterests, ...customInterests]
          .map(i => sanitizeInterestForFilter(i.toLowerCase()))
          .filter(i => i.length > 0)

        const orParts: string[] = []
        if (mappedCategories.length > 0) {
          orParts.push(`category.in.(${mappedCategories.join(',')})`)
        }
        if (allInterestsLower.length > 0) {
          orParts.push(`topic_tags.ov.{${allInterestsLower.join(',')}}`)
        }

        if (orParts.length > 0) {
          const matchedResult = await supabase
            .from('news')
            .select(selectCols)
            .eq('source_type', 'editorial')
            .or(orParts.join(','))
            .order('date', { ascending: false })
            .limit(50)

          if (matchedResult.error) console.error('[dashboard] Matched articles fetch error:', matchedResult.error.message)
          if (matchedResult.data) setMatchedArticles(matchedResult.data)
        }
      }
    }

    setLoading(false)
  }

  // Compute "For You" and "More Stories" tiers.
  // When searching: partition the ranked server results by interest match,
  // preserving server order (rank DESC, date DESC) within each tier.
  // When browsing: use matched/unmatched from the feed fetch as before.
  const { forYouArticles, moreStoriesArticles } = useMemo(() => {
    if (isSearching) {
      const results = search.results ?? []
      if (userInterests.length === 0) {
        return { forYouArticles: [], moreStoriesArticles: results }
      }
      const forYou = results.filter((a) => isInterestMatch(a, userInterests))
      const forYouIds = new Set(forYou.map((a) => a.news_id))
      const more = results.filter((a) => !forYouIds.has(a.news_id))
      return { forYouArticles: forYou, moreStoriesArticles: more }
    }

    if (userInterests.length === 0 || matchedArticles.length === 0) {
      return { forYouArticles: [], moreStoriesArticles: allArticles }
    }
    const matchedIds = new Set(matchedArticles.map((a) => a.news_id))
    const moreStories = allArticles.filter((a) => !matchedIds.has(a.news_id))
    return { forYouArticles: matchedArticles, moreStoriesArticles: moreStories }
  }, [isSearching, search.results, matchedArticles, allArticles, userInterests])

  // Combine for filtering and pagination
  const combinedArticles = useMemo(() => {
    return [...forYouArticles, ...moreStoriesArticles]
  }, [forYouArticles, moreStoriesArticles])

  // Extract unique categories and regions for filters
  const categories = useMemo(() => {
    const cats = new Set(combinedArticles.map(a => a.category).filter(Boolean) as string[])
    return Array.from(cats).sort()
  }, [combinedArticles])

  const regions = useMemo(() => {
    const regs = new Set(combinedArticles.map(a => a['Geo region']).filter(Boolean) as string[])
    return Array.from(regs).sort()
  }, [combinedArticles])

  // Shared filter predicate for both tiers.
  // Search is handled server-side when active; filters apply on top.
  const filterArticle = useCallback((article: WizardArticle) => {
    const matchesCategory = selectedCategories.size === 0 ||
      (article.category && selectedCategories.has(article.category))
    const matchesRegion = selectedRegions.size === 0 ||
      (article['Geo region'] && selectedRegions.has(article['Geo region']))
    return matchesCategory && matchesRegion
  }, [selectedCategories, selectedRegions])

  const filteredForYou = useMemo(() => {
    return forYouArticles.filter(filterArticle)
  }, [forYouArticles, filterArticle])

  const filteredMoreStories = useMemo(() => {
    return moreStoriesArticles.filter(filterArticle)
  }, [moreStoriesArticles, filterArticle])

  const allFilteredArticles = useMemo(() => {
    return [...filteredForYou, ...filteredMoreStories]
  }, [filteredForYou, filteredMoreStories])

  const visibleArticles = allFilteredArticles.slice(0, visibleCount)
  const hasMore = visibleCount < allFilteredArticles.length
  const activeFilterCount = selectedCategories.size + selectedRegions.size

  // Determine how many "For You" articles are visible in the current page
  const visibleForYouCount = Math.min(filteredForYou.length, visibleCount)
  const visibleMoreStoriesStart = filteredForYou.length
  const showForYouSection = userInterests.length > 0 && filteredForYou.length > 0
  const showZeroMatchMessage = userInterests.length > 0 && matchedArticles.length === 0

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

  const displayName = user?.user_metadata?.display_name || user?.user_metadata?.full_name || user?.email?.split('@')[0] || ''

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Welcome Section */}
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl lg:text-4xl font-display font-bold text-foreground">
            Welcome back{displayName ? `, ${displayName}` : ''}
          </h1>
          <p className="text-muted-foreground font-sans">
            Here&apos;s what&apos;s happening with your content today
          </p>
        </div>
        <Link
          href="/dashboard/automations"
          className="flex items-center gap-2 text-sm font-sans font-medium text-muted-foreground hover:text-foreground transition-colors shrink-0"
        >
          <Calendar className="w-4 h-4" />
          <span className="hidden sm:inline">Schedule &amp; Automate</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {/* Onboarding Checklist */}
      <OnboardingChecklist hasLens={hasLens} hasCompletedRun={hasCompletedRun} />

      {/* No Interests Banner */}
      {userInterests.length === 0 && (
        <div className="flex items-center gap-3 px-4 py-3 bg-primary/5 border border-primary/20 rounded-lg">
          <Sparkles className="w-4 h-4 text-primary shrink-0" />
          <p className="text-sm font-sans text-foreground">
            Personalize your feed by setting your interests in{' '}
            <Link href="/dashboard/settings" className="text-primary hover:underline font-medium inline-flex items-center gap-1">
              <Settings className="w-3.5 h-3.5" />
              Settings
            </Link>
          </p>
        </div>
      )}

      {/* Zero Matches Message */}
      {showZeroMatchMessage && (
        <div className="flex items-center gap-3 px-4 py-3 bg-muted/50 border border-border rounded-lg">
          <Sparkles className="w-4 h-4 text-muted-foreground shrink-0" />
          <p className="text-sm font-sans text-muted-foreground">
            We&apos;re still learning your interests — check back soon for personalized recommendations.
          </p>
        </div>
      )}

      {/* Trending Sources Header + Search */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-1 w-8 bg-primary rounded-full" />
          <h2 className="text-2xl font-display font-bold text-foreground">
            Trending Sources
            <span className="ml-2 text-sm font-normal text-muted-foreground font-sans">
              ({allFilteredArticles.length} articles)
            </span>
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          <div className="relative flex-1 md:w-64">
            {search.loading ? (
              <Loader2 className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-primary animate-spin" />
            ) : (
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            )}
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
                showFilters && 'bg-primary/10 border-primary text-primary'
              )}
            >
              <Filter className="h-4 w-4 mr-2" />
              Filter
              {activeFilterCount > 0 && (
                <span className="ml-1.5 bg-primary text-white text-[10px] font-bold rounded-full h-4 w-4 flex items-center justify-center">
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
                    <h3 className="text-sm font-display font-bold text-foreground">Filter Articles</h3>
                    <div className="flex items-center gap-2">
                      {activeFilterCount > 0 && (
                        <button className="text-[11px] font-sans font-semibold text-primary hover:underline" onClick={clearFilters}>
                          Clear All
                        </button>
                      )}
                      <button onClick={() => setShowFilters(false)} className="text-muted-foreground hover:text-foreground p-0.5 rounded transition-colors">
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="flex divide-x divide-border overflow-x-auto">
                    {/* Categories */}
                    {categories.length > 0 && (
                      <div className="flex-1 p-3 min-w-[160px]">
                        <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider mb-2">Categories</p>
                        <div className="flex flex-col gap-1 max-h-52 overflow-y-auto pr-1">
                          {categories.map(cat => {
                            const isActive = selectedCategories.has(cat)
                            const count = combinedArticles.filter(a => a.category === cat).length
                            return (
                              <button
                                key={cat}
                                className={cn(
                                  'flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-left text-xs transition-colors',
                                  isActive ? 'bg-primary/10 text-primary font-semibold' : 'text-foreground hover:bg-muted'
                                )}
                                onClick={() => toggleCategory(cat)}
                              >
                                <span className="truncate">{cat}</span>
                                <span className={cn('text-[10px] tabular-nums', isActive ? 'text-primary/70' : 'text-muted-foreground')}>{count}</span>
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
                            const count = combinedArticles.filter(a => a['Geo region'] === reg).length
                            return (
                              <button
                                key={reg}
                                className={cn(
                                  'flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-left text-xs transition-colors',
                                  isActive ? 'bg-primary/10 text-primary font-semibold' : 'text-foreground hover:bg-muted'
                                )}
                                onClick={() => toggleRegion(reg)}
                              >
                                <span className="truncate">{reg}</span>
                                <span className={cn('text-[10px] tabular-nums', isActive ? 'text-primary/70' : 'text-muted-foreground')}>{count}</span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="px-4 py-2.5 border-t border-border bg-muted/30 rounded-b-lg">
                    <p className="text-[11px] text-muted-foreground font-sans">
                      Showing <span className="font-semibold text-foreground">{allFilteredArticles.length}</span> of {combinedArticles.length} articles
                    </p>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Article Grid — Two-Tier Feed */}
      {isSearching && search.results === null && search.loading ? (
        <div className="py-16 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
        </div>
      ) : allFilteredArticles.length === 0 ? (
        <div className="py-16 text-center space-y-3">
          {isSearching && search.error ? (
            <p className="text-muted-foreground text-sm font-sans">Search failed. Please try again.</p>
          ) : isSearching && search.scope === 7 ? (
            <>
              <p className="text-muted-foreground text-sm font-sans">
                No results in the last 7 days.
              </p>
              <Button
                variant="outline"
                onClick={() => {
                  setSearchScope(30)
                  setVisibleCount(ARTICLES_PER_PAGE)
                }}
              >
                Search last 30 days
              </Button>
            </>
          ) : (
            <p className="text-muted-foreground text-sm font-sans">No articles found</p>
          )}
          {!isSearching && activeFilterCount > 0 && (
            <button
              onClick={clearFilters}
              className="text-sm text-primary hover:text-primary/80 font-medium mt-2 transition-colors"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-8">
          {/* For You Section */}
          {showForYouSection && visibleForYouCount > 0 && (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <Sparkles className="w-4 h-4 text-primary" />
                <h3 className="text-lg font-display font-bold text-foreground">For You</h3>
                <div className="flex flex-wrap gap-1.5">
                  {userInterests.slice(0, 5).map(interest => (
                    <span
                      key={interest}
                      className="px-2 py-0.5 text-[10px] font-sans font-medium bg-primary/10 text-primary rounded-full"
                    >
                      {interest}
                    </span>
                  ))}
                  {userInterests.length > 5 && (
                    <span className="px-2 py-0.5 text-[10px] font-sans font-medium text-muted-foreground">
                      +{userInterests.length - 5} more
                    </span>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 md:gap-6">
                {visibleArticles.slice(0, visibleForYouCount).map((article) => (
                  <DashboardArticleCard key={article.news_id} article={article} />
                ))}
              </div>
            </div>
          )}

          {/* More Stories Section */}
          {visibleCount > visibleMoreStoriesStart && filteredMoreStories.length > 0 && (
            <div className="space-y-4">
              {showForYouSection && (
                <div className="flex items-center gap-3">
                  <div className="h-px flex-1 bg-border" />
                  <h3 className="text-sm font-sans font-medium text-muted-foreground">More Stories</h3>
                  <div className="h-px flex-1 bg-border" />
                </div>
              )}
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 md:gap-6">
                {visibleArticles.slice(Math.max(visibleForYouCount, 0)).map((article) => (
                  <DashboardArticleCard key={article.news_id} article={article} />
                ))}
              </div>
            </div>
          )}

          {/* No For You section — just flat grid */}
          {!showForYouSection && (
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 md:gap-6">
              {visibleArticles.map((article) => (
                <DashboardArticleCard key={article.news_id} article={article} />
              ))}
            </div>
          )}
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
        ) : allFilteredArticles.length > ARTICLES_PER_PAGE ? (
          <p className="text-sm text-muted-foreground font-sans">
            That&apos;s all {allFilteredArticles.length} articles
          </p>
        ) : null}
      </div>
    </div>
  )
}
