import { createClient } from '@/lib/supabase/server'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { ArticleImage } from '@/components/articles/ArticleImage'
import { ArticleDetailClient } from '@/components/articles/ArticleDetailClient'
import { ArticleDetailActions } from '@/components/articles/ArticleDetailActions'
import { ExpandableOrigin } from '@/components/articles/ExpandableOrigin'
import {
  ArrowLeft,
  Globe,
  TrendingUp,
  Clock,
  Zap,
  Building2,
  BookOpen,
  ExternalLink,
  Calendar,
} from 'lucide-react'

interface ArticlePageProps {
  params: Promise<{ id: string }>
  searchParams: Promise<{ from?: string }>
}

function getRelativeTime(dateStr: string): string {
  const date = new Date(dateStr)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
  const diffDays = Math.floor(diffHours / 24)

  if (diffHours < 1) return 'Just now'
  if (diffHours < 24) return `${diffHours} hour${diffHours > 1 ? 's' : ''} ago`
  if (diffDays < 7) return `${diffDays} day${diffDays > 1 ? 's' : ''} ago`
  if (diffDays < 30) return `${Math.floor(diffDays / 7)} week${Math.floor(diffDays / 7) > 1 ? 's' : ''} ago`
  return new Date(dateStr).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
}

function getTrendingLabel(trendingVelocity: string | null): string | null {
  if (!trendingVelocity) return null
  const lower = trendingVelocity.toLowerCase()
  if (lower.includes('high') || lower.includes('explosive')) return 'High'
  if (lower.includes('medium') || lower.includes('moderate')) return 'Medium'
  if (lower.includes('low')) return 'Low'
  return trendingVelocity.split(' ')[0] || null
}

function getReadingTime(text: string | null): number {
  if (!text) return 2
  const wordCount = text.split(/\s+/).filter(Boolean).length
  return Math.max(2, Math.ceil(wordCount / 200))
}

