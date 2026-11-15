/**
 * ENG-2071 — which brand workspace an ad is made for.
 *
 * A named `workspaceId` is used only when the caller owns it or is staff (`resolveWorkspaceActor`), never
 * an allowlisted review-only workspace, and only once it is unlocked (a brand stays locked until its voice
 * is approved, ENG-2106). Anything else is refused before any quote or charge.
 *
 * With none named, the ad uses the caller's own brand, exactly as before, with no extra lookup. Asking
 * "which brand?" when a customer has brand workspaces waits for ENG-2106, when customers can have them:
 * a brand-tagged video is hidden from the dashboard library's posting today, so it is not picked silently.
 *
 * `make_ad` saves the chosen workspace on the video row (`client_workspace_id`), and check_ad's brand rule
 * reads the clip's own workspace first, so the video and its check follow the same brand.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'

export type AdBrandWorkspace =
  /** `workspaceId: null` is the caller's own (personal) brand, as before brand workspaces. */
  | { ok: true; workspaceId: string | null; name: string | null }
  /** `reason`: `refused` (not a brand this caller may use), `locked` (voice not approved yet), `unread` (try again). */
  | { ok: false; text: string; isError: boolean; reason: 'refused' | 'unread' }
  | { ok: false; text: string; isError: false; reason: 'locked'; name: string }

export const AD_WORKSPACE_REFUSAL =
  'That workspaceId is not a brand workspace you can use. Nothing was quoted or charged. Leave workspaceId out to use your own brand.'
const RETRY = 'Could not read that brand just now. Try again. Nothing was quoted or charged.'

export function lockedBrandText(name: string): string {
  return `${name} is not set up yet. Its voice has to be set up and approved before it can make ads. Nothing was quoted or charged.`
}

export type AdBrandDeps = {
  resolveActor?: typeof resolveWorkspaceActor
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
  // ENG-2114 review: a personal workspace is not a brand workspace. Its owner's ad uses their own brand,
  // exactly as before, and stays untagged: a tagged video is hidden from dashboard posting and the
  // library's posting filters. Nobody else may make ads for someone's personal workspace.
  if (actor.workspace.is_personal === true) {
    return actor.workspace.created_by === publisherId
      ? { ok: true, workspaceId: null, name: null }
      : { ok: false, text: AD_WORKSPACE_REFUSAL, isError: false, reason: 'refused' }
  }
  if (!isWorkspaceUnlocked(actor.workspace.onboarding_status)) {
    return { ok: false, text: lockedBrandText(actor.workspace.name), isError: false, reason: 'locked', name: actor.workspace.name }
  }
  return { ok: true, workspaceId: actor.workspace.id, name: actor.workspace.name }
}
