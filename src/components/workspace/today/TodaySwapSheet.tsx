'use client'

import { useState } from 'react'
import type { AudienceRegion } from '@/lib/editorial/brand-audience'
import { Loader2 } from 'lucide-react'

import { BottomSheet } from '@/components/dashboard/BottomSheet'
import type { DailyPlanItemRow } from '@/types/database'

import { bucketLabel, formatLine, SOURCE_LABELS } from './today-copy'
import { TodaySources } from './TodaySources'

/**
 * ENG-533 (ENG-529 U3) — choosing which researched backup stands in for a pick.
 *
 * ─── The Mobbin pattern, and why ───
 *
 * Future Pro's alternative-plan sheet: selectable cards, each carrying ONE line of reasoning and a
 * consequence note, with the commit as a separate deliberate tap. Two things that matters for here:
 * selecting is not committing (a client can look at every backup without changing their day), and
 * the consequence — that the pick being replaced will not be made — is stated on the sheet rather
 * than discovered afterwards on the card.
 *
 * ─── Only backups, and only free ones ───
 *
 * `swapped_from_item_id` on a backup means another pick already claimed it. The server refuses a
 * double claim atomically (`backup_unavailable`), but a sheet that OFFERS a taken backup makes the
 * client discover the conflict by being refused. Taken backups are shown, disabled, saying which
 * pick has them — hiding them entirely would make a two-item list look like a one-item list for no
 * stated reason.
 *
 * ─── `BottomSheet` on every width ───
 *
 * Not a `Dialog` on desktop and a sheet on a phone. The sheet's contents are a list of two, the
 * decision is the same decision, and a second layout is a second place for the "only backups" rule
 * to be got wrong.
 */

export function TodaySwapSheet({
  open,
  onOpenChange,
  pick,
  backups,
  picksByBackupId,
  region,
  onSwap,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The pick being replaced. Null closes the sheet — the sheet is per-pick, not global. */
  pick: DailyPlanItemRow | null
  backups: DailyPlanItemRow[]
  /** For a taken backup: the headline of the pick holding it. */
  picksByBackupId: Map<string, string>
  /** ENG-642 — the region the plan was made under; null for older plans (read as the UAE). */
  region: AudienceRegion | null
  onSwap: (backupId: string) => Promise<{ ok: boolean; error?: string }>
}) {
  const [selected, setSelected] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)

  if (!pick) return null

  const commit = async () => {
    if (!selected) return
    setBusy(true)
    setRefusal(null)
    const result = await onSwap(selected)
    setBusy(false)
    if (!result.ok) {
      // Shown HERE, where the sheet is still open and the on-screen keyboard cannot cover it. A
      // toast on a phone auto-dismisses over the very control the client is about to press again.
      setRefusal(result.error || 'Could not swap that in.')
      return
    }
    setSelected(null)
    onOpenChange(false)
  }

  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setSelected(null)
          setRefusal(null)
        }
        onOpenChange(next)
      }}
      title="Swap this one out"
      description={`“${pick.headline}” will not be made. Choose what runs in its place.`}
      footer={
        <button
          type="button"
          onClick={commit}
          disabled={!selected || busy}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-primary text-[14px] font-semibold text-primary-foreground disabled:opacity-50"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          Use this instead
        </button>
      }
    >
      {refusal && (
        <p
          role="alert"
          className="mb-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] leading-snug text-destructive"
        >
          {refusal}
        </p>
      )}

      {backups.length === 0 ? (
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          There are no researched backups for today. Drop this pick instead, or tell the chat what
          you would rather run.
        </p>
      ) : (
        <ul className="space-y-2">
          {backups.map((backup) => {
            const takenBy = backup.swapped_from_item_id
              ? picksByBackupId.get(backup.id) ?? null
              : null
            const takenByAnother = Boolean(takenBy) && backup.swapped_from_item_id !== pick.id
            const isSelected = selected === backup.id
            const bucket = bucketLabel(backup.bucket, region)

            return (
              <li key={backup.id}>
                <button
                  type="button"
                  disabled={takenByAnother || busy}
                  aria-pressed={isSelected}
                  onClick={() => setSelected(backup.id)}
                  className={`flex min-h-[44px] w-full flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors disabled:opacity-50 ${
                    isSelected
                      ? 'border-primary bg-primary/5'
                      : 'border-black/10 bg-card hover:bg-black/[0.02]'
                  }`}
                >
                  <span className="font-display text-[15px] font-semibold leading-snug text-foreground">
                    {backup.headline}
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                    {bucket && (
                      <span className="rounded border border-black/10 px-1.5 py-0.5">{bucket}</span>
                    )}
                    <span>{formatLine(backup)}</span>
                  </span>
                  {/* "Why it is second" — the run's own sentence, not a score. A client has to be
                      able to disagree with a reason; they cannot disagree with a number. */}
                  <span className="text-[12px] leading-relaxed text-muted-foreground">
                    Because: {backup.reason}
                  </span>
                  {takenByAnother && (
                    <span className="text-[11px] font-medium text-muted-foreground">
                      Already standing in for “{takenBy}”.
                    </span>
                  )}
                </button>
                {/* ENG-554 — OUTSIDE the button, deliberately. An <a> inside a <button> is invalid
                    HTML and the button's own click would swallow it, so a client trying to read the
                    story before swapping it in would select it instead. This is the one list where
                    the link matters most: it is where the swap is actually chosen. */}
                {/* `className` MERGES onto the base layout, so this states only what differs. */}
                <TodaySources
                  sources={backup.sources}
                  label={SOURCE_LABELS.notMaking}
                  className="mt-1 px-3"
                />
              </li>
            )
          })}
        </ul>
      )}
    </BottomSheet>
  )
}
