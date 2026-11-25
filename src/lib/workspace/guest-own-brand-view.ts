import type { SupabaseClient } from '@supabase/supabase-js'
import { canOpenOwnBrand } from './client-view'
import { checkGuestWorkspace, guestOwnAccountEnabled } from './guest-own-account'
import type { McCapabilities } from './mc-capabilities'

/**
 * ENG-2365 — an invited client opening a brand of their OWN: made in chat, paid for and not reviewed by them, with
 * `GUEST_OWN_ACCOUNT_ENABLED` on. They get a customer's own-brand view. Off, nothing is read and the answer is no.
 * A check that could not be read throws, like the rest of the view's access checks.
 */
export async function isGuestOwnBrandView(
  client: SupabaseClient,
  capabilities: Pick<McCapabilities, 'kind'>,
  workspace: { id: string; created_by: string; is_personal?: boolean | null; origin?: string | null },
  userId: string,
): Promise<boolean> {
  if (!guestOwnAccountEnabled() || capabilities.kind !== 'external') return false
  if (workspace.created_by !== userId || !canOpenOwnBrand(workspace)) return false
  const check = await checkGuestWorkspace(client, userId, workspace.id)
  if (check === 'unknown') throw new Error('Unable to verify workspace access')
  return check === 'clear'
}
