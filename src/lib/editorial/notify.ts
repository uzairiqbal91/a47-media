import type { SupabaseClient } from '@supabase/supabase-js'

import type { EditorialNotificationType } from './types'

/**
 * ENG-531 (ENG-529 U1) — the routine's owner-facing notifications.
 *
 * ── Why this exists at all ──
 * D7 says the card is delivered IN THE PRODUCT ONLY: no WhatsApp, no email. Which makes the
 * dashboard notification bell the single channel between "the agent proposed three pieces" and a
 * client who has not opened the app. §7 accepts that risk deliberately; it does not accept the card
 * arriving with nothing anywhere pointing at it.
 *
 * ── The deep link goes in `preview_data.href` ──
 * The bell renders that key. There is no dedicated column, and adding one would mean touching a
 * table that four other features already write. `plan_id` rides alongside it so a future surface can
 * resolve the plan without parsing a URL.
 *
 * ── Best-effort, never throws ──
 * `notifyAutomationOutcome`'s posture, for the same reason: a failed notification must never fail
 * the run that produced the thing being notified about. The failure mode this creates is real and
 * worth naming — a `type` missing from the `notifications_type_check` CHECK is rejected with 23514,
 * swallowed here, and the client is simply never told. `20260905_01_editorial_routines.sql` widens
 * that CHECK with exactly the four types in {@link EditorialNotificationType}; the console.error
 * below is the only thing that will ever say so.
 */
export async function notifyRoutine(
  client: SupabaseClient,
  params: {
    /** The routine's `owner_user_id` — `notifications.publisher_id`. */
    ownerUserId: string
    /**
     * One of the four editorial kinds, or `system`.
     *
     * ENG-532 widened this. The four editorial types all ASSERT something specific — a card is
     * ready, a card was confirmed, a piece is held — and a morning run that BROKE has none of those
     * to say. Sending "your card is ready" for a run that produced no card is the kind of small lie
     * that teaches a client to stop reading the bell. `system` is already in the baseline
     * `notifications_type_check` (the migration's widening kept it), so this needs no schema change.
     */
    type: EditorialNotificationType | 'system'
    title: string
    message: string
    /** In-product deep link, e.g. `/w/<workspaceId>/today`. Rendered by the bell. */
    href: string
    planId?: string | null
  },
): Promise<boolean> {
  const { ownerUserId, type, title, message, href, planId } = params

  if (!ownerUserId) {
    console.error('[notifyRoutine] no owner user id; notification dropped', { type, planId })
    return false
  }

  try {
    const { error } = await client.from('notifications').insert({
      publisher_id: ownerUserId,
      type,
      title,
      message,
      preview_data: { href, plan_id: planId ?? null },
    })
    if (error) {
      console.error('[notifyRoutine] failed to write notification:', {
        type,
        planId,
        error: error.message,
      })
      return false
    }
    return true
  } catch (err) {
    console.error('[notifyRoutine] threw writing notification:', err)
    return false
  }
}
