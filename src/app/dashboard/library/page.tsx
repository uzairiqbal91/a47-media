'use client'

import { useState, useEffect, useMemo, lazy, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import Link from 'next/link'
import Image from 'next/image'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { LibraryFilterBar } from '@/components/library/LibraryFilterBar'
import { PublishModal } from '@/components/library/PublishModal'
import type {
  LibraryRun,
  LibraryContentOutput,
  LibraryFormatSpec,
} from '@/types/library'
import {
  Search,
  Loader2,
  ChevronDown,
  Calendar,
  Globe,
  Lightbulb,
  Clock,
  Plus,
  ArrowRight,
  Bookmark,
  BookmarkX,
  FileText,
  Mic,
  Video,
  ImageIcon,
  BarChart3,
  Send,
} from 'lucide-react'

const LibraryAnalytics = lazy(() =>
  import('@/components/library/LibraryAnalytics').then((m) => ({
    default: m.LibraryAnalytics,
  }))
)

const ITEMS_PER_PAGE = 9

function getViralityBadge(
  trendingVelocity: string | null | undefined
): {
  level: string
  variant: 'default' | 'secondary' | 'destructive' | 'outline'
} {
  if (!trendingVelocity) return { level: 'Low', variant: 'outline' }
  const lower = trendingVelocity.toLowerCase()
  if (lower.includes('high') || lower.includes('explosive'))
    return { level: 'High', variant: 'destructive' }
  if (lower.includes('medium') || lower.includes('moderate'))
    return { level: 'Medium', variant: 'default' }
  return { level: 'Low', variant: 'outline' }
}

/** Resolve the best thumbnail URL for a Generated content card */
function getCardThumbnailUrl(
  co: LibraryContentOutput | null,
  articleImageUrl?: string | null
): string | null {
  if (!co) return articleImageUrl ?? null
  if (co.infographic_image?.image_url) return co.infographic_image.image_url
  if (co.generated_image_urls?.[0]) return co.generated_image_urls[0]
  if (
    co.hero_image?.status === 'completed' &&
    co.hero_image?.image_url
  )
    return co.hero_image.image_url
  return articleImageUrl ?? null
}

/** Format-specific fallback icon when no thumbnail is available */
function FormatIcon({ format }: { format?: string }) {
  const cls = 'w-8 h-8 text-muted-foreground/40'
  switch (format) {
    case 'audio':
      return <Mic className={cls} />
    case 'video':
      return <Video className={cls} />
    case 'text':
      return <FileText className={cls} />
    case 'graphic':
      return <ImageIcon className={cls} />
    default:
      return <Calendar className={cls} />
  }
}

export default function LibraryPage() {
  const searchParams = useSearchParams()
  const tabParam = searchParams.get('tab')
  const initialTab =
    tabParam === 'saved'
      ? 'saved'
      : tabParam === 'analytics'
        ? 'analytics'
        : 'generated'

  const [loading, setLoading] = useState(true)

  // Generated (History) state
  const [runs, setRuns] = useState<LibraryRun[]>([])
  const [runSearch, setRunSearch] = useState('')
  const [runVisibleCount, setRunVisibleCount] = useState(ITEMS_PER_PAGE)

  // Filter state
  const [selectedFormat, setSelectedFormat] = useState<string | null>(null)
  const [selectedLens, setSelectedLens] = useState<string | null>(null)

  // Publish modal state (Library quick action)
  const [publishOpen, setPublishOpen] = useState(false)
  const [publishContext, setPublishContext] = useState<null | {
    runId: string
    format: string
    specName?: string | null
    articleTitle?: string | null
    articleSummary?: string | null
    articleCategory?: string | null
    contentOutputId: string
  }>(null)

  // Saved Articles state
  const [savedArticles, setSavedArticles] = useState<any[]>([])
  const [savedSearch, setSavedSearch] = useState('')
  const [savedVisibleCount, setSavedVisibleCount] = useState(ITEMS_PER_PAGE)
  const [unsavingIds, setUnsavingIds] = useState<Set<string>>(new Set())

  // Data fetching with AbortController
  useEffect(() => {
    const controller = new AbortController()
    let canceled = false

    const fetchData = async () => {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user || canceled) {
        setLoading(false)
        return
      }

      const [runsResult, savedResult] = await Promise.allSettled([
        supabase
          .from('runs')
          .select(
            `
            id,
            status,
            created_at,
            completed_at,
            automation_id,
            news!runs_news_id_fkey (
              news_id,
              title,
              summary,
              category,
              image_scrape_url
            ),
            lens_versions!runs_lens_version_id_fkey (
              id,
              lenses!lens_versions_lens_id_fkey (
                id,
                name,
                archived_at
              )
            ),
            format_specs!runs_format_spec_id_fkey (
              id,
              spec_name,
              format
            ),
            content_outputs!content_outputs_run_id_fkey (
              id,
              status,
              is_current,
              hero_image,
              infographic_image,
              generated_image_urls,
              video_url,
              video_status
            )
          `
          )
          .eq('publisher_id', user.id)
          .eq('status', 'completed')
          .not('content_outputs', 'is', null)
          .order('created_at', { ascending: false })
          .abortSignal(controller.signal),
        fetch('/api/saved-articles', { signal: controller.signal }).then((r) =>
          r.ok ? r.json() : []
        ),
      ])

      if (canceled) return

      if (
        runsResult.status === 'fulfilled' &&
        runsResult.value.data
      ) {
        setRuns(runsResult.value.data as unknown as LibraryRun[])
      }
      if (
        savedResult.status === 'fulfilled' &&
        Array.isArray(savedResult.value)
      ) {
        setSavedArticles(savedResult.value)
      }
      setLoading(false)
    }

    fetchData()
    return () => {
      canceled = true
      controller.abort()
    }
  }, [])

  // Derived filter options from loaded data
  const formatSpecs = useMemo(() => {
    const unique = new Map<string, LibraryFormatSpec>()
    runs.forEach((r) => {
      const f = r.format_specs
      if (f) unique.set(f.spec_name, f)
    })
    return Array.from(unique.values()).sort((a, b) =>
      a.spec_name.localeCompare(b.spec_name)
    )
  }, [runs])

  const lenses = useMemo(() => {
    const lensMap = new Map<string, { name: string; archived: boolean }>()
    runs.forEach((r) => {
      const lens = r.lens_versions?.lenses
      if (lens?.id && lens?.name) {
        lensMap.set(lens.id, { name: lens.name, archived: !!lens.archived_at })
      }
    })
    return Array.from(lensMap.entries())
      .map(([id, info]) => ({ id, name: info.archived ? `${info.name} (Archived)` : info.name }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [runs])

  // Filtered runs
  const filteredRuns = useMemo(() => {
    return runs.filter((run) => {
      const article = run.news
      const format = run.format_specs
      const lens = run.lens_versions?.lenses

      if (
        runSearch &&
        !article?.title?.toLowerCase().includes(runSearch.toLowerCase())
      )
        return false
      if (selectedFormat && format?.spec_name !== selectedFormat) return false
      if (selectedLens && lens?.id !== selectedLens) return false

      return true
    })
  }, [runs, runSearch, selectedFormat, selectedLens])

  // Reset pagination when filters change
  const filterFingerprint = `${selectedFormat}|${selectedLens}|${runSearch}`
  useEffect(() => {
    setRunVisibleCount(ITEMS_PER_PAGE)
  }, [filterFingerprint])

  const visibleRuns = filteredRuns.slice(0, runVisibleCount)
  const hasMoreRuns = runVisibleCount < filteredRuns.length

  // Saved filters
  const filteredSaved = useMemo(() => {
    return savedArticles.filter((saved) => {
      const article = saved.news as any
      return (
        savedSearch === '' ||
        article?.title?.toLowerCase().includes(savedSearch.toLowerCase())
      )
    })
  }, [savedArticles, savedSearch])

  const visibleSaved = filteredSaved.slice(0, savedVisibleCount)
  const hasMoreSaved = savedVisibleCount < filteredSaved.length

  const handleUnsave = async (articleId: string) => {
    setUnsavingIds((prev) => new Set(prev).add(articleId))
    try {
      const res = await fetch(`/api/saved-articles/${articleId}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        setSavedArticles((prev) =>
          prev.filter((s) => (s.news as any)?.news_id !== articleId)
        )
      }
    } finally {
      setUnsavingIds((prev) => {
        const next = new Set(prev)
        next.delete(articleId)
        return next
      })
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
        <p className="text-sm text-muted-foreground">
          Your generated content and saved articles
        </p>
      </div>

      {/* Tabs */}
      <Tabs defaultValue={initialTab} className="space-y-6">
        <TabsList className="bg-card p-1 rounded-lg border grid grid-cols-3 w-full max-w-md">
          <TabsTrigger
            value="generated"
            className="data-[state=active]:bg-primary data-[state=active]:text-white rounded-md"
          >
            Generated
            <Badge
              variant="secondary"
              className="ml-2 h-5 px-1.5 text-[10px] data-[state=active]:bg-white/20 data-[state=active]:text-white"
            >
              {runs.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger
            value="saved"
            className="data-[state=active]:bg-primary data-[state=active]:text-white rounded-md"
          >
            Saved
            <Badge
              variant="secondary"
              className="ml-2 h-5 px-1.5 text-[10px]"
            >
              {savedArticles.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger
            value="analytics"
            className="data-[state=active]:bg-primary data-[state=active]:text-white rounded-md"
          >
            <BarChart3 className="w-3.5 h-3.5 mr-1.5" />
            Analytics
          </TabsTrigger>
        </TabsList>

        {/* Generated Tab */}
        <TabsContent value="generated" className="space-y-5">
          {/* Filters — only show when there is content */}
          {runs.length > 0 && (
            <LibraryFilterBar
              search={runSearch}
              onSearchChange={setRunSearch}
              formatSpecs={formatSpecs}
              selectedFormat={selectedFormat}
              onFormatChange={setSelectedFormat}
              lenses={lenses}
              selectedLens={selectedLens}
              onLensChange={setSelectedLens}
              filteredCount={filteredRuns.length}
              totalCount={runs.length}
            />
          )}

          {/* Empty state: no content at all */}
          {runs.length === 0 && (
            <div className="py-16 text-center">
              <Clock className="w-12 h-12 text-muted-foreground/40 mx-auto mb-3" />
              <h3 className="text-lg font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground mb-2">
                No completed content yet
              </h3>
              <p className="text-sm text-muted-foreground mb-6">
                Start creating content to see your history here
              </p>
              <Link href="/dashboard/create">
                <Button className="gap-2 bg-primary hover:bg-primary/85">
                  <Plus className="w-4 h-4" />
                  Create Content
                </Button>
              </Link>
            </div>
          )}

          {/* Empty state: filters active but no results */}
          {runs.length > 0 && filteredRuns.length === 0 && (
            <div className="py-16 text-center">
              <Search className="w-12 h-12 text-muted-foreground/40 mx-auto mb-3" />
              <h3 className="text-lg font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground mb-2">
                No results match your filters
              </h3>
              <p className="text-sm text-muted-foreground mb-6">
                Try adjusting your search or clearing filters
              </p>
              <Button
                variant="outline"
                onClick={() => {
                  setRunSearch('')
                  setSelectedFormat(null)
                  setSelectedLens(null)
                }}
              >
                Clear All Filters
              </Button>
            </div>
          )}

          {/* Runs Grid */}
          {filteredRuns.length > 0 && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {visibleRuns.map((run, index) => {
                  const article = run.news
                  const lens = run.lens_versions?.lenses
                  const format = run.format_specs
                  const currentOutput =
                    run.content_outputs.find((co) => co.is_current) ??
                    run.content_outputs[0] ??
                    null
                  const thumbnailUrl = getCardThumbnailUrl(
                    currentOutput,
                    article?.image_scrape_url
                  )

                  return (
                    <Link
                      key={run.id}
                      href={`/dashboard/history/${run.id}`}
                      className="group flex flex-col rounded-[4px] border bg-card overflow-hidden hover:shadow-xl transition-all duration-200"
                    >
                      {/* Thumbnail area */}
                      <div className="relative aspect-video bg-muted overflow-hidden">
                        {thumbnailUrl ? (
                          <Image
                            src={thumbnailUrl}
                            alt=""
                            fill
                            priority={index < 3}
                            className="object-cover group-hover:scale-105 transition-transform duration-200"
                            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center">
                            <FormatIcon format={format?.format} />
                          </div>
                        )}
                        <div className="absolute top-2 left-2">
                          <Badge
                            variant="secondary"
                            className="bg-card/90 backdrop-blur-sm text-[10px]"
                          >
                            {format?.spec_name ?? 'Unknown'}
                          </Badge>
                        </div>
                      </div>

                      {/* Card Body */}
                      <div className="p-4 flex-1 flex flex-col gap-2">
                        <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground text-lg leading-tight line-clamp-2 group-hover:text-primary transition-colors">
                          {article?.title || 'Untitled Article'}
                        </h3>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant="secondary"
                            className="gap-1 text-[10px]"
                          >
                            <Lightbulb className="w-3 h-3" />
                            {lens?.name || 'Unknown Lens'}
                            {lens?.archived_at && (
                              <span className="text-[9px] opacity-70">(Archived)</span>
                            )}
                          </Badge>
                          {article?.category && (
                            <Badge variant="outline" className="text-[10px]">
                              {article.category}
                            </Badge>
                          )}
                          {run.automation_id && (
                            <Badge
                              variant="default"
                              className="text-[10px] bg-violet-500"
                            >
                              Automated
                            </Badge>
                          )}
                        </div>
                      </div>

                      {/* Card Footer */}
                      <div className="px-4 py-3 bg-muted/50 border-t flex items-center justify-between">
                        <span className="text-[10px] text-muted-foreground flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {new Date(
                            run.completed_at || run.created_at
                          ).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                          })}
                        </span>
                        <div className="flex items-center gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-[10px] gap-1.5"
                            disabled={!currentOutput?.id}
                            onClick={(e) => {
                              e.preventDefault()
                              e.stopPropagation()
                              if (!currentOutput?.id) return
                              setPublishContext({
                                runId: run.id,
                                format: format?.format || '',
                                specName: format?.spec_name || null,
                                articleTitle: article?.title || null,
                                articleSummary: article?.summary || null,
                                articleCategory: article?.category || null,
                                contentOutputId: currentOutput.id,
                              })
                              setPublishOpen(true)
                            }}
                            title="Publish"
                          >
                            <Send className="w-3.5 h-3.5" />
                            Publish
                          </Button>
                          <ArrowRight className="w-3.5 h-3.5 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
                        </div>
                      </div>
                    </Link>
                  )
                })}
              </div>

              {hasMoreRuns && (
                <div className="flex justify-center py-4">
                  <Button
                    variant="outline"
                    onClick={() =>
                      setRunVisibleCount((prev) => prev + ITEMS_PER_PAGE)
                    }
                    className="gap-2"
                  >
                    Load More
                    <ChevronDown className="w-4 h-4" />
                  </Button>
                </div>
              )}
            </>
          )}

          {publishContext && (
            <PublishModal
              open={publishOpen}
              onOpenChange={(open) => {
                setPublishOpen(open)
                if (!open) setPublishContext(null)
              }}
              runId={publishContext.runId}
              format={publishContext.format}
              specName={publishContext.specName}
              articleTitle={publishContext.articleTitle}
              articleSummary={publishContext.articleSummary}
              articleCategory={publishContext.articleCategory}
              contentOutputId={publishContext.contentOutputId}
            />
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
            Showing{' '}
            <span className="font-semibold text-foreground">
              {filteredSaved.length}
            </span>{' '}
            saved articles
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
                  const { level: viralityLevel, variant: viralityVariant } =
                    getViralityBadge(article.trending_velocity)

                  return (
                    <div
                      key={saved.id}
                      className="group flex flex-col rounded-[4px] border bg-card overflow-hidden hover:shadow-xl transition-all duration-200"
                    >
                      <Link href={`/dashboard/articles/${article.news_id}`}>
                        <div className="relative aspect-[16/9] bg-muted overflow-hidden">
                          {article.image_scrape_url ? (
                            <Image
                              src={article.image_scrape_url}
                              alt=""
                              fill
                              className="object-cover group-hover:scale-105 transition-transform duration-200"
                              sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center">
                              <Calendar className="w-8 h-8 text-muted-foreground/40" />
                            </div>
                          )}
                          {article.category && (
                            <div className="absolute top-2 left-2">
                              <Badge
                                variant="secondary"
                                className="bg-card/90 backdrop-blur-sm text-foreground text-[10px] font-semibold rounded-[16px]"
                              >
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
                          <Badge
                            variant={viralityVariant}
                            className="text-[10px]"
                          >
                            {viralityLevel}
                          </Badge>
                          <span className="text-[10px] text-muted-foreground">
                            {new Date(
                              article.date || article.created_at
                            ).toLocaleDateString('en-US', {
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
                            disabled={unsavingIds.has(article.news_id)}
                            className="ml-auto p-1 text-primary hover:text-primary/85 transition-colors disabled:opacity-50"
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
                    onClick={() =>
                      setSavedVisibleCount((prev) => prev + ITEMS_PER_PAGE)
                    }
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

        {/* Analytics Tab */}
        <TabsContent value="analytics">
          <Suspense
            fallback={
              <div className="flex items-center justify-center h-64">
                <Loader2 className="w-8 h-8 animate-spin text-primary" />
              </div>
            }
          >
            <LibraryAnalytics runs={runs} />
          </Suspense>
        </TabsContent>
      </Tabs>
    </div>
  )
}
