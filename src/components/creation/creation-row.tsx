'use client'

/**
 * ENG-1311 · The list view for Image, Video and the Library: 64 px rows with a 1 px hairline. Left to right: a
 * 40×40 kind tile, the description with a model/specs line under it, the date created (128 px, right-aligned)
 * and an action slot of at least 124 px (Download, plus the Library heart). No thumbnails load.
 *
 * The whole row opens the preview (generating and cancelled rows too); Download is a sibling button, never
 * nested. Generating rows show the ENG-1307 bar in the action slot and "Generating…" / "Taking longer than
 * usual" as their second line. Below 480 px of list width the date joins the second line and Download becomes
 * a 40×40 icon button (globals.css, `.creation-list`).
 */

import { Children, isValidElement, type ReactNode } from 'react'
import { AudioWaveform, Download, ImageIcon, Loader2, Video } from 'lucide-react'
import { cn } from '@/lib/utils'
import { createdAtTitle, formatCreatedAt } from '@/lib/format/created-at'
import { generationProgress, generationTimeCopy } from '@/lib/studio/generation-estimate'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { useGenerationNow } from './generating-tile'
import type { MediaCardDownload } from '@/components/patterns/MediaCard'
import { PlainButton } from '@/components/ui/plain-button'

const stageFocus =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage'

const KIND_ICON = { image: ImageIcon, video: Video, audio: AudioWaveform } as const

export interface CreationRowProps {
  /** The media key (`video:<uuid>`), so the preview returns focus to this row. */
  id: string
  kind: 'image' | 'video' | 'audio'
  /** `display_name`, otherwise the prompt. The full text sits in `title`. */
  title: string
  /** Model and specs: "Seedance 2.0 · 5 s · 1080p". Replaced by the generating state while it runs. */
  detail: string
  createdAt: string
  selected?: boolean
  onOpen?: () => void
  /** The open button's name; defaults to the row's text. */
  openLabel?: string
  /** Running: the bar in the action slot, counted from `startedAt`. */
  generating?: { startedAt: string; estimateSeconds: number }
  /** The 200 ms run to 100% after the job finishes, before Download replaces the bar. */
  finishing?: boolean
  /** Completed with a file (ENG-1309). */
  download?: MediaCardDownload
  /** After Download, e.g. the Library heart. */
  extraAction?: ReactNode
  className?: string
}

/** Generating state for a row: the bar value and the second line, from one shared page clock. */
function useRowProgress(generating: CreationRowProps['generating'], finishing: boolean) {
  const active = Boolean(generating) || finishing
  const now = useGenerationNow(active)
  const reduced = useReducedMotion()
  if (!active || !generating) return null
  const elapsed = now > 0 ? Math.max(0, (now - Date.parse(generating.startedAt)) / 1000) : 0
  const late = !finishing && elapsed > generating.estimateSeconds
  return {
    value: finishing && !reduced ? 1 : generationProgress(reduced ? Math.floor(elapsed / 5) * 5 : elapsed, generating.estimateSeconds),
    copy: generationTimeCopy(elapsed, generating.estimateSeconds),
    line: late ? 'Taking longer than usual' : 'Generating…',
    finishing: finishing && !reduced,
  }
}

export function CreationRow({ id, kind, title, detail, createdAt, selected, onOpen, openLabel, generating, finishing = false, download, extraAction, className }: CreationRowProps) {
  const Icon = KIND_ICON[kind]
  const progress = useRowProgress(generating, finishing)
  const date = formatCreatedAt(createdAt)
  const second = progress ? progress.line : detail
  return (
    <div data-selected={selected || undefined} className={cn('creation-row flex h-16 min-w-0 items-center gap-4 border-b border-stage-border', className)}>
      <PlainButton
        data-media-key={id}
        aria-label={openLabel}
        aria-current={selected ? 'true' : undefined}
        onClick={onOpen}
        className={cn('a47-press flex h-full min-w-0 flex-1 items-center gap-4 rounded-control text-left', selected && 'bg-stage-control', stageFocus)}
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-stage-control text-stage-foreground">
          <Icon aria-hidden="true" className="size-5" strokeWidth={1.75} />
        </span>
        <span className="min-w-0 flex-1">
          <span title={title} className="type-title-md block truncate text-stage-foreground">{title}</span>
          <span className="type-body-sm flex min-w-0 text-stage-muted">
            <span className="min-w-0 truncate">{second}</span>
            {date && <span className="creation-row-date-inline shrink-0 whitespace-nowrap"> · {date}</span>}
          </span>
        </span>
        {date && (
          <time dateTime={createdAt} title={createdAtTitle(createdAt)} className="creation-row-date type-body-sm w-32 shrink-0 text-right tabular-nums text-stage-muted">
            {date}
          </time>
        )}
      </PlainButton>
      <span className="creation-row-actions flex min-w-[124px] shrink-0 items-center justify-end gap-1">
        {progress ? (
          <span
            role="progressbar"
            aria-label={`Generating ${title}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress.value * 100)}
            aria-valuetext={progress.copy}
            className="relative block h-1 w-[120px] overflow-hidden rounded-pill bg-stage-control"
          >
            <span className={cn('absolute inset-0 rounded-pill bg-stage-accent ease-linear motion-reduce:transition-none', progress.finishing ? 'transition-transform duration-200' : 'transition-transform duration-1000')} style={{ transform: `translateX(${(progress.value - 1) * 100}%)` }} />
          </span>
        ) : (
          <>
            {download && (
              <PlainButton
                data-row-download
                onClick={download.onDownload}
                disabled={download.busy}
                aria-busy={download.busy || undefined}
                aria-label={`Download ${title}${download.format ? `, ${download.format}` : ''}`}
                className={cn('a47-press type-label-md inline-flex h-10 items-center gap-2 rounded-pill border border-stage-input px-3 text-stage-foreground hover-fine:bg-stage-control disabled:cursor-progress', stageFocus)}
              >
                {download.busy ? <Loader2 aria-hidden="true" className="size-4 animate-spin" strokeWidth={1.75} /> : <Download aria-hidden="true" className="size-4" strokeWidth={1.75} />}
                <span>Download</span>
              </PlainButton>
            )}
            {extraAction}
          </>
        )}
      </span>
    </div>
  )
}

export function StageList({ children, label, className }: { children: ReactNode; label?: string; className?: string }) {
  return (
    <ul role="list" aria-label={label} className={cn('creation-list w-full min-w-0', className)}>
      {Children.toArray(children).map((child, index) => (
        <li key={isValidElement(child) && child.key != null ? child.key : index} className="min-w-0">
          {child}
        </li>
      ))}
    </ul>
  )
}
