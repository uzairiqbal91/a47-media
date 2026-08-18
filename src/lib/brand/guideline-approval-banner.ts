/**
 * ENG-316 U3 (R2 · KD4) — who sees the never-approved guideline banner on the LIVE workspace view.
 *
 * The decision is split out of `src/app/w/[workspaceId]/layout.tsx` for two reasons, and both are
 * about the rule rather than the rendering:
 *
 *  1. `/w/[workspaceId]` is the CLIENT's own surface as well as the operator's. A nag saying their
 *     guideline never went live is the operator's to act on, not the client's to worry about, so
 *     the gate is `staff AND alertable` and it lives somewhere a test can drive it directly instead
 *     of through a layout.
 *  2. Staffness has to be decided for EVERY viewer, not inherited from the layout's existing
 *     `is_staff` call — that one runs only when the owner-bound workspace query returns nothing, so
 *     it answers "is this staff opening someone ELSE's workspace". Staff frequently own the
 *     workspaces they created (the `New York Times` shell is one), and those viewers take the
 *     owner fast path, so inheriting that signal would hide the banner from exactly the people it
 *     is for.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { classifyEditorialGuidelineApproval, type EditorialGuidelineApprovalState } from './brand-identity'

/** The whole visibility rule, as a pure function. Only the alertable state banners, and only for
 *  staff — `unknown` (a read we could not complete) shows nothing rather than asserting either way. */
export function guidelineNeverApprovedBannerVisible(input: {
  isStaff: boolean
  state: EditorialGuidelineApprovalState
}): boolean {
  return input.isStaff && input.state === 'never_approved'
}

/**
 * Resolve the banner for one viewer.
 *
 * A non-staff viewer short-circuits BEFORE anything is read — no classification queries, and the
 * service client is never even provisioned (hence the factory rather than a client): the client's
 * own workspace load must not pay for an operator's banner.
 */
export async function resolveGuidelineNeverApprovedBanner(params: {
  workspaceId: string
  isStaff: boolean
  serviceClient: () => Promise<SupabaseClient>
}): Promise<boolean> {
  if (!params.isStaff) return false
  const { state } = await classifyEditorialGuidelineApproval(
    params.workspaceId,
    await params.serviceClient(),
  )
  return guidelineNeverApprovedBannerVisible({ isStaff: params.isStaff, state })
}
