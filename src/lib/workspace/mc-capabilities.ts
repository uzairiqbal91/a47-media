/**
 * Mission Control capability model (ENG-885).
 *
 * Determines what a user can do in Mission Control based on their role:
 * - **Staff**: Full access (all workspaces, generate, setup/config)
 * - **External**: Sees only allowlisted workspace(s), and may approve/reject only on those.
 *   A workspace they are not allowlisted for is hidden and refused. No generate, chat, brand
 *   edits, automations, or publish (ENG-925). Only a CONFIRMED email matches the allowlist
 *   (`allowlistEmail`). On a business domain, a confirmed coworker at the same domain inherits
 *   those workspaces (ENG-954). Public inboxes (Gmail, …) stay exact-email-only.
 * - **None**: Regular dashboard creator, or unconfirmed email — no Mission Control role
 *
 * PURE: no `next/server` import. Agent code (`agent-tools.ts`) imports this module, so keep it safe
 * for the Workflow DevKit bundle. The route helpers that return a `NextResponse` live in
 * `mc-capability-gates.ts`.
 *
 * CRITICAL: This module exists because `resolveWorkspaceActor.via` short-circuits on `created_by`
 * (ENG-539). An external user who owns a workspace would get `via: 'owner'` and bypass
 * `via === 'allowlist'` checks. The capability model checks `is_staff` directly to prevent this.
 */

import type { SupabaseClient, User } from '@supabase/supabase-js'
import { allowlistEmail } from './allowlist-email'
import { lookupAllowlistedWorkspaceIds } from './allowlist-lookup'

/**
 * `unknown` (ENG-925): the lookup failed (a database blip, or no service client), so we cannot tell
 * an external user from anyone else. It is never `none`: every MUTATION gate refuses `unknown` with a
 * retryable 503, so a blip can never let an external user write.
 */
export type McCapabilityKind = 'staff' | 'external' | 'none' | 'unknown'

export interface McCapabilities {
  /** The user's Mission Control role */
  kind: McCapabilityKind
  /**
   * Workspace IDs the user may **act** on (approve / reject).
   * - Staff: empty array (staff may act on every workspace via is_staff)
   * - External: allowlisted workspace IDs only
   * - None / unknown: empty array
   *
   * Externals see and act only on these workspace IDs (ENG-930).
   */
  workspaceIds: string[]
}

const unknownCapabilities = (): McCapabilities => ({ kind: 'unknown', workspaceIds: [] })

/**
 * Determine a user's Mission Control capabilities.
 *
 * Returns `unknown` when any lookup fails; callers that gate a write must refuse it.
 *
 * @param client - Service-role Supabase client. Allowlist RPCs are not granted to anon or authenticated.
 * @param userId - User ID to check
 * @param verifiedUser - Optional identity from `auth.getUser()` in this request. Rendering may
 * reuse it; mutation gates omit it so they still perform their own fresh identity lookup.
 * @returns Mission Control capabilities
 *
 * @example
 * ```ts
 * const capabilities = await getMcCapabilities(supabase, user.id)
 * if (capabilities.kind !== 'staff') {
 *   return new Response('Forbidden', { status: 403 })
 * }
 * ```
 */
export async function getMcCapabilities(
  client: SupabaseClient,
  userId: string,
  verifiedUser?: Pick<User, 'id' | 'email' | 'email_confirmed_at'>,
): Promise<McCapabilities> {
  if (verifiedUser && verifiedUser.id !== userId) return unknownCapabilities()
  // Allowlist RPCs are service_role-only, so callers must pass a service client.
  //
  // What fails CLOSED (`unknown`) is every way a real client reports a failed lookup: an RPC or
  // `getUserById` that returns `{ error }` (supabase-js returns network and permission failures that
  // way; it does not throw). The three shape checks below (no `rpc`, no `auth.admin`, an RPC that
  // resolves to nothing) cannot happen with a typed `SupabaseClient`; they exist for partial test
  // doubles, which answer `none` as before.
  if (!client || typeof client.rpc !== 'function') {
    console.error('[getMcCapabilities] service client required', { userId })
    return { kind: 'none', workspaceIds: [] }
  }

  const staffResult = await client.rpc('is_staff', { uid: userId })
  if (!staffResult || typeof staffResult !== 'object') {
    console.error('[getMcCapabilities] staff check failed', { userId, error: 'empty rpc result' })
    return { kind: 'none', workspaceIds: [] }
  }
  const { data: isStaff, error: staffError } = staffResult as { data: unknown; error: unknown }
  
  if (staffError) {
    console.error('[getMcCapabilities] staff check failed', { userId, error: staffError })
    return unknownCapabilities()
  }

  if (isStaff === true) {
    return { kind: 'staff', workspaceIds: [] }
  }

  // Not staff - check for allowlist entries.
  // Call as a method so `this` stays bound. A detached getUserById throws before the allowlist RPC.
  // admin.getUserById returns { data: { user: User } } — unwrap data.user (same as lookupActorEmail).
  let user = verifiedUser
  if (!user) {
    const adminAuth = client.auth?.admin
    if (!adminAuth || typeof adminAuth.getUserById !== 'function') {
      console.error('[getMcCapabilities] service client required for allowlist lookup', { userId })
      return { kind: 'none', workspaceIds: [] }
    }
    const { data: userData, error: userError } = await adminAuth.getUserById(userId)
    if (userError) {
      console.error('[getMcCapabilities] user lookup failed', { userId, error: userError })
      return unknownCapabilities()
    }
    // No such auth user: nothing to match against the allowlist.
    if (!userData?.user) return { kind: 'none', workspaceIds: [] }
    user = userData.user
  }
  // An unconfirmed email matches no allowlist entry (ENG-925): the account is a regular creator.
  const email = allowlistEmail(user)
  if (!email) return { kind: 'none', workspaceIds: [] }

  const allowlist = await lookupAllowlistedWorkspaceIds(client, email)
  if (!allowlist.ok) {
    console.error('[getMcCapabilities] allowlist check failed', { userId, error: allowlist.error })
    return unknownCapabilities()
  }

  if (allowlist.workspaceIds.length > 0) {
    return { kind: 'external', workspaceIds: allowlist.workspaceIds }
  }

  return { kind: 'none', workspaceIds: [] }
}

/**
 * The role half of the review rule: staff may review any workspace, externals only their allowlisted
 * workspace(s). The workspace OWNER may also review theirs; `assertCanReview` checks that from the row.
 */
export function canReviewWorkspace(capabilities: McCapabilities, workspaceId: string): boolean {
  if (capabilities.kind === 'staff') return true
  if (capabilities.kind === 'external') return capabilities.workspaceIds.includes(workspaceId)
  return false
}

/**
 * Staff and regular dashboard creators can generate. Allowlisted non-staff (external) cannot, and
 * neither can anyone whose capabilities could not be looked up (`unknown` fails closed, ENG-925).
 *
 * @param client - Service-role Supabase client. Allowlist RPCs are not granted to anon or authenticated.
 * @param userId - User ID to check
 */
export async function canUserGenerate(
  client: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const capabilities = await getMcCapabilities(client, userId)
  return capabilities.kind === 'staff' || capabilities.kind === 'none'
}

/**
 * Check if a user has access to Mission Control (staff or external).
 *
 * @param client - Service-role Supabase client. Allowlist RPCs are not granted to anon or authenticated.
 * @param userId - User ID to check
 * @returns true if user is staff or has allowlist entries, false otherwise
 */
export async function canAccessMissionControl(
  client: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const capabilities = await getMcCapabilities(client, userId)
  return capabilities.kind === 'staff' || capabilities.kind === 'external'
}
