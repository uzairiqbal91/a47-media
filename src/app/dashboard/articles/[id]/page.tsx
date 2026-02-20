import { createClient } from '@/lib/supabase/server'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ArticleTabs } from '@/components/articles/ArticleTabs'
import { ArticleImage } from '@/components/articles/ArticleImage'
import { ArrowLeft, Globe, TrendingUp, Plus } from 'lucide-react'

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

  return (
    <div className="max-w-5xl mx-auto">
      {/* Back Button */}
      <Link
        href={backHref}
        className="inline-flex items-center gap-2 text-muted-foreground hover:text-primary mb-6 transition-colors text-sm font-medium"
      >
        <ArrowLeft className="w-4 h-4" />
        {backLabel}
      </Link>

      {/* Article Header Card */}
      <div className="rounded-lg border bg-card p-6 md:p-8 mb-6">
        {/* Meta Info */}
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

          <span className="text-xs text-muted-foreground ml-auto">
            {new Date(article.date || article.created_at).toLocaleDateString('en-US', {
              year: 'numeric',
              month: 'long',
              day: 'numeric',
            })}
          </span>
        </div>

        {/* Title */}
        <h1 className="text-2xl md:text-3xl font-display font-bold text-foreground mb-6">
          {article.title}
        </h1>

        {/* Image Banner */}
        {article.image_scrape_url && (
          <ArticleImage
            src={article.image_scrape_url}
            alt={article.title}
            className="relative w-full h-64 md:h-80 rounded-lg overflow-hidden mb-6"
          />
        )}

        {/* Summary */}
        <p className="text-base text-muted-foreground leading-relaxed mb-6">
          {article.summary}
        </p>

        {/* Action Button */}
        <Link href={`/dashboard/create?article=${article.news_id}`}>
          <Button size="lg" className="gap-2">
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
