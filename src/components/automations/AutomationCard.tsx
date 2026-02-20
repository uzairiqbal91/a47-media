'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { AutomationWithRelations } from '@/types/database'

interface AutomationCardProps {
  automation: AutomationWithRelations
  onToggle: (id: string) => void
  onDelete: (id: string) => void
}

export function AutomationCard({ automation, onToggle, onDelete }: AutomationCardProps) {
  const router = useRouter()
  const isActive = automation.status === 'active'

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
    <Link
      href={`/dashboard/automations/${automation.id}`}
      className="block bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 overflow-hidden hover:shadow-xl transition-all duration-300 group"
    >
      {/* Header */}
      <div className="p-6 pb-4">
        <div className="flex items-start justify-between mb-3">
          <div className="flex items-center gap-3">
            {/* Status Indicator */}
            <div className={`w-3 h-3 rounded-full ${isActive ? 'bg-emerald-500' : 'bg-neutral-300'}`} />
            <h3 className="font-bold text-lg text-neutral-900 group-hover:text-brand transition-colors">{automation.name}</h3>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-2">
            <span
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); router.push(`/dashboard/automations/${automation.id}?tab=settings`) }}
              className="p-2 text-neutral-500 hover:text-brand transition-colors cursor-pointer"
              title="Edit"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
              </svg>
            </span>
            <button
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); onDelete(automation.id) }}
              className="p-2 text-neutral-500 hover:text-red-500 transition-colors"
              title="Delete"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
            </button>
          </div>
        </div>

        {/* Format Badge */}
        <div className="flex items-center gap-2 mb-4">
          <span className="px-3 py-1 bg-brand/10 text-brand text-xs font-semibold rounded-full">
            {automation.format_specs?.spec_name || 'Unknown Format'}
          </span>
          <span className="px-3 py-1 bg-neutral-100 text-neutral-600 text-xs font-semibold rounded-full">
            {automation.format_specs?.format || 'unknown'}
          </span>
        </div>

        {/* Schedule */}
        <div className="flex items-center gap-2 text-sm text-neutral-600 mb-2">
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          {getScheduleText()}
        </div>

        {/* Criteria Summary */}
        <p className="text-sm text-neutral-500 line-clamp-2">
          {getCriteriaSummary()}
        </p>
      </div>

      {/* Footer */}
      <div className="px-6 py-4 bg-neutral-50 border-t border-neutral-200 flex items-center justify-between">
        <div className="flex items-center gap-4 text-sm text-neutral-500">
          <span>Last: {getLastRunText()}</span>
          <span>•</span>
          <span>{automation.run_count || 0} {(automation.run_count || 0) === 1 ? 'run' : 'runs'}</span>
        </div>

        {/* Toggle Switch */}
        <button
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); onToggle(automation.id) }}
          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
            isActive ? 'bg-emerald-500' : 'bg-neutral-300'
          }`}
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
              isActive ? 'translate-x-6' : 'translate-x-1'
            }`}
          />
        </button>
      </div>
    </Link>
  )
}
