'use client'

import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { findFeaturedModel, videoReferenceRules } from '@/lib/studio/models'
import type { StudioJobView } from '@/lib/studio/types'
import { formatEta, formatUsd } from './api'
import { MediaPreview } from './MediaPreview'
import { ui } from './theme'

function elapsedSeconds(job: StudioJobView): number {
  const from = job.submittedAt ?? job.createdAt
  return Math.max(0, (Date.now() - new Date(from).getTime()) / 1000)
}

export function progressPercent(job: StudioJobView): number {
  if (job.status === 'saving') return 95
  if (job.status !== 'rendering' || !job.etaSeconds) return 0
  return Math.min(92, Math.round((elapsedSeconds(job) / job.etaSeconds) * 100))
}

export function statusLine(job: StudioJobView): string {
  if (job.status === 'waiting') return job.queuePosition ? `${ordinal(job.queuePosition)} in line` : 'Waiting for a slot'
  if (job.status === 'rendering') {
    const left = job.etaSeconds ? Math.max(0, job.etaSeconds - elapsedSeconds(job)) : null
    return left === null ? `Rendering with ${job.modelTitle}` : left < 15 ? 'Almost there' : `${formatEta(left)} left`
  }
  if (job.status === 'saving') return 'Saving to the team gallery'
  if (job.status === 'ready') return 'Ready'
  if (job.status === 'canceled') return 'Canceled'
  if (job.status === 'unconfirmed') return 'Not confirmed by Higgsfield'
  return 'Could not finish'
}

/** The honest in-progress card: what is happening, how long, and a way out. */
export function ProgressCard({
  job,
  onCancel,
  large = false,
}: {
  job: StudioJobView
  onCancel?: (job: StudioJobView) => void
  large?: boolean
}) {
  const pct = progressPercent(job)
  const waiting = job.status === 'waiting'
  return (
    <div className={cn('flex gap-4 rounded-2xl p-4', ui.card, large ? 'p-5' : '')}>
      <div className={cn('shrink-0 overflow-hidden rounded-xl', large ? 'h-[170px] w-[300px]' : 'h-[84px] w-[148px]')}>
        {job.inputAssets[0] ? (
          <MediaPreview asset={job.inputAssets[0]} className="h-full w-full opacity-70" />
        ) : (
          <div className={cn('flex h-full w-full flex-col items-center justify-center gap-2', ui.placeholder)}>
            {waiting ? (
              <div className={cn(ui.display, 'text-4xl leading-none')}>{job.queuePosition ? ordinal(job.queuePosition) : '…'}</div>
            ) : (
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
            )}
            <div className={cn('text-xs', ui.muted)}>{waiting ? 'in line' : 'frames arriving'}</div>
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <div className={cn('truncate', large ? 'type-title-md' : 'text-sm font-semibold')}>
            {waiting ? `Waiting for a slot · ${job.modelTitle}` : `Rendering with ${job.modelTitle}`}
          </div>
          <div className={cn('shrink-0 type-label-sm', waiting ? ui.muted : ui.warning)}>{waiting ? formatEta(job.etaSeconds) : statusLine(job)}</div>
        </div>
        <div className={cn('truncate type-label-sm', ui.muted)}>{job.prompt}</div>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div className={cn('h-1.5 rounded-full transition-[width] duration-1000', waiting ? 'bg-muted' : 'bg-primary')} style={{ width: `${pct}%` }} />
        </div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            <span className={ui.chip}>{optionSummary(job)}</span>
            <span className={ui.chip}>{formatUsd(job.costEstimateUsd)}</span>
            <span className={ui.chip}>{job.creatorName}</span>
          </div>
          {onCancel && (job.status === 'waiting' || job.status === 'rendering') ? (
            <Button type="button" kind="secondary" onClick={() => onCancel(job)} className={cn(ui.fitSm, 'shrink-0', ui.muted, 'hover:text-foreground')}>
              {waiting ? 'Leave line' : 'Cancel'}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}

export function optionSummary(job: StudioJobView): string {
  const o = job.options
  const parts: string[] = []
  if (typeof o.aspect_ratio === 'string') parts.push(o.aspect_ratio)
  if (typeof o.duration === 'number') parts.push(`${o.duration} s`)
  if (typeof o.resolution === 'string') parts.push(o.resolution.toUpperCase())
  // Beside a reference video Kling makes no new sound; the clip's own can carry over (ENG-833).
  const model = findFeaturedModel(job.modelId)
  const kindOf = new Map(job.inputAssets.map((a) => [a.id, a.kind]))
  if (model && videoReferenceRules(model, job.inputs.map((i) => ({ role: i.role, kind: kindOf.get(i.assetId) })))) {
    // Sound off saves it silent (ENG-838).
    if (o.sound !== 'off') parts.push('clip’s sound')
  }
  else if (o.generate_audio === true || o.sound === 'on') parts.push('sound')
  // Motion Control keeps the motion video's own sound unless it is turned off (ENG-834).
  if (o.keep_original_sound === 'yes') parts.push('video’s sound')
  if (o.character_orientation === 'image') parts.push('faces like the picture')
  if (o.pro === true) parts.push('pro')
  return parts.join(' · ') || job.modelTitle
}

export function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`
}
