'use client'

import Link from 'next/link'
import { useAdHocCreateHref } from '@/components/dashboard/AdHocCreateProvider'

interface Run {
  id: string
  status: string
  created_at: string
  completed_at?: string
  news?: {
    title: string
  }
  format_specs?: {
    spec_name: string
    format: string
  }
}

interface ContentPipelineProps {
  inProgressRuns: Run[]
  completedRuns: Run[]
}

export function ContentPipeline({ inProgressRuns, completedRuns }: ContentPipelineProps) {
  const recentCompleted = completedRuns.slice(0, 3)
  const hasContent = inProgressRuns.length > 0 || recentCompleted.length > 0
  // Phase 1.5 (D2) — staff go to the agentic home; non-staff keep the wizard. (?run= is vestigial today.)
  const createHref = useAdHocCreateHref('/dashboard/create')

  const getStatusLabel = (status: string): string => {
    const labels: Record<string, string> = {
      pending: 'Starting...',
      generating: 'Generating content...',
      failed: 'Failed - click to retry'
    }
    return labels[status] || 'In progress'
  }

  const getTimeAgo = (dateStr: string): string => {
    const date = new Date(dateStr)
    const now = new Date()
    const diffMs = now.getTime() - date.getTime()
    const diffMins = Math.floor(diffMs / 60000)
    const diffHours = Math.floor(diffMins / 60)
    const diffDays = Math.floor(diffHours / 24)

    if (diffMins < 1) return 'Just now'
    if (diffMins < 60) return `${diffMins}m ago`
    if (diffHours < 24) return `${diffHours}h ago`
    if (diffDays < 7) return `${diffDays}d ago`
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  }

  return (
    <div className="glass-card rounded-2xl p-6 shadow-sm h-full">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg font-semibold text-foreground">Your Pipeline</h2>
        {completedRuns.length > 3 && (
          <Link
            href="/mission-control"
            className="text-sm text-brand hover:text-brand/80 font-medium transition-colors"
          >
            View all
          </Link>
        )}
      </div>

      {!hasContent ? (
        <div className="py-12 text-center">
          <div className="w-12 h-12 bg-muted rounded-full flex items-center justify-center mx-auto mb-3">
            <svg className="w-6 h-6 text-muted-foreground" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
            </svg>
          </div>
          <p className="text-muted-foreground text-sm mb-1">No content in progress</p>
          <p className="text-muted-foreground text-xs">Select an article to start creating</p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* In Progress Section */}
          {inProgressRuns.length > 0 && (
            <div>
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">In Progress</p>
              <div className="space-y-2">
                {inProgressRuns.map((run) => (
                  <Link
                    key={run.id}
                    href={createHref}
                    className="group flex items-center gap-3 p-3 rounded-xl hover:bg-white/60 border border-transparent hover:border-brand/20 transition-smooth"
                  >
                    {/* Status dot with pulse */}
                    <div className="relative flex-shrink-0">
                      <div className="w-2.5 h-2.5 rounded-full bg-amber-400 status-dot-pulse" />
                    </div>

                    {/* Content */}
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-foreground text-sm truncate group-hover:text-brand transition-colors">
                        {run.news?.title || 'Untitled'}
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {getStatusLabel(run.status)}
                      </p>
                    </div>

                    {/* Time & Action */}
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <span className="text-xs text-muted-foreground">{getTimeAgo(run.created_at)}</span>
                      <span className="text-xs text-brand font-medium opacity-0 group-hover:opacity-100 transition-opacity">
                        Continue
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          )}

          {/* Completed Section */}
          {recentCompleted.length > 0 && (
            <div>
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">Recently Completed</p>
              <div className="space-y-2">
                {recentCompleted.map((run) => (
                  <Link
                    key={run.id}
                    href={`/dashboard/history/${run.id}`}
                    className="group flex items-center gap-3 p-3 rounded-xl hover:bg-white/60 border border-transparent hover:border-brand/20 transition-smooth"
                  >
                    {/* Status check */}
                    <div className="flex-shrink-0">
                      <div className="w-5 h-5 rounded-full bg-emerald-100 flex items-center justify-center">
                        <svg className="w-3 h-3 text-emerald-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                        </svg>
                      </div>
                    </div>

                    {/* Content */}
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-foreground text-sm truncate group-hover:text-brand transition-colors">
                        {run.news?.title || 'Untitled'}
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {run.format_specs?.spec_name || 'Content'}
                      </p>
                    </div>

                    {/* Time */}
                    <span className="text-xs text-muted-foreground flex-shrink-0">
                      {getTimeAgo(run.completed_at || run.created_at)}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
