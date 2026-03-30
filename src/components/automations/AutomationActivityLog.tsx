'use client'

import { useState } from 'react'

interface ActivityEntry {
  id: string
  type: string
  title: string
  message: string
  created_at: string
  related_run_id?: string
}

interface AutomationActivityLogProps {
  entries: ActivityEntry[]
}

function formatRelativeTime(dateStr: string) {
  const date = new Date(dateStr)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffMins = Math.floor(diffMs / 60000)
  const diffHours = Math.floor(diffMins / 60)
  const diffDays = Math.floor(diffHours / 24)

  if (diffMins < 60) return `${diffMins}m ago`
  if (diffHours < 24) return `${diffHours}h ago`
  return `${diffDays}d ago`
}

function getEntryIcon(type: string) {
  if (type === 'automation_failed') {
    return (
      <div className="w-6 h-6 rounded-full bg-destructive/10 flex items-center justify-center flex-shrink-0">
        <svg className="w-3.5 h-3.5 text-destructive" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </div>
    )
  }
  // system = skipped
  return (
    <div className="w-6 h-6 rounded-full bg-muted flex items-center justify-center flex-shrink-0">
      <svg className="w-3.5 h-3.5 text-muted-foreground" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    </div>
  )
}

export function AutomationActivityLog({ entries }: AutomationActivityLogProps) {
  const [isExpanded, setIsExpanded] = useState(false)

  if (entries.length === 0) return null

  return (
    <div className="mt-6">
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors mb-3"
      >
        <svg
          className={`w-4 h-4 transition-transform ${isExpanded ? 'rotate-90' : ''}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
        </svg>
        Warnings ({entries.length})
      </button>

      {isExpanded && (
        <div className="glass-card rounded-xl p-4 space-y-3">
          {entries.map((entry) => (
            <div key={entry.id} className="flex items-start gap-3">
              {getEntryIcon(entry.type)}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-foreground">{entry.title}</p>
                <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{entry.message}</p>
              </div>
              <span className="text-xs text-muted-foreground flex-shrink-0">
                {formatRelativeTime(entry.created_at)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
