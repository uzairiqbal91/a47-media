'use client'

import { useState, useEffect, useMemo } from 'react'
import { useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import Link from 'next/link'
import Image from 'next/image'
import { cn } from '@/lib/utils'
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
  Film,
  Zap,
  Clock,
  Plus,
  ArrowRight,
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
  const initialTab = searchParams.get('tab') === 'generated' ? 'generated' : 'sources'

  const [loading, setLoading] = useState(true)

  // Sources (Articles) state
  const [articles, setArticles] = useState<any[]>([])
  const [articleSearch, setArticleSearch] = useState('')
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
  const filteredArticles = useMemo(() => {
    return articles.filter(article => {
      return articleSearch === '' ||
        article.title?.toLowerCase().includes(articleSearch.toLowerCase()) ||
        article.summary?.toLowerCase().includes(articleSearch.toLowerCase())
    })
  }, [articles, articleSearch])

  const visibleArticles = filteredArticles.slice(0, articleVisibleCount)
  const hasMoreArticles = articleVisibleCount < filteredArticles.length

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
        <h1 className="text-2xl font-display font-bold text-foreground mb-1">My Library</h1>
        <p className="text-sm text-muted-foreground">Your source articles and generated content</p>
      </div>

      {/* Tabs */}
      <Tabs defaultValue={initialTab} className="space-y-6">
        <TabsList>
          <TabsTrigger value="sources">
            Sources
            <Badge variant="secondary" className="ml-2 h-5 px-1.5 text-[10px]">
              {articles.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="generated">
            Generated
            <Badge variant="secondary" className="ml-2 h-5 px-1.5 text-[10px]">
              {runs.length}
            </Badge>
          </TabsTrigger>
        </TabsList>

        {/* Sources Tab */}
        <TabsContent value="sources" className="space-y-5">
          {/* Search */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              value={articleSearch}
              onChange={(e) => {
                setArticleSearch(e.target.value)
                setArticleVisibleCount(ITEMS_PER_PAGE)
              }}
              placeholder="Search articles..."
              className="pl-9"
            />
          </div>

          {/* Count */}
          <p className="text-xs text-muted-foreground">
            Showing <span className="font-semibold text-foreground">{filteredArticles.length}</span> articles
          </p>

          {/* Articles Grid */}
          {filteredArticles.length === 0 ? (
            <div className="py-16 text-center">
              <p className="text-muted-foreground">No articles found</p>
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
                      className="group flex flex-col rounded-lg border bg-card overflow-hidden hover:shadow-md transition-shadow"
                    >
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
                        {article.category && (
                          <div className="absolute top-2 left-2">
                            <Badge variant="secondary" className="bg-white/90 backdrop-blur-sm text-foreground text-[10px] font-semibold">
                              {article.category}
                            </Badge>
                          </div>
                        )}
                      </div>

                      <div className="flex-1 p-4 flex flex-col gap-2">
                        <h3 className="font-display font-semibold text-foreground text-sm leading-tight line-clamp-2 group-hover:text-primary transition-colors">
                          {article.title}
                        </h3>
                        <div className="flex items-center gap-2 mt-auto pt-2">
                          <Badge variant={viralityVariant} className="text-[10px]">
                            {viralityLevel}
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            {new Date(article.date || article.created_at).toLocaleDateString('en-US', {
                              month: 'short',
                              day: 'numeric',
                            })}
                          </span>
                          {article['Geo region'] && (
                            <span className="text-xs text-muted-foreground ml-auto flex items-center gap-1">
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

              {hasMoreArticles && (
                <div className="flex justify-center py-4">
                  <Button
                    variant="outline"
                    onClick={() => setArticleVisibleCount(prev => prev + ITEMS_PER_PAGE)}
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
              <h3 className="text-lg font-display font-semibold text-foreground mb-2">
                No completed content yet
              </h3>
              <p className="text-sm text-muted-foreground mb-6">
                Start creating content to see your history here
              </p>
              <Link href="/dashboard/create">
                <Button className="gap-2">
                  <Plus className="w-4 h-4" />
                  Create Content
                </Button>
              </Link>
            </div>
          ) : (
            <>
              <div className="space-y-3">
                {visibleRuns.map((run) => {
                  const article = run.news as any
                  const lensVersion = run.lens_versions as any
                  const lens = lensVersion?.lenses
                  const format = run.format_specs as any

                  return (
                    <Link
                      key={run.id}
                      href={`/dashboard/history/${run.id}`}
                      className="group flex items-start gap-4 rounded-lg border bg-card p-4 hover:shadow-md transition-shadow"
                    >
                      <div className="flex-1 min-w-0">
                        <h3 className="font-display font-semibold text-foreground mb-1.5 line-clamp-1 group-hover:text-primary transition-colors">
                          {article?.title || 'Untitled Article'}
                        </h3>

                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <Badge variant="secondary" className="gap-1 text-[10px]">
                            <Lightbulb className="w-3 h-3" />
                            {lens?.name || 'Unknown Lens'}
                          </Badge>
                          <Badge variant="secondary" className="gap-1 text-[10px]">
                            <Zap className="w-3 h-3" />
                            {format?.spec_name || 'Unknown Format'}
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

                      <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                        <Badge variant="outline" className="text-[10px] text-emerald-600 border-emerald-200 bg-emerald-50">
                          Completed
                        </Badge>
                        <span className="text-xs text-muted-foreground">
                          {new Date(run.completed_at || run.created_at).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                          })}
                        </span>
                      </div>

                      <ArrowRight className="w-4 h-4 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0 mt-1" />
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
      </Tabs>
    </div>
  )
}
