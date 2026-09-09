import type { SupabaseClient } from '@supabase/supabase-js'

import { REONBOARDING_PARTS, type ReonboardingPart } from './reonboarding-parts'

/**
 * ENG-564 — the last direction change a workspace can still undo.
 *
 * Read on the server by the Brand Setup page, so the "Undo" it offers and the version numbers on
 * the cards beside it come from one snapshot. A client component fetching this separately could
 * offer to undo a change the cards had already moved past.
 */

export interface UndoableReonboarding {
  id: string
  parts: ReonboardingPart[]
  changedAt: string
  /** Only the parts that actually landed — a part that failed has nothing to put back. */
  restorableParts: ReonboardingPart[]
}

/**
 * The most recent re-onboarding for this workspace that has not been undone and left something
 * behind to undo.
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
      .limit(1)
      .maybeSingle()

    const row = data as {
      id: string
      parts: string[]
      after_state: Record<string, unknown> | null
      created_at: string
    } | null
    if (!row) return null

    // A part is restorable only if it LANDED. ENG-562 records a part in `parts` and leaves it out
    // of `after_state` when it failed, so a change where nothing landed offers no undo at all —
    // an "Undo" that would report "nothing to undo" is worse than no button.
    const after = row.after_state ?? {}
    const restorableParts = row.parts.filter(
      (p): p is ReonboardingPart =>
        (REONBOARDING_PARTS as readonly string[]).includes(p) && p in after,
    )
    if (restorableParts.length === 0) return null

    return {
      id: row.id,
      parts: row.parts.filter((p): p is ReonboardingPart =>
        (REONBOARDING_PARTS as readonly string[]).includes(p),
      ),
      changedAt: row.created_at,
      restorableParts,
    }
  } catch {
    return null
  }
}
