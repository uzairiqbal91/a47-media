'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { AutomationWithRelations } from '@/types/database'
import { Pencil, Trash2, Clock, Play, Loader2 } from 'lucide-react'

interface AutomationCardProps {
  automation: AutomationWithRelations
  onToggle: (id: string) => void
  onDelete: (id: string) => void
  onRunNow?: (id: string) => void
  isRunning?: boolean
}

export function AutomationCard({ automation, onToggle, onDelete, onRunNow, isRunning }: AutomationCardProps) {
  const router = useRouter()
  const isActive = automation.status === 'active'
  const detailUrl = `/dashboard/automations/${automation.id}`

  // Format schedule display
  const getScheduleText = () => {
    if (automation.schedule_type === 'hourly') {
      return 'Every hour'
    }
    if (automation.schedule_time) {
      // Convert HH:MM:SS to readable format
      const [hours, minutes] = automation.schedule_time.split(':')
      const hour = parseInt(hours)
      const ampm = hour >= 12 ? 'PM' : 'AM'
      const displayHour = hour % 12 || 12
      return `Daily at ${displayHour}:${minutes} ${ampm}`
    }
    return 'Daily'
  }

  // Format last run time
  const getLastRunText = () => {
    if (!automation.last_run_at) return 'Never'
    const lastRun = new Date(automation.last_run_at)
    const now = new Date()
    const diffMs = now.getTime() - lastRun.getTime()
    const diffMins = Math.floor(diffMs / 60000)
    const diffHours = Math.floor(diffMins / 60)
    const diffDays = Math.floor(diffHours / 24)

    if (diffMins < 60) return `${diffMins}m ago`
    if (diffHours < 24) return `${diffHours}h ago`
    return `${diffDays}d ago`
  }

  // Get criteria summary
  const getCriteriaSummary = () => {
    const criteria = automation.selection_criteria
    const parts: string[] = []

    if (criteria.categories?.length) {
      parts.push(criteria.categories.slice(0, 2).join(', '))
    }
    if (criteria.keywords?.length) {
      parts.push(`Keywords: ${criteria.keywords.slice(0, 2).join(', ')}`)
    }
    if (criteria.min_trending_velocity) {
      parts.push(`${criteria.min_trending_velocity}+ velocity`)
    }

    return parts.length > 0 ? parts.join(' • ') : 'No criteria set'
  }

  return (
    <div
      role="link"
      tabIndex={0}
      onClick={() => router.push(detailUrl)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); router.push(detailUrl) } }}
      className="relative block rounded-lg border bg-card overflow-hidden hover:shadow-xl transition-all duration-300 group cursor-pointer"
    >
      {/* Running Overlay */}
      {isRunning && (
        <div className="absolute inset-0 z-10 bg-card/80 flex flex-col items-center justify-center gap-2">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
          <p className="text-sm font-medium text-foreground">Running automation...</p>
        </div>
      )}

      {/* Header */}
      <div className="p-6 pb-4">
        <div className="flex items-start justify-between mb-3">
          <div className="flex items-center gap-3">
            {/* Status Indicator */}
            <div className={`w-3 h-3 rounded-full ${isActive ? 'bg-primary' : 'bg-muted-foreground/30'}`} />
            <h3 className="font-bold text-lg text-foreground group-hover:text-primary transition-colors">{automation.name}</h3>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            {onRunNow && (
              <button
                onClick={() => onRunNow(automation.id)}
                disabled={isRunning}
                className="p-2 text-muted-foreground hover:text-primary transition-colors disabled:opacity-50"
                title="Run Now"
              >
                {isRunning ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
              </button>
            )}
            <Link
              href={`${detailUrl}?tab=settings`}
              className="p-2 text-muted-foreground hover:text-primary transition-colors"
              title="Edit"
            >
              <Pencil className="w-4 h-4" />
            </Link>
            <button
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); onDelete(automation.id) }}
              className="p-2 text-muted-foreground hover:text-destructive transition-colors"
              title="Delete"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Format Badge */}
        <div className="flex items-center gap-2 mb-4">
          <span className="px-3 py-1 bg-primary/10 text-primary text-xs font-semibold rounded-full">
            {automation.format_specs?.spec_name || 'Unknown Format'}
          </span>
          <span className="px-3 py-1 bg-muted text-muted-foreground text-xs font-semibold rounded-full">
            {automation.format_specs?.format || 'unknown'}
          </span>
        </div>

        {/* Schedule */}
        <div className="flex items-center gap-2 text-sm text-muted-foreground mb-2">
          <Clock className="w-4 h-4" />
          {getScheduleText()}
        </div>

        {/* Criteria Summary */}
        <p className="text-sm text-muted-foreground line-clamp-2">
          {getCriteriaSummary()}
        </p>
      </div>

      {/* Footer */}
      <div className="px-6 py-4 bg-muted/50 border-t border flex items-center justify-between">
        <div className="flex items-center gap-4 text-sm text-muted-foreground">
          <span>Last: {getLastRunText()}</span>
          <span>•</span>
          <span>{automation.run_count || 0} {(automation.run_count || 0) === 1 ? 'run' : 'runs'}</span>
        </div>

        {/* Toggle Switch */}
        <button
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); onToggle(automation.id) }}
          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
            isActive ? 'bg-primary' : 'bg-muted-foreground/30'
          }`}
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
              isActive ? 'translate-x-6' : 'translate-x-1'
            }`}
          />
        </button>
      </div>
    </div>
  )
}
