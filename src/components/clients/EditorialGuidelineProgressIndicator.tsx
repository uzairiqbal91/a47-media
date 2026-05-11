'use client'

import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * Non-blocking inline progress indicator for the long-running editorial
 * guideline operations — Seeder, Question Generator, Transcript Extractor
 * (U7, requirement R26).
 *
 * Surfaces a small spinner + status label above the editor without modal'ing
 * the page so the AM can keep reading the current draft while the next-state
 * computation runs in the background. Returns `null` when `isRunning=false`
 * so callers can render it unconditionally.
 *
 * Per repo research there is no shadcn `Progress` primitive — spinner +
 * status text is the established precedent (matches the `Loader2` usage in
 * `LensVersionHistoryList`, `MasterLensEditor`, etc.). If the seeder
 * consistently exceeds 60s in practice, revisit with a determinate bar.
 */
export interface EditorialGuidelineProgressIndicatorProps {
  isRunning: boolean
  label: string
  className?: string
}

export function EditorialGuidelineProgressIndicator({
  isRunning,
  label,
  className,
}: EditorialGuidelineProgressIndicatorProps) {
  if (!isRunning) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'flex items-center gap-2 text-sm text-muted-foreground',
        className
      )}
    >
      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
      <span>{label}</span>
    </div>
  )
}
