'use client'

import { useMemo, useState } from 'react'
import { Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { StudioAssetView, StudioJobView } from '@/lib/studio/types'
import { formatUsd, timeAgo } from './api'
import { JobActions } from './JobActions'
import { MediaPreview } from './MediaPreview'
import { optionSummary, statusLine } from './ProgressCard'
import { PlainButton } from './PlainButton'
import { ui } from './theme'

type KindFilter = 'all' | 'image' | 'video'

function dayLabel(iso: string): string {
  const d = new Date(iso)
  const today = new Date()
  const yesterday = new Date(today.getTime() - 86_400_000)
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString()
  if (same(d, today)) return 'Today'
  if (same(d, yesterday)) return 'Yesterday'
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

export function Gallery({
  jobs,
  viewerId,
  selectedId,
  onSelect,
  onUseAsInput,
  onRemix,
  onCancel,
}: {
  jobs: StudioJobView[] | null
  viewerId: string
  selectedId: string | null
  onSelect: (id: string | null) => void
  onUseAsInput: (asset: StudioAssetView, role?: 'start' | 'edit' | 'extend') => void
  onRemix: (job: StudioJobView) => void
  onCancel: (job: StudioJobView) => void
}) {
  const [kind, setKind] = useState<KindFilter>('all')
  const [mine, setMine] = useState(false)
  const [model, setModel] = useState<string>('any')
  const [query, setQuery] = useState('')

  const models = useMemo(() => [...new Set((jobs ?? []).map((j) => j.modelTitle))].sort(), [jobs])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (jobs ?? []).filter((j) => {
      if (kind !== 'all' && j.kind !== kind) return false
      if (mine && j.createdBy !== viewerId) return false
      if (model !== 'any' && j.modelTitle !== model) return false
      if (q && !`${j.prompt} ${j.creatorName} ${j.modelTitle}`.toLowerCase().includes(q)) return false
      return j.status !== 'canceled'
    })
  }, [jobs, kind, mine, model, query, viewerId])

  const groups = useMemo(() => {
    const out: Array<{ label: string; items: StudioJobView[] }> = []
    for (const j of visible) {
      const label = dayLabel(j.createdAt)
      const last = out[out.length - 1]
      if (last && last.label === label) last.items.push(j)
      else out.push({ label, items: [j] })
    }
    return out
  }, [visible])

  const selected = (jobs ?? []).find((j) => j.id === selectedId) ?? null

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
        <div className="flex flex-wrap items-center gap-3">
          <div className={cn(ui.display, 'mr-2 text-2xl')}>Team gallery</div>
          <div className={ui.segment}>
            {(['all', 'image', 'video'] as const).map((k) => (
              <Button key={k} type="button" kind="ghost" onClick={() => setKind(k)} className={kind === k ? ui.segmentOn : ui.segmentOff}>
                {k === 'all' ? 'All' : k === 'image' ? 'Images' : 'Videos'}
              </Button>
            ))}
          </div>
          <Button type="button" kind="secondary" onClick={() => setMine((v) => !v)} className={cn(ui.fitSm, mine ? 'border-primary bg-accent hover:bg-accent hover-fine:bg-accent' : '')}>
            Mine only
          </Button>
          <select value={model} onChange={(e) => setModel(e.target.value)} aria-label="Model" className={cn(ui.button, 'px-3 py-1.5 text-xs')}>
            <option value="any">Any model</option>
            {models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <div className="flex-1" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search prompts and people"
            aria-label="Search prompts and people"
            className="w-full rounded-lg border border-border bg-card px-3 py-2 type-label-sm outline-none focus:border-primary sm:w-[260px]"
          />
        </div>

        {jobs === null ? (
          <div className={cn('text-sm', ui.muted)}>Loading…</div>
        ) : groups.length === 0 ? (
          <div className={cn('py-16 text-center text-sm', ui.muted)}>Nothing here yet. Make something on the Create tab.</div>
        ) : (
          groups.map((g) => (
            <div key={g.label} className="flex flex-col gap-2.5">
              <div className={ui.label}>
                {g.label} · {g.items.length} {g.items.length === 1 ? 'result' : 'results'}
              </div>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
                {g.items.map((j) => (
                  <GalleryCard key={j.id} job={j} selected={j.id === selectedId} isMine={j.createdBy === viewerId} onClick={() => onSelect(j.id)} />
                ))}
              </div>
            </div>
          ))
        )}
      </div>

      {selected ? (
        <div className={cn('hidden w-[420px] shrink-0 flex-col gap-3.5 overflow-y-auto border-l p-5 lg:flex', ui.line)}>
          <div className="flex items-center justify-between">
            <div className={ui.label}>Selected</div>
            <Button type="button" kind="secondary" aria-label="Close" onClick={() => onSelect(null)} className="size-8 px-0 [&_svg]:size-3.5">
              <X />
            </Button>
          </div>
          {selected.status === 'ready' && selected.assets[0] ? (
            <div className={cn('flex h-[222px] items-center justify-center overflow-hidden rounded-2xl', selected.assets[0].kind === 'video' ? 'bg-black' : 'bg-muted')}>
              <MediaPreview asset={selected.assets[0]} full className="h-full" />
            </div>
          ) : (
            <div className={cn('flex h-[160px] flex-col items-center justify-center gap-2 rounded-2xl text-center', ui.card)}>
              {selected.status === 'failed' || selected.status === 'unconfirmed' ? (
                <>
                  <div className="text-sm font-semibold">{selected.status === 'unconfirmed' ? 'Not confirmed by Higgsfield' : 'Could not finish'}</div>
                  <div className={cn('px-4 text-xs', ui.muted)}>{selected.errorMessage}</div>
                </>
              ) : (
                <>
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                  <div className={cn('text-xs', ui.muted)}>{statusLine(selected)}</div>
                </>
              )}
            </div>
          )}
          {selected.status === 'ready' && selected.errorMessage ? <div className={cn('text-xs', ui.muted)}>{selected.errorMessage}</div> : null}
          <div className="text-sm leading-relaxed">{selected.prompt}</div>
          {selected.promptOriginal ? <div className={cn('text-xs', ui.faint)}>Enhanced from: “{selected.promptOriginal}”</div> : null}
          <div className="flex flex-wrap gap-1.5">
            <span className={cn(ui.chip, ui.ink)}>{selected.modelTitle}</span>
            <span className={ui.chip}>{selected.inputs.some((i) => i.role === 'start') ? 'Image to video' : selected.inputs.length > 0 ? 'With references' : selected.kind === 'video' ? 'Text to video' : 'Text to image'}</span>
            <span className={ui.chip}>{optionSummary(selected)}</span>
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 type-label-sm">
            <Meta label="Made by" value={`${selected.creatorName} · ${timeAgo(selected.createdAt)}`} />
            <Meta label="Cost" value={formatUsd(selected.costEstimateUsd)} />
            <Meta label="Render time" value={renderTime(selected)} />
            <Meta label="Kept in" value="Team storage, permanent" />
          </div>
          {selected.inputAssets.length > 0 ? (
            <div className="flex flex-col gap-2">
              <div className={ui.label}>Made from</div>
              <div className="flex gap-2">
                {selected.inputAssets.map((a) => (
                  <MediaPreview key={a.id} asset={a} className="h-14 w-24" />
                ))}
              </div>
            </div>
          ) : null}
          <div className="flex-1" />
          {selected.status === 'ready' ? (
            <JobActions job={selected} asset={selected.assets[0] ?? null} onUseAsInput={onUseAsInput} onRemix={onRemix} compact />
          ) : selected.status === 'waiting' || selected.status === 'rendering' ? (
            selected.createdBy === viewerId ? (
              <Button type="button" kind="secondary" onClick={() => onCancel(selected)} className={ui.fit}>
                {selected.status === 'waiting' ? 'Leave line' : 'Cancel'}
              </Button>
            ) : null
          ) : (
            <JobActions job={selected} asset={null} onUseAsInput={onUseAsInput} onRemix={onRemix} compact />
          )}
        </div>
      ) : null}
    </div>
  )
}

