'use client'

import { cn } from '@/lib/utils'
import { Check, AlertTriangle, X } from 'lucide-react'

interface ConfidenceBadgeProps {
  score: number | null
  reviewStatus: string
  className?: string
}

export function ConfidenceBadge({ score, reviewStatus, className }: ConfidenceBadgeProps) {
  if (reviewStatus === 'published') {
    return (
      <div className={cn('flex items-center gap-1 text-[13px] font-bold text-teal-600', className)}>
        <Check className="h-3.5 w-3.5" />
        {score != null ? `${Math.round(score)}%` : 'Published'}
      </div>
    )
  }

  if (reviewStatus === 'rejected') {
    return (
      <div className={cn('flex items-center gap-1 text-[13px] font-bold text-destructive', className)}>
        <X className="h-3.5 w-3.5" />
        {score != null ? `${Math.round(score)}%` : 'Rejected'}
      </div>
    )
  }

  if (score == null) {
    return (
      <div className={cn('text-[13px] font-bold text-muted-foreground', className)}>
        --
      </div>
    )
  }

  const rounded = Math.round(score)

  if (rounded >= 85) {
    return (
      <div className={cn('flex items-center gap-1 text-[13px] font-bold text-teal-600', className)}>
        <Check className="h-3.5 w-3.5" />
        {rounded}%
      </div>
    )
  }

  if (rounded >= 60) {
    return (
      <div className={cn('flex items-center gap-1 text-[13px] font-bold text-amber-600', className)}>
        <AlertTriangle className="h-3.5 w-3.5" />
        {rounded}%
      </div>
    )
  }

  return (
    <div className={cn('flex items-center gap-1 text-[13px] font-bold text-destructive', className)}>
      <X className="h-3.5 w-3.5" />
      {rounded}%
    </div>
  )
}
