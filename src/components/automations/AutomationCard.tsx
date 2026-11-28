'use client'

import type { AutomationWithRelations } from '@/types/database'
import { isEvergreenBeat } from '@/lib/automation/evergreen-beat'
import { currentRunNote } from '@/lib/automation/slot-note'
import { makesLabel, readAutomationOutput } from '@/lib/automation/output-type-labels'
import { Trash2, Clock, Play, Loader2, Pencil } from 'lucide-react'

interface AutomationCardProps {
  automation: AutomationWithRelations
  onToggle: (id: string) => void
  onDelete: (id: string) => void
  onEdit?: (id: string) => void
  onRunNow?: (id: string) => void
  isRunning?: boolean
  highlighted?: boolean
}

/**
 * Workspace automation card (dashboard-consolidation Phase 2, U11). An automation is now an
 * instruction + a schedule, fully managed inside the workspace Automations tab — there is no
 * dashboard-level detail page anymore, so the card is self-contained (run / toggle / delete).
 */
export function AutomationCard({ automation, onToggle, onDelete, onEdit, onRunNow, isRunning, highlighted }: AutomationCardProps) {
  const isActive = automation.status === 'active'
  const instruction = automation.selection_criteria?.instruction?.trim()
  const output = readAutomationOutput(automation)
  const makesAd = output.type === 'ad'
  const makesVideo = output.type === 'ad' || output.type === 'story'
  const outputBadge = makesLabel(output)
  // ENG-2438: a scheduled run's "waiting" note reads in the past tense once its hour has gone.
  const skipNote = currentRunNote(automation)
  const didNotStart = Boolean(skipNote && /^(This ad did not run|This post did not run|This story video did not run)/.test(skipNote))
  const failedLine = skipNote && !didNotStart ? skipNote : null
  const waitingUntil = isActive && makesVideo && automation.ad_wait_next_at && !didNotStart
    ? new Date(automation.ad_wait_next_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : null

  // Format schedule display
  const getScheduleText = () => {
    if (automation.schedule_type === 'hourly') {
      return 'Every hour'
    }
    const prefix = automation.schedule_type === 'weekly' ? 'Weekly' : 'Daily'
    if (automation.schedule_time) {
      const [hours, minutes] = automation.schedule_time.split(':')
      const hour = parseInt(hours)
      const ampm = hour >= 12 ? 'PM' : 'AM'
      const displayHour = hour % 12 || 12
      return `${prefix} at ${displayHour}:${minutes} ${ampm}`
    }
    return prefix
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

  return (
    <div
      id={`automation-${automation.id}`}
      className={`relative block rounded-lg border bg-card overflow-hidden hover:border-foreground/30 transition-colors group ${highlighted ? 'border-primary ring-2 ring-primary' : ''}`}
    >
      {/* Running Overlay */}
      {isRunning && (
        <div className="absolute inset-0 z-10 bg-card/80 flex flex-col items-center justify-center gap-2">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
          <p className="text-sm font-medium text-foreground">Starting run…</p>
        </div>
      )}

      <div className="p-6 pb-4">
        <div className="flex items-start justify-between mb-3">
          <div className="flex items-center gap-3 min-w-0">
            {/* Status Indicator */}
            <div className={`w-3 h-3 rounded-full flex-shrink-0 ${isActive ? 'bg-primary' : 'bg-muted-foreground/30'}`} />
            <h3 className="font-bold text-lg text-foreground truncate">{automation.name}</h3>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-1 flex-shrink-0">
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
            {onEdit && (
              <button
                onClick={() => onEdit(automation.id)}
                className="p-2 text-muted-foreground hover:text-primary transition-colors"
                title="Edit"
              >
                <Pencil className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={() => onDelete(automation.id)}
              className="p-2 text-muted-foreground hover:text-destructive transition-colors"
              title="Delete"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Schedule */}
        <div className="flex items-center gap-2 text-sm text-muted-foreground mb-3">
          <Clock className="w-4 h-4" />
          {getScheduleText()}
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs">{outputBadge}</span>
          {isEvergreenBeat(automation.selection_criteria) && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs">Evergreen beat</span>
          )}
        </div>
        {makesAd && automation.ad_product_url && (
          <p className="mb-3 truncate text-xs text-muted-foreground">{automation.ad_product_url}</p>
        )}

        {/* Instruction / series theme */}
        <p className="text-sm text-foreground line-clamp-3">
          {instruction || (
            <span className="text-muted-foreground italic">
              {output.type === 'story' ? 'No series theme set' : 'No instruction set'}
            </span>
          )}
        </p>

        {/* ENG-2243: a video run waiting for a free slot, or why the last one did not start */}
        {(waitingUntil || didNotStart) && (
          <p className="mt-3 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
            {waitingUntil
              ? `Waiting for a free video slot. Tries again at ${waitingUntil}.`
              : skipNote}
          </p>
        )}
      </div>

      <div className="px-6 py-4 bg-muted/50 border-t border flex items-center justify-between">
        <div className="flex flex-col gap-1 text-sm text-muted-foreground">
          <div className="flex items-center gap-4">
            <span>Last: {getLastRunText()}</span>
            <span>•</span>
            <span>{automation.run_count || 0} {(automation.run_count || 0) === 1 ? 'run' : 'runs'}</span>
          </div>
          {failedLine ? <span>{failedLine}</span> : null}
        </div>

        {/* Toggle Switch */}
        <button
          onClick={() => onToggle(automation.id)}
          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
            isActive ? 'bg-primary' : 'bg-muted-foreground/30'
          }`}
          title={isActive ? 'Pause automation' : 'Activate automation'}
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
