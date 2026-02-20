import { createClient } from '@/lib/supabase/server'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@/components/ui/LegacyButton'
import { ArticleTabs } from '@/components/articles/ArticleTabs'
import { ArticleImage } from '@/components/articles/ArticleImage'

interface ArticlePageProps {
  params: { id: string }
  searchParams: { from?: string }
}

// Change the function signature to include searchParams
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

  // Extract virality level
  const getViralityLevel = (trendingVelocity: string | null): 'high' | 'medium' | 'low' => {
    if (!trendingVelocity) return 'low'
    const lower = trendingVelocity.toLowerCase()
    if (lower.includes('high') || lower.includes('explosive')) return 'high'
    if (lower.includes('medium') || lower.includes('moderate')) return 'medium'
    return 'low'
  }

  const virality = getViralityLevel(article.trending_velocity)

  return (
    <div className="max-w-5xl mx-auto">
      {/* Back Button */}
     {/* Back Button */}
      <Link
  href={searchParams?.from === 'video' ? '/dashboard/video' : '/dashboard/library?tab=sources'}
  className="inline-flex items-center gap-2 text-neutral-600 hover:text-brand mb-6 transition-colors"
>
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
  </svg>
  {searchParams?.from === 'video' ? 'Back to Video' : 'Back to Library'}
</Link>

      {/* Article Header Card */}
      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 p-8 shadow-lg shadow-black/5 mb-6">
        {/* Meta Info */}
        <div className="flex items-center gap-3 mb-4 flex-wrap">
          <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-brand/10 text-brand">
            {article.category || 'Uncategorized'}
          </span>

          {article['Geo region'] && (
            <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold bg-neutral-100 text-neutral-700">
              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M8 3.935V5.5A2.5 2.5 0 0010.5 8h.5a2 2 0 012 2 2 2 0 104 0 2 2 0 012-2h1.064M15 20.488V18a2 2 0 012-2h3.064M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              {article['Geo region']}
            </span>
          )}

          <span className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold ${
            virality === 'high'
              ? 'bg-rose-50 text-rose-600'
              : virality === 'medium'
              ? 'bg-amber-50 text-amber-600'
              : 'bg-neutral-50 text-neutral-600'
          }`}>
            <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
              <path d="M2 10.5a1.5 1.5 0 113 0v6a1.5 1.5 0 01-3 0v-6zM6 10.333v5.43a2 2 0 001.106 1.79l.05.025A4 4 0 008.943 18h5.416a2 2 0 001.962-1.608l1.2-6A2 2 0 0015.56 8H12V4a2 2 0 00-2-2 1 1 0 00-1 1v.667a4 4 0 01-.8 2.4L6.8 7.933a4 4 0 00-.8 2.4z" />
            </svg>
            {virality.charAt(0).toUpperCase() + virality.slice(1)} Virality
          </span>

          <span className="text-xs text-neutral-500 ml-auto">
            {new Date(article.date || article.created_at).toLocaleDateString('en-US', {
              year: 'numeric',
              month: 'long',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit'
            })}
          </span>
        </div>

        {/* Title */}
        <h1 className="text-3xl font-bold text-neutral-900 mb-6">
          {article.title}
        </h1>

        {/* Image Banner */}
        {article.image_scrape_url && (
          <ArticleImage
            src={article.image_scrape_url}
            alt={article.title}
            className="relative w-full h-64 md:h-80 rounded-xl overflow-hidden mb-6"
          />
        )}

        {/* Summary */}
        <p className="text-lg text-neutral-700 leading-relaxed mb-6">
          {article.summary}
        </p>

        {/* Action Button */}
        <Link href={`/dashboard/create?article=${article.news_id}`}>
          <Button variant="primary" size="lg" className="w-full sm:w-auto">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
            </svg>
            Create Content from This Article
          </Button>
        </Link>
      </div>

      {/* Tabbed Content */}
      <ArticleTabs article={article} />
    </div>
  )
}
