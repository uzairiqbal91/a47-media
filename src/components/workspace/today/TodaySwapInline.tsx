'use client'

import { useState } from 'react'
import { Loader2, X } from 'lucide-react'

import type { DailyPlanItemRow } from '@/types/database'

import { SOURCE_LABELS } from './today-copy'
import { TodaySources } from './TodaySources'
import { storyPicture } from './story-picture'

/**
 * ENG-1486 (Today, layout A) — the swap, opened under the pick it replaces, on a desk.
 *
 * The phone keeps `TodaySwapSheet`: a sheet over a small screen is the right shape there. On a desk
 * the sheet hid the pick being replaced, so the comparison the client came to make (this story or
 * that one) happened from memory. Here the pick stays above and each backup is a row with its
 * picture, the run's reason and its own source links, and ONE press swaps it in: the row is the
 * choice, so a separate select-then-confirm step would be a second press for the same answer.
 *
 * Same rules as the sheet: a backup already standing in for another pick cannot be taken, and a
 * refusal is said here, beside the control that will be pressed again.
 */
export function TodaySwapInline({
  pick,
  backups,
  picksByBackupId,
  pictures,
  onSwap,
  onClose,
}: {
  pick: DailyPlanItemRow
  backups: DailyPlanItemRow[]
  /** For a taken backup: the headline of the pick holding it. */
  picksByBackupId: Map<string, string>
  /** From `GET /today/pictures`; a story missing here is laid out without a picture. */
  pictures: Record<string, string | null>
  onSwap: (backupId: string) => Promise<{ ok: boolean; error?: string }>
  onClose: () => void
}) {
  const [busyId, setBusyId] = useState<string | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)

  const swapIn = async (backupId: string) => {
    setBusyId(backupId)
    setRefusal(null)
    const result = await onSwap(backupId)
    setBusyId(null)
    if (!result.ok) {
      setRefusal(result.error || 'Could not swap that in.')
      return
    }
    onClose()
  }

  return (
    <section
      aria-label={`Swap “${pick.headline}”`}
      data-testid="swap-inline"
      className="border-t border-border bg-muted/40 px-5 pb-5 pt-4"
    >
      <div className="flex items-center justify-between gap-3">
        <h4 className="text-sm font-semibold text-foreground">Swap with one of these</h4>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close the swap"
          className="inline-flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>

      {refusal && (
        <p role="alert" className="mt-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs leading-snug text-destructive">
          {refusal}
        </p>
      )}

      {backups.length === 0 ? (
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          There are no researched backups for today. Drop this pick instead, or tell the chat what you would rather run.
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {backups.map((backup) => {
            const takenBy = backup.swapped_from_item_id ? picksByBackupId.get(backup.id) ?? null : null
            const takenByAnother = Boolean(takenBy) && backup.swapped_from_item_id !== pick.id
            const picture = storyPicture(backup.sources, pictures)
            return (
              <li key={backup.id} className="flex items-center gap-4 rounded-lg border border-border bg-card p-3">
                {picture && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={picture}
                    alt=""
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="aspect-video w-36 shrink-0 rounded-md bg-muted object-cover"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="type-title-md text-foreground">{backup.headline}</p>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{backup.reason}</p>
                  {takenByAnother && (
                    <p className="mt-1 text-xs font-medium text-muted-foreground">Already standing in for “{takenBy}”.</p>
                  )}
                  <TodaySources sources={backup.sources} label={SOURCE_LABELS.notMaking} className="mt-1" showAddress />
                </div>
                <button
                  type="button"
                  disabled={takenByAnother || busyId !== null}
                  onClick={() => void swapIn(backup.id)}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
                >
                  {busyId === backup.id && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                  Swap in
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
