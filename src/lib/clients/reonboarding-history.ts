import type { SupabaseClient } from '@supabase/supabase-js'

import { REONBOARDING_PARTS, type ReonboardingPart } from './reonboarding-parts'

/**
 * ENG-564 — the last direction change a workspace can still undo.
 *
 * Read on the server by the Brand Setup page, so the "Undo" it offers and the version numbers on
 * the cards beside it come from one snapshot. A client component fetching this separately could
 * offer to undo a change the cards had already moved past.
 */

/**
 * How far back to look for an undoable change.
 *
 * Ten, because the answer is the NEWEST undoable one and a run of ten consecutive failed attempts
 * on one workspace is not a state anyone should be quietly offered an undo out of. Bounded so this
 * stays one small read on a page that already makes several.
 */
const RECENT_ROWS_SCANNED = 10

export interface UndoableReonboarding {
  id: string
  parts: ReonboardingPart[]
  changedAt: string
  /** Only the parts that actually landed — a part that failed has nothing to put back. */
  restorableParts: ReonboardingPart[]
}

/**
 * The most recent re-onboarding for this workspace that has not been undone AND left something
 * behind to undo.
 *
 * ─── Why this reads several rows and not one ───
 *
 * The first version took the single newest un-undone row and answered null if nothing in it had
 * landed. On production that hid a real undo behind a later failure: THR's newest change was a
 * brand-kit rebuild that refused (the workspace has no brand kit), and its empty `after_state`
 * made the successful voice change 11 minutes earlier unreachable. A failed attempt is a row like
 * any other; it should not bury the change an operator actually wants back.
 *
 * Returns null rather than throwing on a read failure: the Undo affordance is an extra, and a
 * transient database error must not take the whole brand document off the screen with it. The cost
 * of answering null wrongly is one hidden button that comes back on the next load; the cost of
 * throwing is a page that 500s.
 */
export async function loadUndoableReonboarding(
  client: SupabaseClient,
  workspaceId: string,
): Promise<UndoableReonboarding | null> {
  try {
    const { data } = await client
      .from('workspace_reonboardings')
      .select('id, parts, after_state, created_at')
      .eq('client_workspace_id', workspaceId)
      .is('undone_at', null)
      .order('created_at', { ascending: false })
      .limit(RECENT_ROWS_SCANNED)

    const rows = (data as
      | {
          id: string
          parts: string[]
          after_state: Record<string, unknown> | null
          created_at: string
        }[]
      | null) ?? []

    for (const row of rows) {
      // A part is restorable only if it LANDED. ENG-562 records a part in `parts` and leaves it
      // out of `after_state` when it failed, so a change where nothing landed offers no undo — an
      // "Undo" that would report "nothing to undo" is worse than no button. Rows like that are
      // skipped rather than ending the search.
      const after = row.after_state ?? {}
      const known = row.parts.filter((p): p is ReonboardingPart =>
        (REONBOARDING_PARTS as readonly string[]).includes(p),
      )
      const restorableParts = known.filter((p) => p in after)
      if (restorableParts.length === 0) continue

      return {
        id: row.id,
        parts: known,
        changedAt: row.created_at,
        restorableParts,
      }
    }

    return null
  } catch {
    return null
  }
}
