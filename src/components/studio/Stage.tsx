'use client'

import { cn } from '@/lib/utils'
import type { StudioAssetView, StudioJobView, StudioOverview } from '@/lib/studio/types'
import { formatUsd, timeAgo } from './api'
import { JobActions } from './JobActions'
import { MediaPreview } from './MediaPreview'
import { ProgressCard, optionSummary } from './ProgressCard'
import { PlainButton } from './PlainButton'
import { ui } from './theme'

function isActive(j: StudioJobView) {
  return j.status === 'waiting' || j.status === 'rendering' || j.status === 'saving'
}

/** The right-hand stage on Create: the selected (or latest) result, then the line. */
export function Stage({
  jobs,
  viewerId,
  overview,
  selectedId,
  onSelect,
  onOpenGallery,
  onUseAsInput,
  onRemix,
  onCancel,
}: {
  jobs: StudioJobView[] | null
  viewerId: string
  overview: StudioOverview | null
  selectedId: string | null
  onSelect: (id: string) => void
  onOpenGallery: () => void
  onUseAsInput: (asset: StudioAssetView, role?: 'start' | 'edit' | 'extend') => void
  onRemix: (job: StudioJobView) => void
  onCancel: (job: StudioJobView) => void
}) {
  const mine = (jobs ?? []).filter((j) => j.createdBy === viewerId)
  const selected = (jobs ?? []).find((j) => j.id === selectedId) ?? mine[0] ?? null
  const myActive = mine.filter(isActive).filter((j) => j.id !== selected?.id)
  const teamActive = (jobs ?? []).filter(isActive).filter((j) => j.createdBy !== viewerId)
  const recent = mine.filter((j) => j.status === 'ready').slice(0, 8)

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
      {jobs === null ? (
        <div className={cn('text-sm', ui.muted)}>Loading…</div>
      ) : !selected ? (
        <EmptyStage />
      ) : isActive(selected) ? (
        <>
          <div className="flex items-baseline gap-3">
            <div className={cn(ui.display, 'text-2xl')}>In progress</div>
            <div className={cn('text-xs', ui.muted)}>You can leave this page. We&apos;ll tell you when it&apos;s ready.</div>
          </div>
          <ProgressCard job={selected} onCancel={onCancel} large />
        </>
      ) : (
        <>
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-baseline gap-3">
              <div className={cn(ui.display, 'text-2xl')}>{selected.status === 'ready' ? 'Result' : 'Did not finish'}</div>
              <div className={cn('text-xs', ui.muted)}>
                {selected.status === 'ready' ? `Ready ${timeAgo(selected.completedAt ?? selected.createdAt)}` : timeAgo(selected.createdAt)}
              </div>
            </div>
            <div className="flex gap-2">
              <span className={cn(ui.chip, ui.ink)}>{selected.modelTitle}</span>
              <span className={ui.chip}>{optionSummary(selected)}</span>
            </div>
          </div>

          {selected.status === 'ready' && selected.assets.length > 0 ? (
            <div className={cn('flex min-h-[320px] flex-1 items-center justify-center overflow-hidden rounded-2xl', selected.assets[0].kind === 'video' ? 'bg-black' : 'bg-muted')}>
              <MediaPreview asset={selected.assets[0]} full className="max-h-[62vh]" />
            </div>
          ) : (
            <div className={cn('flex min-h-[200px] flex-col items-center justify-center gap-2 rounded-2xl p-6 text-center', ui.card)}>
              <div className="type-title-md">{selected.status === 'canceled' ? 'Canceled' : selected.status === 'unconfirmed' ? 'Not confirmed by Higgsfield' : 'Higgsfield could not finish this one'}</div>
              <div className={cn('max-w-md type-label-sm', ui.muted)}>{selected.errorMessage ?? 'Nothing was charged.'}</div>
            </div>
          )}

          {selected.status === 'ready' && selected.errorMessage ? (
            // A ready job's note is why an extension is its new part only (ENG-844).
            <div className={cn('type-label-sm', ui.muted)}>{selected.errorMessage}</div>
          ) : null}

          {selected.assets.length > 1 ? (
            <div className="flex gap-2">
              {selected.assets.map((a) => (
                <MediaPreview key={a.id} asset={a} className="h-16 w-24" />
              ))}
            </div>
          ) : null}

          <div className="flex flex-col gap-2.5">
            <div className="text-sm leading-relaxed">{selected.prompt}</div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className={cn('text-xs', ui.muted)}>
                By {selected.creatorName} · cost {formatUsd(selected.costEstimateUsd)} · saved to the team gallery
              </div>
              <JobActions job={selected} asset={selected.assets[0] ?? null} onUseAsInput={onUseAsInput} onRemix={onRemix} />
            </div>
          </div>
        </>
      )}

      {myActive.length > 0 ? (
        <div className="flex flex-col gap-2">
          <div className={ui.label}>Also in your line</div>
          {myActive.map((j) => (
            <PlainButton key={j.id} type="button" onClick={() => onSelect(j.id)} className="block">
              <ProgressCard job={j} onCancel={onCancel} />
            </PlainButton>
          ))}
        </div>
      ) : null}

      {overview ? (
        <div className="flex flex-col gap-2">
          <div className={ui.label}>
            Whole team right now · {overview.slots.busy} of {overview.slots.max} slots busy
            {overview.slots.waiting > 0 ? ` · ${overview.slots.waiting} waiting` : ''}
          </div>
          {teamActive.length > 0 ? (
            <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
              {teamActive.slice(0, 8).map((j) => (
                <div key={j.id} className={cn('flex flex-col gap-0.5 rounded-xl px-3.5 py-3', ui.card)}>
                  <div className="truncate type-label-sm">
                    {j.creatorName} · {j.modelTitle}
                  </div>
                  <div className={cn('text-xs', ui.warning)}>{j.status === 'waiting' ? `${j.queuePosition ? `${j.queuePosition} in line` : 'waiting'}` : 'rendering'}</div>
                </div>
              ))}
            </div>
          ) : (
            <div className={cn('text-xs', ui.faint)}>Nobody else is rendering. A line only forms past {overview.slots.max} at once, or past {overview.slots.perPersonMax} per person.</div>
          )}
        </div>
      ) : null}

      {recent.length > 0 ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between">
            <div className={ui.label}>Your recent</div>
            <PlainButton type="button" onClick={onOpenGallery} className={cn('text-xs', ui.muted, 'hover:text-foreground')}>
              Open team gallery
            </PlainButton>
          </div>
          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {recent.map((j) => (
              <PlainButton key={j.id} type="button" onClick={() => onSelect(j.id)} className={cn('block shrink-0 rounded-card border-2', j.id === selected?.id ? 'border-primary' : 'border-transparent')}>
                <MediaPreview asset={j.assets[0] ?? null} className="h-[84px] w-[148px]" />
              </PlainButton>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}

function EmptyStage() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
      <div className={cn(ui.display, 'text-3xl italic')}>Describe it. Watch it arrive.</div>
      <div className={cn('max-w-md text-sm', ui.muted)}>
        Pick a model on the left, type a few words, press Enhance if you like, then Generate. Results land here and in the team gallery.
      </div>
    </div>
  )
}