function GalleryCard({ job, selected, isMine, onClick }: { job: StudioJobView; selected: boolean; isMine: boolean; onClick: () => void }) {
  const active = job.status === 'waiting' || job.status === 'rendering' || job.status === 'saving'
  const isNew = isMine && job.status === 'ready' && !job.viewedAt
  return (
    <PlainButton type="button" onClick={onClick} className={cn('relative block aspect-[4/3] overflow-hidden rounded-xl border-2', selected ? 'border-primary' : 'border-transparent')}>
      {job.status === 'ready' && job.assets[0] ? (
        <MediaPreview asset={job.assets[0]} hoverPlay className="h-full w-full rounded-card" />
      ) : (
        <div className={cn('flex h-full w-full flex-col items-center justify-center gap-1.5 rounded-card border border-dashed', ui.line, 'bg-card')}>
          {active ? <Loader2 className="h-5 w-5 animate-spin text-primary" /> : null}
          <span className={cn('px-3 text-center text-xs', ui.muted)}>
            {active ? `${job.creatorName} · ${statusLine(job)}` : statusLine(job)}
          </span>
        </div>
      )}
      <div className="pointer-events-none absolute bottom-2 left-2 flex gap-1.5">
        <span className="rounded-md bg-background px-1.5 py-0.5 type-micro text-foreground">{job.modelTitle}</span>
        {typeof job.options.duration === 'number' && job.options.duration > 0 ? <span className="rounded-md bg-background px-1.5 py-0.5 type-micro text-muted-foreground">{job.options.duration} s</span> : null}
      </div>
      {isNew ? <span className="pointer-events-none absolute right-2 top-2 rounded-md bg-foreground px-1.5 py-0.5 type-micro text-background">New</span> : null}
    </PlainButton>
  )
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className={cn('type-micro', ui.muted)}>{label}</span>
      <span>{value}</span>
    </div>
  )
}

function renderTime(job: StudioJobView): string {
  if (!job.submittedAt || !job.completedAt) return '—'
  const s = Math.round((new Date(job.completedAt).getTime() - new Date(job.submittedAt).getTime()) / 1000)
  if (s < 60) return `${s} s`
  return `${Math.floor(s / 60)} min ${s % 60} s`
}
