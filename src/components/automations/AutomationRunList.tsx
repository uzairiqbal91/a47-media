'use client'

import Link from 'next/link'

interface RunData {
  id: string
  status: string
  skip_reason?: string
  created_at: string
  completed_at?: string
  selected_angle_index?: number
  news: { news_id: string; title: string; category?: string } | null
  format_specs: { id: string; spec_name: string; format: string } | null
  content_outputs: { id: string; status: string }[] | null
}

interface AutomationRunListProps {
  runs: RunData[]
  totalRuns: number
  onLoadMore: () => void
  hasMore: boolean
}

const STALE_THRESHOLD_MS = 10 * 60 * 1000 // 10 minutes

function getDisplayStatus(run: RunData): { label: string; classes: string; isStale: boolean } {
  if (run.status === 'completed') {
    return { label: 'Completed', classes: 'bg-emerald-100 text-emerald-700', isStale: false }
  }
  if (run.status === 'failed') {
    return { label: 'Failed', classes: 'bg-destructive/10 text-destructive', isStale: false }
  }
  if (run.status === 'skipped') {
    return { label: 'Skipped', classes: 'bg-slate-100 text-slate-600', isStale: false }
  }
  if (run.status === 'generating' || run.status === 'complete') {
    const createdAt = new Date(run.created_at).getTime()
    const isStale = Date.now() - createdAt > STALE_THRESHOLD_MS
    if (isStale) {
      return { label: 'Failed (timed out)', classes: 'bg-destructive/10 text-destructive', isStale: true }
    }
    return { label: 'Generating', classes: 'bg-amber-100 text-amber-700', isStale: false }
  }
  if (run.status === 'pending') {
    return { label: 'Pending', classes: 'bg-muted text-muted-foreground', isStale: false }
  }
  return { label: run.status, classes: 'bg-muted text-muted-foreground', isStale: false }
}

function formatDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function AutomationRunList({ runs, totalRuns, onLoadMore, hasMore }: AutomationRunListProps) {
  if (runs.length === 0) {
    return (
      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 p-12 shadow-lg shadow-black/5 text-center">
        <div className="w-16 h-16 bg-muted rounded-full flex items-center justify-center mx-auto mb-4">
          <svg className="w-8 h-8 text-muted-foreground" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
        </div>
        <h3 className="text-lg font-semibold text-muted-foreground mb-2">No runs yet</h3>
        <p className="text-muted-foreground text-sm">
          This automation hasn&apos;t executed yet. Runs will appear here once the scheduler triggers it.
        </p>
      </div>
    )
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-medium text-muted-foreground">
          {totalRuns} {totalRuns === 1 ? 'run' : 'runs'}
        </h3>
      </div>

      <div className="space-y-3">
        {runs.map((run) => {
          const { label, classes, isStale } = getDisplayStatus(run)
          const isClickable = run.status === 'completed'
          const isGenerating = (run.status === 'generating' || run.status === 'complete') && !isStale
          const article = run.news
          const format = run.format_specs

          const cardContent = (
            <div className="flex items-start justify-between gap-4">
              <div className="flex-1 min-w-0">
                <h4 className={`text-base font-semibold text-foreground mb-1.5 line-clamp-2 ${isClickable ? 'group-hover:text-brand transition-colors' : ''}`}>
                  {run.status === 'skipped' && !article ? 'No article matched' : (article?.title || 'Untitled Article')}
                </h4>

                {run.skip_reason && (
                  <p className="text-xs text-slate-500 mb-1.5">{run.skip_reason}</p>
                )}

                <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                  {format && (
                    <div className="flex items-center gap-1.5">
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 4v16M17 4v16M3 8h4m10 0h4M3 12h18M3 16h4m10 0h4M4 20h16a1 1 0 001-1V5a1 1 0 00-1-1H4a1 1 0 00-1 1v14a1 1 0 001 1z" />
                      </svg>
                      <span>{format.spec_name}</span>
                    </div>
                  )}

                  {article?.category && (
                    <span className="px-2 py-0.5 bg-muted text-muted-foreground rounded-lg text-xs font-medium">
                      {article.category}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-col items-end gap-2 flex-shrink-0">
                <span className={`px-3 py-1 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 ${classes}`}>
                  {isGenerating && (
                    <span className="w-2 h-2 rounded-full bg-amber-500 status-dot-pulse" />
                  )}
                  {label}
                </span>
                <span className="text-sm text-muted-foreground">
                  {formatDate(run.completed_at || run.created_at)}
                </span>
              </div>
            </div>
          )

          if (isClickable) {
            return (
              <Link
                key={run.id}
                href={`/dashboard/history/${run.id}`}
                className="block glass-card rounded-2xl shadow-sm card-lift border-glow-hover p-5 group"
              >
                {cardContent}
              </Link>
            )
          }

          return (
            <div
              key={run.id}
              className="glass-card rounded-2xl shadow-sm p-5 opacity-80"
            >
              {cardContent}
            </div>
          )
        })}
      </div>

      {hasMore && (
        <div className="flex justify-center mt-6">
          <button
            onClick={onLoadMore}
            className="glass-card hover:bg-white/80 rounded-xl px-8 py-3 text-sm font-medium text-muted-foreground hover:text-brand transition-smooth shadow-sm flex items-center gap-2"
          >
            Load More
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
        </div>
      )}
    </div>
  )
}
