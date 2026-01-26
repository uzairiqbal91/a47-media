import { createClient } from '@/lib/supabase/server'
import Link from 'next/link'

export default async function ArticlesPage() {
  const supabase = await createClient()

  // Fetch articles from last 24 hours, fallback to 9 most recent
  const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

  const { data: recentArticles, error: recentError } = await supabase
    .from('news')
    .select('*')
    .gte('date', twentyFourHoursAgo)
    .order('date', { ascending: false })

  // If less than 9 articles in last 24 hours, fetch 9 most recent
  let articles = recentArticles || []
  if (!recentError && articles.length < 9) {
    const { data: fallbackArticles } = await supabase
      .from('news')
      .select('*')
      .order('date', { ascending: false })
      .limit(9)
    articles = fallbackArticles || []
  }

  // Extract virality level from trending_velocity text
  const getViralityLevel = (trendingVelocity: string | null): 'high' | 'medium' | 'low' => {
    if (!trendingVelocity) return 'low'
    const lower = trendingVelocity.toLowerCase()
    if (lower.includes('high') || lower.includes('explosive')) return 'high'
    if (lower.includes('medium') || lower.includes('moderate')) return 'medium'
    return 'low'
  }

  // Count words in summary for display
  const getWordCount = (text: string | null): number => {
    if (!text) return 0
    return text.split(/\s+/).filter(Boolean).length
  }

  return (
    <div className="max-w-7xl mx-auto">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-neutral-900 mb-2">
          Browse Articles
        </h1>
        <p className="text-neutral-600">
          Select an article to transform into your brand voice
        </p>
      </div>

      {/* Stats Bar */}
      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 p-4 mb-6 shadow-lg shadow-black/5">
        <div className="flex items-center gap-6">
          <div>
            <p className="text-sm text-neutral-600">Available Articles</p>
            <p className="text-2xl font-bold text-neutral-900">{articles.length}</p>
          </div>
          <div className="h-10 w-px bg-neutral-200" />
          <div>
            <p className="text-sm text-neutral-600">Last Updated</p>
            <p className="text-sm font-semibold text-neutral-900">
              {articles[0]?.created_at
                ? new Date(articles[0].created_at).toLocaleString('en-US', {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit'
                  })
                : 'N/A'
              }
            </p>
          </div>
        </div>
      </div>

      {/* Articles Grid */}
      {articles.length === 0 ? (
        <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 p-12 shadow-lg shadow-black/5 text-center">
          <div className="w-16 h-16 bg-neutral-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <svg className="w-8 h-8 text-neutral-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 20H5a2 2 0 01-2-2V6a2 2 0 012-2h10a2 2 0 012 2v1m2 13a2 2 0 01-2-2V7m2 13a2 2 0 002-2V9a2 2 0 00-2-2h-2m-4-3H9M7 16h6M7 8h6v4H7V8z" />
            </svg>
          </div>
          <p className="text-neutral-600 text-lg">No articles available at the moment</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {articles.map((article) => {
            const virality = getViralityLevel(article.trending_velocity)
            const wordCount = getWordCount(article.summary)

            return (
              <Link
                key={article.news_id}
                href={`/dashboard/articles/${article.news_id}`}
                className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 p-6 shadow-lg shadow-black/5 hover:shadow-xl hover:-translate-y-1 transition-all duration-300 group flex flex-col"
              >
                {/* Header with Category & Region */}
                <div className="flex items-start justify-between mb-3">
                  <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-brand/10 text-brand">
                    {article.category || 'Uncategorized'}
                  </span>
                  {article['Geo region'] && (
                    <span className="text-xs text-neutral-500 flex items-center gap-1">
                      <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M8 3.935V5.5A2.5 2.5 0 0010.5 8h.5a2 2 0 012 2 2 2 0 104 0 2 2 0 012-2h1.064M15 20.488V18a2 2 0 012-2h3.064M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      {article['Geo region']}
                    </span>
                  )}
                </div>

                {/* Title */}
                <h3 className="text-lg font-bold text-neutral-900 mb-3 line-clamp-2 group-hover:text-brand transition-colors">
                  {article.title}
                </h3>

                {/* Summary */}
                <p className="text-sm text-neutral-600 mb-4 line-clamp-3 flex-1">
                  {article.summary}
                </p>

                {/* Footer with Metadata */}
                <div className="flex items-center justify-between pt-4 border-t border-neutral-200">
                  <div className="flex items-center gap-2">
                    {/* Virality Indicator */}
                    <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold ${
                      virality === 'high'
                        ? 'bg-rose-50 text-rose-600'
                        : virality === 'medium'
                        ? 'bg-amber-50 text-amber-600'
                        : 'bg-neutral-50 text-neutral-600'
                    }`}>
                      <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                        <path d="M2 10.5a1.5 1.5 0 113 0v6a1.5 1.5 0 01-3 0v-6zM6 10.333v5.43a2 2 0 001.106 1.79l.05.025A4 4 0 008.943 18h5.416a2 2 0 001.962-1.608l1.2-6A2 2 0 0015.56 8H12V4a2 2 0 00-2-2 1 1 0 00-1 1v.667a4 4 0 01-.8 2.4L6.8 7.933a4 4 0 00-.8 2.4z" />
                      </svg>
                      {virality.charAt(0).toUpperCase() + virality.slice(1)}
                    </span>

                    {/* Word Count */}
                    <span className="text-xs text-neutral-500 flex items-center gap-1">
                      <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                      </svg>
                      {wordCount} words
                    </span>
                  </div>

                  {/* Date */}
                  <span className="text-xs text-neutral-500">
                    {new Date(article.date || article.created_at).toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric'
                    })}
                  </span>
                </div>
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}
