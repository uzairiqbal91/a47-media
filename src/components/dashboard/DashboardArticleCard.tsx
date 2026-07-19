'use client'

import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { Clock, ChevronRight, Calendar, ShieldCheck } from 'lucide-react'
import type { WizardArticle } from '@/types/wizard'
import { useAgenticHome } from '@/components/dashboard/AdHocCreateProvider'

function formatRelativeTime(dateStr: string | null | undefined): string {
  if (!dateStr) return ''
  const date = new Date(dateStr)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
  const diffDays = Math.floor(diffHours / 24)

  if (diffHours < 1) return 'Just now'
  if (diffHours < 24) return `${diffHours}h ago`
  if (diffDays < 7) return `${diffDays}d ago`
  return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function getTrendingLabel(velocity: string | null | undefined): string | null {
  if (!velocity) return null
  const lower = velocity.toLowerCase()
  if (lower.includes('high') || lower.includes('explosive')) return 'High'
  if (lower.includes('medium') || lower.includes('moderate')) return 'Medium'
  if (lower.includes('low')) return 'Low'
  return null
}

export function DashboardArticleCard({ article, compact = false }: { article: WizardArticle; compact?: boolean }) {
  const router = useRouter()
  // Phase 1.5 (D2) — staff quick-create lands in the agentic home; non-staff keep the wizard.
  const agenticHome = useAgenticHome()
  const trendingLabel = getTrendingLabel(article.trending_velocity)

  const handleCardClick = () => {
    router.push(`/dashboard/articles/${article.news_id}?from=dashboard`)
  }

  const handleQuickCreate = (e: React.MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
    router.push(agenticHome ?? `/dashboard/create?article=${article.news_id}`)
  }

  return (
    <div
      onClick={handleCardClick}
      className="group relative flex flex-col rounded-[4px] border border-border bg-card overflow-hidden shadow-sm hover:shadow-xl transition-all duration-300 h-full cursor-pointer"
    >
      {/* Quick-create — slide in from right */}
      <div
        className="absolute right-3 top-1/2 -translate-y-1/2 z-30 opacity-0 translate-x-4 pointer-events-none group-hover:pointer-events-auto group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-300 ease-out hidden md:flex"
        onClick={handleQuickCreate}
      >
        <div className="bg-primary hover:bg-primary/85 text-white h-9 w-9 rounded-full flex items-center justify-center shadow-lg transition-transform hover:scale-105">
          <ChevronRight className="h-5 w-5" />
        </div>
      </div>

      {/* Image */}
      <div className={`relative ${compact ? 'aspect-[16/10]' : 'aspect-video'} overflow-hidden bg-muted flex-shrink-0`}>
        {article.image_scrape_url ? (
          <Image
            src={article.image_scrape_url}
            alt=""
            fill
            className="object-cover transition-transform duration-700 group-hover:scale-105"
            sizes="(max-width: 640px) 50vw, (max-width: 1024px) 50vw, 33vw"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <Calendar className="w-8 h-8 text-muted-foreground/40" />
          </div>
        )}

        {/* Badges */}
        <div className="absolute top-2 left-2 z-10 flex gap-1">
          {article.source_type === 'user_topic' && (
            <div className="bg-primary/90 backdrop-blur-sm px-2 py-0.5 rounded-[16px] shadow-sm">
              <p className="text-[10px] font-sans font-semibold text-white">AI-synthesized</p>
            </div>
          )}
          {article.category && (
            <div className="bg-card/90 backdrop-blur-sm border border-border px-2 py-0.5 rounded-[16px] shadow-sm">
              <p className="text-[10px] font-sans font-medium text-card-foreground">{article.category}</p>
            </div>
          )}
        </div>
      </div>

      {/* Content */}
      <div className="p-4 flex flex-col gap-3 flex-grow bg-card group-hover:bg-card/95 transition-colors">
        <div className="space-y-2 flex-grow">
          <h3 className="font-display font-bold text-lg leading-tight text-foreground group-hover:text-primary transition-colors line-clamp-3">
            {article.title}
          </h3>
          {!compact && article.summary && (
            <p className="font-sans font-medium text-xs text-muted-foreground line-clamp-2 leading-relaxed">
              {article.summary}
            </p>
          )}
        </div>

        {/* Meta Row */}
        <div className="pt-2 mt-auto border-t border-border flex items-center justify-between">
          <p className="text-[10px] text-muted-foreground flex items-center gap-1.5 font-sans">
            <Clock className="w-3 h-3" />
            {formatRelativeTime(article.date || article.created_at)}
          </p>
          <div className="flex items-center gap-2">
            {trendingLabel && (
              <span className={`text-[10px] font-bold font-sans ${
                trendingLabel === 'High' ? 'text-primary' :
                trendingLabel === 'Medium' ? 'text-amber-500' :
                'text-muted-foreground'
              }`}>
                {trendingLabel}
              </span>
            )}
            {article.sonar_vs_grok && (
              <span className="text-[10px] font-bold flex items-center gap-1 text-emerald-600">
                <ShieldCheck className="w-3 h-3" />
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
