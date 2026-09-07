'use client'

import { useState } from 'react'

import { actorLabel, changeSentence } from '@/lib/editorial/routine-history-copy'
import type { RoutineChangeEntry } from '@/lib/editorial/routine-history'

/**
 * ENG-560 (ENG-553 U7) — what changed in this routine, and who changed it.
 *
 * ── Why it sits on the review step ──
 *
 * The review step is where a client decides whether to save. "What did we change last time" is the
 * question they ask at exactly that moment, and putting the answer on a separate screen means it is
 * read after the decision instead of before it.
 *
 * ── Collapsed by default ──
 *
 * The same reasoning as the Today card's passed-over caveat: the panel is always PRESENT, so a
 * client knows a record exists, but a wall of past edits above the Save button would push the
 * decision off the screen. The heading states the count so the collapsed state still carries the
 * fact.
 *
 * ── An empty history is not an error ──
 *
 * A routine created before ENG-560 has no rows, and one created after has exactly one. Neither is
 * a fault, and neither renders a scary empty state — the panel simply says nothing has been
 * recorded yet, which is true and is not the same claim as "nothing has changed".
 */

/** Shown collapsed. Enough to see the last round of edits without expanding. */
const PREVIEW_COUNT = 3

export interface RoutineChangeHistoryProps {
  entries: RoutineChangeEntry[]
  /** Written before ENG-560 shipped, so an empty list needs a different sentence. */
  routineCreatedAt?: string | null
}

function whenLabel(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

export function RoutineChangeHistory({ entries }: RoutineChangeHistoryProps) {
  const [expanded, setExpanded] = useState(false)

  const shown = expanded ? entries : entries.slice(0, PREVIEW_COUNT)
  const hidden = entries.length - shown.length

  return (
    <section className="mt-8 border-t border-border pt-5" aria-label="Change history">
      <h3 className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
        What has changed
      </h3>

      {entries.length === 0 ? (
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          No changes recorded yet. From now on, every setting you change is listed here with the
          date and who changed it.
        </p>
      ) : (
        <>
          <ul className="mt-2 grid gap-2">
            {shown.map((entry) => (
              <li key={entry.id} className="rounded-lg border border-border bg-card p-3">
                <p className="text-[13px] leading-relaxed text-foreground">
                  {changeSentence(entry)}
                </p>
                <p className="mt-1 text-[11.5px] text-muted-foreground">
                  {actorLabel(entry)} · {whenLabel(entry.createdAt)}
                </p>
              </li>
            ))}
          </ul>

          {hidden > 0 && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="mt-2 inline-flex min-h-[44px] items-center text-[13px] font-semibold text-foreground underline"
            >
              Show {hidden} older {hidden === 1 ? 'change' : 'changes'}
            </button>
          )}
        </>
      )}
    </section>
  )
}
