'use client'

import { useState, useEffect, useMemo } from 'react'
import { useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import Link from 'next/link'
import Image from 'next/image'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Search,
  Loader2,
  ChevronDown,
  Calendar,
  Globe,
  Lightbulb,
  Zap,
  Clock,
  Plus,
  ArrowRight,
  Bookmark,
  BookmarkX,
} from 'lucide-react'

const ITEMS_PER_PAGE = 9

function getViralityBadge(trendingVelocity: string | null | undefined): { level: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' } {
  if (!trendingVelocity) return { level: 'Low', variant: 'outline' }
  const lower = trendingVelocity.toLowerCase()
  if (lower.includes('high') || lower.includes('explosive'))
    return { level: 'High', variant: 'destructive' }
  if (lower.includes('medium') || lower.includes('moderate'))
    return { level: 'Medium', variant: 'default' }
  return { level: 'Low', variant: 'outline' }
}

export default function LibraryPage() {
  const searchParams = useSearchParams()
  const initialTab = searchParams.get('tab') === 'saved' ? 'saved' : 'generated'

  const [loading, setLoading] = useState(true)

  // Generated (History) state
  const [runs, setRuns] = useState<any[]>([])
  const [runSearch, setRunSearch] = useState('')
  const [runVisibleCount, setRunVisibleCount] = useState(ITEMS_PER_PAGE)

  // Saved Articles state
  const [savedArticles, setSavedArticles] = useState<any[]>([])
  const [savedSearch, setSavedSearch] = useState('')
  const [savedVisibleCount, setSavedVisibleCount] = useState(ITEMS_PER_PAGE)
  const [unsavingId, setUnsavingId] = useState<string | null>(null)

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

    const [runsResult, savedResult] = await Promise.all([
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
        .order('created_at', { ascending: false }),
      fetch('/api/saved-articles').then(r => r.ok ? r.json() : [])
    ])

    if (runsResult.data) setRuns(runsResult.data)
    if (Array.isArray(savedResult)) setSavedArticles(savedResult)
    setLoading(false)
  }

  // Run filters
  const filteredRuns = useMemo(() => {
    return runs.filter(run => {
      const article = run.news as any
      return runSearch === '' ||
        article?.title?.toLowerCase().includes(runSearch.toLowerCase())
    })
  }, [runs, runSearch])

  const visibleRuns = filteredRuns.slice(0, runVisibleCount)
  const hasMoreRuns = runVisibleCount < filteredRuns.length

  // Saved filters
  const filteredSaved = useMemo(() => {
    return savedArticles.filter(saved => {
      const article = saved.news as any
      return savedSearch === '' ||
        article?.title?.toLowerCase().includes(savedSearch.toLowerCase())
    })
  }, [savedArticles, savedSearch])

  const visibleSaved = filteredSaved.slice(0, savedVisibleCount)
  const hasMoreSaved = savedVisibleCount < filteredSaved.length

  const handleUnsave = async (articleId: string) => {
    setUnsavingId(articleId)
    try {
      const res = await fetch(`/api/saved-articles/${articleId}`, { method: 'DELETE' })
      if (res.ok) {
        setSavedArticles(prev => prev.filter(s => (s.news as any)?.news_id !== articleId))
      }
    } finally {
      setUnsavingId(null)
    }
  }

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
          My Library
        </h1>
        <p className="text-sm text-muted-foreground">Your generated content and saved articles</p>
      </div>

      {/* Tabs */}
      <Tabs defaultValue={initialTab} className="space-y-6">
        <TabsList className="bg-card p-1 rounded-lg border grid grid-cols-2 w-full max-w-sm">
          <TabsTrigger
            value="generated"
            className="data-[state=active]:bg-[#FF3C51] data-[state=active]:text-white rounded-md"
          >
            Generated
            <Badge variant="secondary" className="ml-2 h-5 px-1.5 text-[10px] data-[state=active]:bg-white/20 data-[state=active]:text-white">
              {runs.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger
            value="saved"
            className="data-[state=active]:bg-[#FF3C51] data-[state=active]:text-white rounded-md"
          >
            Saved
            <Badge variant="secondary" className="ml-2 h-5 px-1.5 text-[10px]">
              {savedArticles.length}
            </Badge>
          </TabsTrigger>
        </TabsList>

        {/* Generated Tab */}
        <TabsContent value="generated" className="space-y-5">
          {/* Search */}
          <div className="flex items-center gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                value={runSearch}
                onChange={(e) => {
                  setRunSearch(e.target.value)
                  setRunVisibleCount(ITEMS_PER_PAGE)
                }}
                placeholder="Search generated content..."
                className="pl-9"
              />
            </div>
            <p className="text-xs text-muted-foreground whitespace-nowrap">
              <span className="font-semibold text-foreground">{filteredRuns.length}</span> pieces
            </p>
          </div>

          {/* Runs List */}
          {filteredRuns.length === 0 ? (
            <div className="py-16 text-center">
              <Clock className="w-12 h-12 text-muted-foreground/40 mx-auto mb-3" />
              <h3 className="text-lg font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground mb-2">
                No completed content yet
              </h3>
              <p className="text-sm text-muted-foreground mb-6">
                Start creating content to see your history here
              </p>
              <Link href="/dashboard/create">
                <Button className="gap-2 bg-[#FF3C51] hover:bg-[#E7000B]">
                  <Plus className="w-4 h-4" />
                  Create Content
                </Button>
              </Link>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {visibleRuns.map((run) => {
                  const article = run.news as any
                  const lensVersion = run.lens_versions as any
                  const lens = lensVersion?.lenses
                  const format = run.format_specs as any

                  return (
                    <Link
                      key={run.id}
                      href={`/dashboard/history/${run.id}`}
                      className="group flex flex-col rounded-[4px] border bg-card overflow-hidden hover:shadow-xl transition-all duration-300"
                    >
                      {/* Card Header */}
                      <div className="p-4 flex-1 flex flex-col gap-3">
                        <div className="flex items-center justify-between">
                          <Badge variant="secondary" className="gap-1 text-[10px]">
                            <Zap className="w-3 h-3" />
                            {format?.spec_name || 'Unknown Format'}
                          </Badge>
                          <Badge variant="outline" className="text-[10px] text-primary border-primary/20 bg-primary/5 font-semibold">
                            Completed
                          </Badge>
                        </div>

                        <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground text-lg leading-tight line-clamp-2 group-hover:text-primary transition-colors">
                          {article?.title || 'Untitled Article'}
                        </h3>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="secondary" className="gap-1 text-[10px]">
                            <Lightbulb className="w-3 h-3" />
                            {lens?.name || 'Unknown Lens'}
                          </Badge>
                          {article?.category && (
                            <Badge variant="outline" className="text-[10px]">
                              {article.category}
                            </Badge>
                          )}
                          {(run as any).automation_id && (
                            <Badge variant="default" className="text-[10px] bg-violet-500">
                              Automated
                            </Badge>
                          )}
                        </div>
                      </div>

                      {/* Card Footer */}
                      <div className="px-4 py-3 bg-muted/50 border-t flex items-center justify-between">
                        <span className="text-[10px] text-muted-foreground flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {new Date(run.completed_at || run.created_at).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                          })}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
                      </div>
                    </Link>
                  )
                })}
              </div>

              {hasMoreRuns && (
                <div className="flex justify-center py-4">
                  <Button
                    variant="outline"
                    onClick={() => setRunVisibleCount(prev => prev + ITEMS_PER_PAGE)}
                    className="gap-2"
                  >
                    Load More
                    <ChevronDown className="w-4 h-4" />
                  </Button>
                </div>
              )}
            </>
          )}
        </TabsContent>

        {/* Saved Tab */}
        <TabsContent value="saved" className="space-y-5">
          {/* Search */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              value={savedSearch}
              onChange={(e) => {
                setSavedSearch(e.target.value)
                setSavedVisibleCount(ITEMS_PER_PAGE)
              }}
              placeholder="Search saved articles..."
              className="pl-9"
            />
          </div>

          <p className="text-xs text-muted-foreground">
            Showing <span className="font-semibold text-foreground">{filteredSaved.length}</span> saved articles
          </p>

          {filteredSaved.length === 0 ? (
            <div className="py-16 text-center">
              <Bookmark className="w-12 h-12 text-muted-foreground/40 mx-auto mb-3" />
              <h3 className="text-lg font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground mb-2">
                No saved articles yet
              </h3>
              <p className="text-sm text-muted-foreground mb-6">
                Save articles from the Sources page to find them here later
              </p>
              <Link href="/dashboard/articles">
                <Button variant="outline" className="gap-2">
                  Browse Sources
                </Button>
              </Link>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {visibleSaved.map((saved) => {
                  const article = saved.news as any
                  if (!article) return null
                  const { level: viralityLevel, variant: viralityVariant } = getViralityBadge(article.trending_velocity)

                  return (
                    <div
                      key={saved.id}
                      className="group flex flex-col rounded-[4px] border bg-card overflow-hidden hover:shadow-xl transition-all duration-300"
                    >
                      <Link href={`/dashboard/articles/${article.news_id}`}>
                        <div className="relative aspect-[16/9] bg-muted overflow-hidden">
                          {article.image_scrape_url ? (
                            <Image
                              src={article.image_scrape_url}
                              alt=""
                              fill
                              className="object-cover group-hover:scale-105 transition-transform duration-700"
                              sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                              unoptimized
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center">
                              <Calendar className="w-8 h-8 text-muted-foreground/40" />
                            </div>
                          )}
                          {article.category && (
                            <div className="absolute top-2 left-2">
                              <Badge variant="secondary" className="bg-card/90 backdrop-blur-sm text-foreground text-[10px] font-semibold rounded-[16px]">
                                {article.category}
                              </Badge>
                            </div>
                          )}
                        </div>
                      </Link>

                      <div className="flex-1 p-4 flex flex-col gap-2">
                        <Link href={`/dashboard/articles/${article.news_id}`}>
                          <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground text-lg leading-tight line-clamp-2 group-hover:text-primary transition-colors">
                            {article.title}
                          </h3>
                        </Link>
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
                          <button
                            onClick={() => handleUnsave(article.news_id)}
                            disabled={unsavingId === article.news_id}
                            className="ml-auto p-1 text-[#FF3C51] hover:text-[#E7000B] transition-colors disabled:opacity-50"
                            title="Remove from saved"
                          >
                            <BookmarkX className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>

              {hasMoreSaved && (
                <div className="flex justify-center py-4">
                  <Button
                    variant="outline"
                    onClick={() => setSavedVisibleCount(prev => prev + ITEMS_PER_PAGE)}
                    className="gap-2"
                  >
                    Load More
                    <ChevronDown className="w-4 h-4" />
                  </Button>
                </div>
              )}
            </>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
