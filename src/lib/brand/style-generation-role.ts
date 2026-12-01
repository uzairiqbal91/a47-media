/**
 * ENG-1553 — who may make style sets (picture and reel rounds), as one rule the routes, the pages and
 * the round's own re-checks apply. No Next.js import: the style-generation workflow reaches it.
 *
 * Workspace access is `created_by = actor OR is_staff(actor)` (`resolveWorkspaceActor`). On top of it:
 * - staff may, as before (ENG-1543);
 * - a client OWNER may (Andre, 1 Dec 2026: every client owner), whoever pays for the brand. The round is
 *   charged by the existing style-set charge to the payer `resolveWorkspaceBilling` names: the owner's
 *   own usage when the brand is billed to them, and A47 when A47 pays (a preview brand, A47 News; Andre
 *   1 Dec 2026, about $2.65 a round, no per-brand limit). An A47-paid round never touches the owner's
 *   usage and is still recorded as A47-paid usage (`chargeWorkspaceUsage`). The payer is read here
 *   only so an unreadable or unknown payer refuses; it never decides the opening.
 * - anyone else admitted to the workspace (an allowlisted reviewer) may not. An external person is
 *   refused before this by `forbidIfExternal`.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { resolveWorkspaceBilling } from '@/lib/usage/workspace-payer'
import { getMcCapabilities } from '@/lib/workspace/mc-capabilities'
import { isStaffActor, type WorkspaceActorVia } from '@/lib/workspace/resolve-workspace-actor'

export type StyleGeneratorRole = 'staff' | 'owner'

export const STYLE_GENERATOR_OWNER_OR_STAFF = "Only the brand's owner or the A47 team can make style sets."
const STYLE_GENERATOR_UNAVAILABLE = 'Style sets could not be opened just now. Try again in a moment.'

export type StyleGeneratorDecision =
  | { ok: true; role: StyleGeneratorRole }
  | { ok: false; status: number; message: string }

/** PURE. Staff always; the owner whoever pays (an unknown payer refuses); nobody else. */
export function decideStyleGeneratorRole(input: {
  isStaff: boolean
  via: WorkspaceActorVia
  paidBy: 'client' | 'a47' | null
}): StyleGeneratorDecision {
  if (input.isStaff) return { ok: true, role: 'staff' }
  if (input.via !== 'owner') return { ok: false, status: 403, message: STYLE_GENERATOR_OWNER_OR_STAFF }
  // Every payer is fine; not knowing the payer is not. Fail closed, as a failed read does.
  if (input.paidBy !== 'client' && input.paidBy !== 'a47') return { ok: false, status: 503, message: STYLE_GENERATOR_UNAVAILABLE }
  return { ok: true, role: 'owner' }
}

/** {@link decideStyleGeneratorRole} for an admitted actor. A failed read is a refusal, never an opening. */
export async function styleGeneratorRole(
  client: SupabaseClient,
  input: { workspaceId: string; userId: string; via: WorkspaceActorVia },
): Promise<StyleGeneratorDecision> {
  if (await isStaffActor(client, input.userId)) return { ok: true, role: 'staff' }
  if (input.via !== 'owner') return decideStyleGeneratorRole({ isStaff: false, via: input.via, paidBy: null })
  try {
    const billing = await resolveWorkspaceBilling(client, { workspaceId: input.workspaceId, actorUserId: input.userId })
    return decideStyleGeneratorRole({ isStaff: false, via: input.via, paidBy: billing.paidBy })
  } catch (error) {
    console.error('[style-generation-role] billing lookup failed', { workspaceId: input.workspaceId, error: error instanceof Error ? error.message : String(error) })
    return { ok: false, status: 503, message: STYLE_GENERATOR_UNAVAILABLE }
  }
}

/**
 * The round's stored person, checked again before a side effect (a paint, a charge). Staff, or still the
 * workspace's creator, whoever pays. The workflow's service client is not the authorization; a failed
 * read (the workspace or its payer) stops the round.
 */
export async function styleActorStillAuthorised(
  service: SupabaseClient,
  workspaceId: string,
  actorUserId: string,
): Promise<boolean> {
  const { data, error } = await service
    .from('client_workspaces')
    .select('id, created_by')
    .eq('id', workspaceId)
    .maybeSingle()
  if (error || !data) return false
  if (await isStaffActor(service, actorUserId)) return true
  if ((data as { created_by?: string | null }).created_by !== actorUserId) return false
  try {
    const billing = await resolveWorkspaceBilling(service, { workspaceId, actorUserId })
    return decideStyleGeneratorRole({ isStaff: false, via: 'owner', paidBy: billing.paidBy }).ok
  } catch {
    return false
  }
}

/**
 * For a page that already admitted the actor (`resolveWorkspaceActorForRender`): the role the generator
 * opens with, or null. The same rule as the routes, plus their external refusal (`forbidIfExternal`).
 */
export async function styleGeneratorRoleForPage(
  client: SupabaseClient,
  input: { workspaceId: string; userId: string; via: WorkspaceActorVia },
): Promise<StyleGeneratorRole | null> {
  const capabilities = await getMcCapabilities(client, input.userId)
  if (capabilities.kind === 'external' || capabilities.kind === 'unknown') return null
  const role = await styleGeneratorRole(client, input)
  return role.ok ? role.role : null
}
