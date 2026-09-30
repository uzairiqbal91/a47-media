import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'

export interface AuthorizedAutomation {
  ok: true
  /** Service-role client (RLS bypassed — access already authorized). Use for the read/write. */
  client: SupabaseClient
  /** The automation's owner (`publisher_id`). Attribution (runs, credits) stays the owner, NOT the
   *  acting user, so a colleague managing an automation doesn't inherit its billing. */
  ownerUserId: string
  /** The automation's client workspace, or null for a legacy row. */
  workspaceId: string | null
  /** How the actor was authorized: 'owner' | 'staff' | 'allowlist'. ENG-885. */
  via: 'owner' | 'staff' | 'allowlist' | null
}

export type AuthorizeAutomationResult =
  | AuthorizedAutomation
  | { ok: false; response: Response }

/**
 * Authorize a user to manage a specific automation — CLIENT-scoped, not creator-scoped.
 *
 * Automations belong to a client workspace, so anyone authorized for that workspace (its creator OR
 * staff, via {@link resolveWorkspaceActor}) may see and manage ALL of its automations, not only the
 * ones they personally created. This replaces the old creator-only `publisher_id = auth.uid()` gate on
 * the management routes ([id] GET/PATCH/DELETE, toggle, run-now).
 *
 * The `automations` RLS is creator-scoped, so the app authorizes here and then acts with a SERVICE-role
 * client — the repo's standard workspace pattern (`resolveWorkspaceActor` hands back a service client
 * in both arms of the predicate; the workspace + publisher filters are the real boundaries). Legacy
 * rows with no workspace fall back to creator-only.
 *
 * Denials: a missing automation, or a legacy row the caller did not create, is a 404. A workspace row
 * the caller may not act on (a stranger, or an external Mission Control viewer, since this does not
 * pass `allowViewer`) gets {@link workspaceActorErrorResponse}'s 403, and an infra failure its 500.
 *
 * @param opts.requireOnboarded fold the onboarding gate in (side-effecting run-now); omit for plain
 *   management (pause/rename/delete must work regardless of onboarding state).
 */
export async function authorizeAutomationById(
  automationId: string,
  userId: string,
  opts?: { requireOnboarded?: boolean },
): Promise<AuthorizeAutomationResult> {
  const service = await createServiceClient()
  const { data: automation } = await service
    .from('automations')
    .select('id, publisher_id, client_workspace_id')
    .eq('id', automationId)
    .single()

  if (!automation) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Automation not found' }, { status: 404 }),
    }
  }

  const workspaceId = (automation.client_workspace_id as string | null) ?? null
  const ownerUserId = automation.publisher_id as string

  if (workspaceId) {
    // Only the onboarding gate is forwarded — never a caller's options object as-is, so no call site
    // can widen this to an external viewer (ENG-914: management is never open to a viewer).
    const actor = await resolveWorkspaceActor(workspaceId, userId, service, opts?.requireOnboarded ? { requireOnboarded: true } : undefined)
    if (!actor.ok) return { ok: false, response: workspaceActorErrorResponse(actor) }
    return { ok: true, client: actor.client, ownerUserId, workspaceId, via: actor.via }
  }

  // Legacy row with no workspace — creator-only (same 404 body so ids stay unenumerable).
  if (ownerUserId !== userId) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Automation not found' }, { status: 404 }),
    }
  }
  return { ok: true, client: service, ownerUserId, workspaceId: null, via: null }
}