function parseResearchTitle(deepResearch: string | null, fallbackTitle: string): string {
  if (!deepResearch?.trim()) return fallbackTitle

  // Strip YAML front matter
  const stripped = deepResearch.replace(/^---[\s\S]*?---\s*/, '').trim()

  // Look for first markdown heading (# or ##)
  const headingMatch = stripped.match(/^#{1,2}\s+(.+)$/m)
  if (headingMatch) {
    const title = headingMatch[1].trim()
    return title.length <= 120 ? title : fallbackTitle
  }

  // Fall back to first non-empty line
  const firstLine = stripped.split('\n').map(l => l.trim()).find(l => l.length > 0)
  if (firstLine && firstLine.length <= 120) return firstLine

  return fallbackTitle
}

function extractFirstSentence(text: string | null | undefined): string | null {
  if (!text) return null
  // Match sentence ending with . ! ? followed by space+uppercase or end-of-string
  const match = text.match(/^(.+?[.!?])(?:\s+[A-Z]|\s*$)/)
  if (match) return match[1].trim()
  // Fallback: no punctuation found — return first 150 chars
  return text.length > 150 ? text.substring(0, 150) + '...' : text
}

export default async function ArticlePage({ params, searchParams }: ArticlePageProps) {
  const { id } = await params
  const resolvedSearchParams = await searchParams
  const supabase = await createClient()

  // Auth check for privacy filter
  const { data: { user } } = await supabase.auth.getUser()

  let query = supabase
    .from('news')
    .select('news_id, title, summary, category, date, created_at, trending_velocity, image_scrape_url, "Geo region", news_origin, original_url, deep_research_article, article_detail_json, source_type, publisher_id')
    .eq('news_id', id)

  // Privacy filter: only show editorial articles or user's own articles
  if (user) {
    query = query.or(`source_type.eq.editorial,publisher_id.eq.${user.id}`)
  } else {
    query = query.eq('source_type', 'editorial')
  }

  const { data: article, error } = await query.single()

  if (error || !article) {
    notFound()
  }

  const backHref = resolvedSearchParams?.from === 'video'
    ? '/dashboard/video'
    : resolvedSearchParams?.from === 'dashboard'
    ? '/dashboard'
    : '/dashboard'
  const backLabel = resolvedSearchParams?.from === 'video'
    ? 'Back to Video'
    : 'Back to Dashboard'

  const relativeTime = getRelativeTime(article.date || article.created_at)
  const trendingLabel = getTrendingLabel(article.trending_velocity)
  const readingTime = getReadingTime(article.deep_research_article)
  const region = article['Geo region'] || null
  const displayDate = new Date(article.date || article.created_at).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
  const displayTitle = parseResearchTitle(article.deep_research_article, article.title)
  const isTopicArticle = article.source_type === 'user_topic'
  const cleanedOrigin = (!isTopicArticle && article.news_origin)
    ? article.news_origin.replace(/\s+on\s+\d{4}-\d{2}-\d{2}.*$/i, '').trim() || 'A47 News Wire'
    : null
  const whyThisMattersHook = article.article_detail_json
    ? extractFirstSentence((article.article_detail_json as { why_this_matters?: string | null })?.why_this_matters)
    : null

  return (
    <div className="w-full max-w-[1600px] mx-auto animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* Top Bar */}
      <div className="mb-6 flex items-center justify-between">
        <Link href={backHref}>
          <Button
            variant="ghost"
            className="pl-0 hover:bg-transparent hover:text-primary text-muted-foreground group"
          >
            <ArrowLeft className="h-5 w-5 mr-2 group-hover:-translate-x-1 transition-transform" />
            {backLabel}
          </Button>
        </Link>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Main Content */}
        <div className="lg:col-span-2 space-y-6">
          <div className="rounded-xl overflow-hidden border border-border bg-card shadow-sm">
            {/* Hero Image */}
            {article.image_scrape_url ? (
              <ArticleImage
                src={article.image_scrape_url}
                alt={displayTitle}
                className="aspect-video w-full relative"
              >
                <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent p-6 md:p-8 pt-24">
                  <div className="flex items-center gap-2 mb-3">
                    {isTopicArticle && (
                      <Badge className="bg-white/20 backdrop-blur-sm text-white hover:bg-white/30 border-none shadow-sm">
                        AI-synthesized
                      </Badge>
                    )}
                    <Badge className="bg-primary text-white hover:bg-primary border-none shadow-sm">
                      {article.category || 'Uncategorized'}
                    </Badge>
                  </div>
                  <h1 className="text-2xl md:text-3xl lg:text-4xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-white leading-tight mb-3">
                    {displayTitle}
                  </h1>
                  <div className="flex flex-wrap items-center gap-4 text-white/90 text-sm font-['Montserrat',sans-serif]">
                    <span className="flex items-center gap-1.5">
                      <Clock className="h-4 w-4" />
                      {relativeTime}
                    </span>
                    {region && (
                      <span className="flex items-center gap-1.5">
                        <Globe className="h-4 w-4" />
                        {region}
                      </span>
                    )}
                  </div>
                </div>
              </ArticleImage>
            ) : (
              <div className="p-6 md:p-8">
                <div className="flex items-center gap-2 mb-4 flex-wrap">
                  {isTopicArticle && (
                    <Badge variant="outline" className="border-primary text-primary bg-primary/5">
                      AI-synthesized
                    </Badge>
                  )}
                  <Badge className="bg-primary text-white hover:bg-primary border-none">
                    {article.category || 'Uncategorized'}
                  </Badge>
                  {region && (
                    <Badge variant="secondary" className="gap-1">
                      <Globe className="w-3 h-3" />
                      {region}
                    </Badge>
                  )}
                </div>
                <h1 className="text-2xl md:text-3xl lg:text-4xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground leading-tight">
                  {displayTitle}
                </h1>
                <div className="flex items-center gap-4 mt-3 text-sm text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <Clock className="h-4 w-4" />
                    {relativeTime}
                  </span>
                </div>
              </div>
            )}

            {/* Article Body */}
            <div className="bg-card p-6 md:p-8">
              {/* Summary */}
              <p className="text-lg md:text-xl font-['Montserrat',sans-serif] font-medium leading-relaxed text-foreground/75 mb-6">
                {article.summary}
              </p>

              {/* Relevance Signals Strip */}
              <div className="space-y-3 mb-6">
                {/* Top row: badges + metadata */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm font-['Montserrat',sans-serif]">
                  {isTopicArticle && (
                    <Badge variant="outline" className="border-primary text-primary bg-primary/5">
                      AI-synthesized from topic
                    </Badge>
                  )}
                  {trendingLabel && (
                    <Badge
                      variant="outline"
                      className={
                        trendingLabel === 'High'
                          ? 'border-primary text-primary bg-primary/5'
                          : trendingLabel === 'Medium'
                          ? 'border-amber-500 text-amber-600 bg-amber-50'
                          : 'border-border text-muted-foreground'
                      }
                    >
                      <TrendingUp className="h-3 w-3 mr-1" />
                      {trendingLabel}
                    </Badge>
                  )}
                  {article.category && (
                    <Badge variant="secondary" className="font-medium">
                      {article.category}
                    </Badge>
                  )}
                  {region && (
                    <span className="flex items-center gap-1 text-muted-foreground">
                      <Globe className="h-3.5 w-3.5" />
                      {region}
                    </span>
                  )}
                  <span className="flex items-center gap-1 text-muted-foreground">
                    <BookOpen className="h-3.5 w-3.5" />
                    {readingTime} min read
                  </span>
                  <span className="flex items-center gap-1 text-muted-foreground">
                    <Calendar className="h-3.5 w-3.5" />
                    {displayDate}
                  </span>
                </div>

                {/* Origin row with expandable toggle */}
                {cleanedOrigin && (
                  <ExpandableOrigin origin={cleanedOrigin} />
                )}

                {/* Why this matters hook */}
                {whyThisMattersHook && (
                  <p className="text-sm text-muted-foreground italic leading-relaxed line-clamp-2">
                    {whyThisMattersHook}
                  </p>
                )}
              </div>

              <div className="w-full h-px bg-border mb-8" />

              {/* AI-extracted content (client component for loading) */}
              <ArticleDetailClient
                articleId={article.news_id}
                cachedData={article.article_detail_json}
              />
            </div>
          </div>
        </div>

        {/* Right Sidebar */}
        <div className="space-y-6">
          <div className="sticky top-6 space-y-6">
            {/* Create Content CTA */}
            <Card className="p-6 border-border shadow-md bg-card relative overflow-hidden">
              <div className="absolute top-0 right-0 p-2 opacity-10">
                <Zap className="w-24 h-24 text-primary" />
              </div>
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-xl mb-2 relative z-10">
                Ready to Create?
              </h3>
              <p className="text-sm text-muted-foreground mb-6 font-['Montserrat',sans-serif] relative z-10">
                Transform this article into engaging content for your audience.
              </p>
              <Link href={`/dashboard/create?article=${article.news_id}`}>
                <Button className="w-full bg-primary hover:bg-primary/85 text-white h-14 text-lg font-bold shadow-lg shadow-primary/20 group relative z-10 transition-all hover:scale-[1.02]">
                  <Zap className="mr-2 h-5 w-5 fill-current" />
                  Create Content
                </Button>
              </Link>
            </Card>

            {/* Metadata Card */}
            <Card className="p-4 border-border bg-card">
              <ArticleDetailActions articleId={article.news_id} articleTitle={displayTitle} />

              <div className="space-y-4 pt-4 border-t border-border">
                {/* Trending */}
                {trendingLabel && (
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-muted-foreground font-['Montserrat',sans-serif] flex items-center gap-1.5">
                      <TrendingUp className="h-3.5 w-3.5" />
                      Trending
                    </span>
                    <Badge
                      variant="outline"
                      className={
                        trendingLabel === 'High'
                          ? 'border-primary text-primary bg-primary/5'
                          : trendingLabel === 'Medium'
                          ? 'border-amber-500 text-amber-600 bg-amber-50'
                          : 'border-border text-muted-foreground'
                      }
                    >
                      {trendingLabel}
                    </Badge>
                  </div>
                )}

                {/* Origin — hidden for synthesized topic articles */}
                {!isTopicArticle && (cleanedOrigin || article.original_url) && (
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-muted-foreground font-['Montserrat',sans-serif] flex items-center gap-1.5">
                      <Building2 className="h-3.5 w-3.5" />
                      Origin
                    </span>
                    <span className="font-medium text-foreground text-right max-w-[180px] truncate">
                      {cleanedOrigin || 'External'}
                    </span>
                  </div>
                )}

                {/* Reading Time */}
                <div className="flex justify-between items-center text-sm">
                  <span className="text-muted-foreground font-['Montserrat',sans-serif] flex items-center gap-1.5">
                    <BookOpen className="h-3.5 w-3.5" />
                    Reading Time
                  </span>
                  <span className="font-medium text-foreground">{readingTime} min</span>
                </div>
              </div>
            </Card>

            {/* Source Link — hidden for synthesized topic articles */}
            {article.original_url && !isTopicArticle && (
              <Card className="p-4 border-border bg-card">
                <h4 className="text-sm font-bold font-['Montserrat',sans-serif] text-foreground mb-3">Original Source</h4>
                <a
                  href={article.original_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-primary hover:underline font-['Montserrat',sans-serif] flex items-center gap-1.5 break-all"
                >
                  <ExternalLink className="h-3 w-3 flex-shrink-0" />
                  {article.original_url.substring(0, 60)}
                  {article.original_url.length > 60 ? '...' : ''}
                </a>
              </Card>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
