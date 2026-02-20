import { createClient } from '@/lib/supabase/server'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ArticleTabs } from '@/components/articles/ArticleTabs'
import { ArticleImage } from '@/components/articles/ArticleImage'
import { ArrowLeft, Globe, TrendingUp, Plus, Clock, ShieldCheck } from 'lucide-react'

interface ArticlePageProps {
  params: { id: string }
  searchParams: { from?: string }
}

export default async function ArticlePage({ params, searchParams }: ArticlePageProps) {
  const supabase = await createClient()

  const { data: article, error } = await supabase
    .from('news')
    .select('*')
    .eq('news_id', params.id)
    .single()

  if (error || !article) {
    notFound()
  }

  const getViralityLevel = (trendingVelocity: string | null): 'high' | 'medium' | 'low' => {
    if (!trendingVelocity) return 'low'
    const lower = trendingVelocity.toLowerCase()
    if (lower.includes('high') || lower.includes('explosive')) return 'high'
    if (lower.includes('medium') || lower.includes('moderate')) return 'medium'
    return 'low'
  }

  const virality = getViralityLevel(article.trending_velocity)

  const backHref = searchParams?.from === 'video'
    ? '/dashboard/video'
    : searchParams?.from === 'dashboard'
    ? '/dashboard'
    : '/dashboard/articles'
  const backLabel = searchParams?.from === 'video'
    ? 'Back to Video'
    : searchParams?.from === 'dashboard'
    ? 'Back to Dashboard'
    : 'Back to Sources'

  const displayDate = new Date(article.date || article.created_at).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })

  return (
    <div className="max-w-5xl mx-auto">
      {/* Top Action Row: Back Button + Create Content */}
      <div className="flex items-center justify-between mb-6">
        <Link
          href={backHref}
          className="h-9 w-9 rounded-lg border border-gray-200 bg-white flex items-center justify-center hover:bg-[#FF3C51] hover:text-white hover:border-[#FF3C51] transition-all duration-300 text-muted-foreground"
          title={backLabel}
        >
          <ArrowLeft className="w-4 h-4" />
        </Link>

        <Link href={`/dashboard/create?article=${article.news_id}`}>
          <Button size="sm" className="gap-2 bg-[#FF3C51] hover:bg-[#d92b3e] text-white">
            <Plus className="w-4 h-4" />
            Create Content
          </Button>
        </Link>
      </div>

      {/* Hero Image with Overlaid Title (when image exists) */}
      {article.image_scrape_url ? (
        <ArticleImage
          src={article.image_scrape_url}
          alt={article.title}
          className="relative aspect-video rounded-lg overflow-hidden mb-6"
        >
          {/* Gradient Overlay */}
          <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent" />

          {/* Badges inside hero */}
          <div className="absolute top-4 left-4 right-4 flex items-start justify-between">
            <Badge className="bg-[#FF3C51] text-white hover:bg-[#FF3C51] border-none shadow-sm">
              {article.category || 'Uncategorized'}
            </Badge>

            <Badge
              variant={
                virality === 'high' ? 'destructive' :
                virality === 'medium' ? 'default' :
                'outline'
              }
              className="gap-1 bg-white/20 backdrop-blur-sm text-white border-white/30"
            >
              <TrendingUp className="w-3 h-3" />
              {virality.charAt(0).toUpperCase() + virality.slice(1)} Virality
            </Badge>
          </div>

          {/* Title overlaid at bottom */}
          <div className="absolute bottom-0 left-0 right-0 p-6 md:p-8">
            <h1 className="text-2xl md:text-3xl lg:text-4xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-white leading-tight mb-3">
              {article.title}
            </h1>
            <div className="flex flex-wrap items-center gap-4 text-white/90 text-sm font-['Montserrat',sans-serif]">
              <span className="flex items-center gap-1.5">
                <Clock className="h-4 w-4" />
                {displayDate}
              </span>
              {article['Geo region'] && (
                <span className="flex items-center gap-1.5">
                  <Globe className="h-4 w-4" />
                  {article['Geo region']}
                </span>
              )}
            </div>
          </div>
        </ArticleImage>
      ) : (
        /* Fallback: No image -- show title in a card header */
        <div className="rounded-lg border bg-card p-6 md:p-8 mb-6">
          {/* Meta badges */}
          <div className="flex items-center gap-2 mb-4 flex-wrap">
            <Badge variant="default">
              {article.category || 'Uncategorized'}
            </Badge>

            {article['Geo region'] && (
              <Badge variant="secondary" className="gap-1">
                <Globe className="w-3 h-3" />
                {article['Geo region']}
              </Badge>
            )}

            <Badge
              variant={
                virality === 'high' ? 'destructive' :
                virality === 'medium' ? 'default' :
                'outline'
              }
              className="gap-1"
            >
              <TrendingUp className="w-3 h-3" />
              {virality.charAt(0).toUpperCase() + virality.slice(1)} Virality
            </Badge>

            <span className="text-xs text-muted-foreground ml-auto flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5" />
              {displayDate}
            </span>
          </div>

          {/* Title */}
          <h1 className="text-2xl md:text-3xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground">
            {article.title}
          </h1>
        </div>
      )}

      {/* Article Body Card */}
      <div className="rounded-lg border bg-card p-6 md:p-8 mb-6">
        {/* Summary Section */}
        <div className="mb-8">
          <div className="flex items-center gap-3 mb-4">
            <div className="h-1 w-8 bg-[#FF3C51] rounded-full" />
            <h2 className="text-xl md:text-2xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground">
              Summary
            </h2>
          </div>
          <p className="text-base text-muted-foreground leading-relaxed font-['Montserrat',sans-serif]">
            {article.summary}
          </p>
        </div>

        {/* Meta Information Row */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm font-['Montserrat',sans-serif] text-muted-foreground mb-8 pb-6 border-b border-border">
          <span className="flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-[#FF3C51]" />
            <span className="font-medium text-foreground">{displayDate}</span>
          </span>

          {article['Geo region'] && (
            <>
              <span className="hidden sm:inline text-border">|</span>
              <span className="flex items-center gap-1.5">
                <Globe className="h-3.5 w-3.5 text-[#FF3C51]" />
                <span className="font-medium text-foreground">{article['Geo region']}</span>
              </span>
            </>
          )}

          {article.category && (
            <>
              <span className="hidden sm:inline text-border">|</span>
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-[#FF3C51]" />
                <span className="font-medium text-foreground">{article.category}</span>
              </span>
            </>
          )}

          <span className="hidden sm:inline text-border">|</span>
          <span className="flex items-center gap-1.5">
            <TrendingUp className="h-3.5 w-3.5 text-[#FF3C51]" />
            <span className="font-medium text-foreground">
              {virality.charAt(0).toUpperCase() + virality.slice(1)} Virality
            </span>
          </span>
        </div>

        {/* Create Content CTA */}
        <Link href={`/dashboard/create?article=${article.news_id}`}>
          <Button size="lg" className="gap-2 bg-[#FF3C51] hover:bg-[#d92b3e] text-white shadow-lg shadow-[#FF3C51]/20">
            <Plus className="w-5 h-5" />
            Create Content from This Article
          </Button>
        </Link>
      </div>

      {/* Tabbed Content */}
      <ArticleTabs article={article} />
    </div>
  )
}
