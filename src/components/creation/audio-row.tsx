'use client'

/**
 * A47 New Direction · Audio row (Figma 98:1332: State = Default / Generating). Batch 2, AU09 / AU10.
 * Goes to: src/components/creation/audio-row.tsx
 * Replaces: the card rows of SoundSceneHistoryList, VoiceHistoryList and MusicHistoryList in the new look.
 *   Those lists keep running the old look; the studios map their data onto this row.
 *
 * On the stage: surface/stage-raised, 1 px border/on-stage, radius/card, padding 16, gap 16.
 *   Cover 88² (decorative wave, alt="") · title (title/md, the open button) · description (body/sm, 2 lines)
 *   · meta (caption) · then either the player + Download + Delete, or the status line.
 * Listen, download and delete stay in the row (AU09/AU10 Build note); the title opens the preview (AU11),
 *   carrying data-media-key so the preview can hand focus back.
 * Working rows (queued / generating / checking) show "Generating…" with a spinner, polite role=status.
 */

import type { ReactNode } from 'react'
import { Download, Loader2, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { a47IconButton } from '@/components/creation/button-types'
import { AudioPlayer } from '@/components/creation/audio-player'
import { cn } from '@/lib/utils'

const stageFocus =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage-card'

export interface AudioRowProps {
  /** `voice:<id>`, `voice:sound-scene:<id>`, `voice:music:<id>` (MediaLibraryItem.key). */
  mediaKey: string
  title: string
  /** The script, scene brief or music brief. */
  description?: string | null
  /** "8 s · WAV · Maia" */
  meta: string
  /** "Open voiceover: …" */
  openLabel: string
  onOpen?: () => void
  /** working = queued / generating / checking; failed shows `note` in the error colour. */
  state: 'ready' | 'working' | 'failed'
  /** "Generating…", "Queued", "Checking generation". */
  statusLabel?: string
  /** Extra line: the checking explanation, the failure + refund copy, or an expired link. */
  note?: string | null
  audioUrl?: string | null
  /** Pauses the player when the studio mode is hidden. */
  active?: boolean
  durationHint?: number | null
  onAudioError?: () => void
  download?: { label: string; onDownload: () => void; busy?: boolean; error?: string | null }
  onDelete?: () => void
  deleteLabel?: string
  deleting?: boolean
  deleteDisabled?: boolean
  /** Anything else under the meta line (e.g. VoiceHistoryList's source label). */
  extra?: ReactNode
  className?: string
}

export function AudioRow({
  mediaKey,
  title,
  description,
  meta,
  openLabel,
  onOpen,
  state,
  statusLabel,
  note,
  audioUrl,
  active = true,
  durationHint,
  onAudioError,
  download,
  onDelete,
  deleteLabel = 'Delete',
  deleting = false,
  deleteDisabled = false,
  extra,
  className,
}: AudioRowProps) {
  const working = state === 'working'
  return (
    <article
      aria-busy={working || undefined}
      className={cn('flex gap-4 rounded-card border border-stage-border bg-stage-card p-4', className)}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/studio/audio-thumb.jpg" alt="" width={88} height={88} className="size-[88px] shrink-0 rounded-control object-cover" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <button
          type="button"
          data-media-key={mediaKey}
          aria-label={openLabel}
          onClick={onOpen}
          className={cn('type-title-md truncate rounded-control text-left text-stage-foreground', stageFocus)}
        >
          {title}
        </button>
        {description && <p className="type-body-sm line-clamp-2 text-stage-muted">{description}</p>}
        <p className="type-caption text-stage-muted">{meta}</p>
        {extra}

        {working && (
          <p role="status" className="type-body-sm mt-2 flex items-center gap-2 text-stage-muted">
            <Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
            {statusLabel ?? 'Generating…'}
          </p>
        )}

        {state === 'ready' && (audioUrl || download || onDelete) && (
          <div className="mt-2 flex min-w-0 items-center gap-1">
            {audioUrl ? (
              <AudioPlayer src={audioUrl} label={title} durationHint={durationHint} active={active} onError={onAudioError} className="flex-1" />
            ) : (
              <span className="flex-1" />
            )}
            {download && (
              <Button
                type="button"
                size="icon"
                aria-label={download.label}
                disabled={download.busy}
                onClick={download.onDownload}
                className={a47IconButton({ style: 'ghostStage' })}
              >
                {download.busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Download aria-hidden="true" strokeWidth={1.75} />}
              </Button>
            )}
            {onDelete && (
              <Button
                type="button"
                size="icon"
                aria-label={deleteLabel}
                disabled={deleteDisabled}
                onClick={onDelete}
                className={a47IconButton({ style: 'ghostStage' })}
              >
                {deleting ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Trash2 aria-hidden="true" strokeWidth={1.75} />}
              </Button>
            )}
          </div>
        )}

        {state === 'failed' && onDelete && (
          <div className="mt-2 flex justify-end">
            <Button type="button" size="icon" aria-label={deleteLabel} disabled={deleteDisabled} onClick={onDelete} className={a47IconButton({ style: 'ghostStage' })}>
              {deleting ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Trash2 aria-hidden="true" strokeWidth={1.75} />}
            </Button>
          </div>
        )}

        {note && <p className={cn('type-caption', state === 'failed' ? 'text-stage-accent' : 'text-stage-muted')}>{note}</p>}
        {download?.error && <p role="alert" className="type-caption text-stage-accent">{download.error}</p>}
      </div>
    </article>
  )
}
