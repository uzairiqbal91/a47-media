/**
 * ENG-2071 — which brand workspace an ad is made for.
 *
 * A named `workspaceId` is used only when the caller owns it or is staff (`resolveWorkspaceActor`), never
 * an allowlisted review-only workspace, and only once it is unlocked (a brand stays locked until its voice
 * is approved, ENG-2106). Anything else is refused before any quote or charge.
 *
 * With none named, `make_ad` first picks with `pickBrandWhenNoneNamed` (ENG-2119: the only brand, or a
 * question), then calls this with the pick. `requested` empty still means the caller's own brand, for a
 * customer before the launch. Brand ads are seen and posted on the brand's Ads page (ENG-2116).
 *
 * `make_ad` saves the chosen workspace on the video row (`client_workspace_id`), and check_ad's brand rule
 * reads the clip's own workspace first, so the video and its check follow the same brand.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { readStaffActor, resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { personalBrandRetired } from '@/lib/workspace/brand-launch'
import { FIRST_BRAND_FROM_PERSONAL_TEXT } from '@/lib/mcp/pick-brand'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'
import { checkGuestWorkspace } from '@/lib/workspace/guest-own-account'

export type AdBrandWorkspace =
  /** `workspaceId: null` is the caller's own (personal) brand, as before brand workspaces. */
  | { ok: true; workspaceId: string | null; name: string | null }
  /**
   * `reason`: `refused` (not a brand this caller may use), `locked` (voice not approved yet), `unread` (try again),
   * `ask` (ENG-2120: a question for the person, such as "which brand?", not a failure).
   */
  | { ok: false; text: string; isError: boolean; reason: 'refused' | 'unread' | 'ask' }
  | { ok: false; text: string; isError: false; reason: 'locked'; name: string }

export const AD_WORKSPACE_REFUSAL =
  'That workspaceId is not a brand workspace you can use. Nothing was quoted or charged. Leave workspaceId out to be asked which brand.'
const RETRY = 'Could not read that brand just now. Try again. Nothing was quoted or charged.'

export function lockedBrandText(name: string): string {
  return `${name} is not set up yet. Its voice has to be set up and approved before it can make ads. Nothing was quoted or charged.`
}

export type AdBrandDeps = {
  resolveActor?: typeof resolveWorkspaceActor
  isStaff?: typeof readStaffActor
}

export async function chooseAdBrandWorkspace(
  service: SupabaseClient,
  publisherId: string,
  requested: string | undefined,
  deps: AdBrandDeps = {},
): Promise<AdBrandWorkspace> {
  if (!requested) return { ok: true, workspaceId: null, name: null }
  const actor = await (deps.resolveActor ?? resolveWorkspaceActor)(requested, publisherId, service)
  if (!actor.ok) {
    return actor.reason === 'infra_error'
      ? { ok: false, text: RETRY, isError: true, reason: 'unread' }
      : { ok: false, text: AD_WORKSPACE_REFUSAL, isError: false, reason: 'refused' }
  }
  if (actor.via !== 'owner' && actor.via !== 'staff') return { ok: false, text: AD_WORKSPACE_REFUSAL, isError: false, reason: 'refused' }
  // ENG-2365: a guest's own brand is one they also pay for and do not review. Owning the row is not enough.
  if (actor.via === 'owner') {
    const guest = await checkGuestWorkspace(service, publisherId, requested)
    if (guest === 'unknown') return { ok: false, text: RETRY, isError: true, reason: 'unread' }
    if (guest === 'refused') return { ok: false, text: AD_WORKSPACE_REFUSAL, isError: false, reason: 'refused' }
  }
  // ENG-2114 review: a personal workspace is not a brand workspace. Its owner's ad uses their own brand,
  // exactly as before, and stays untagged: a tagged video is hidden from dashboard posting and the
  // library's posting filters. Nobody else may make ads for someone's personal workspace.
  if (actor.workspace.is_personal === true) {
    if (actor.workspace.created_by !== publisherId) return { ok: false, text: AD_WORKSPACE_REFUSAL, isError: false, reason: 'refused' }
    // ENG-2119: once their own brand is retired, the old personal workspace becomes a brand with add_brand.
    // ENG-2206: a staff check that could not run is retried, never read as "a customer" (whose personal
    // workspace would then take a staff member's ad).
    const staff = await (deps.isStaff ?? readStaffActor)(service, publisherId)
    if (staff === null) return { ok: false, text: RETRY, isError: true, reason: 'unread' }
    if (personalBrandRetired(staff)) {
      return { ok: false, text: FIRST_BRAND_FROM_PERSONAL_TEXT, isError: false, reason: 'ask' }
    }
    return { ok: true, workspaceId: null, name: null }
  }
  if (!isWorkspaceUnlocked(actor.workspace.onboarding_status)) {
    return { ok: false, text: lockedBrandText(actor.workspace.name), isError: false, reason: 'locked', name: actor.workspace.name }
  }
  return { ok: true, workspaceId: actor.workspace.id, name: actor.workspace.name }
}
