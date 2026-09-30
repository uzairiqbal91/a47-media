/**
 * Mission Control capability model (ENG-885).
 *
 * Determines what a user can do in Mission Control based on their role:
 * - **Staff**: Full access (all workspaces, generate, setup/config)
 * - **External**: Sees ONLY their allowlisted workspace(s) (ENG-914, Andre 30 Sep — overrides
 *   ENG-885's "see the full roster"), and may only look and approve/reject there (ENG-925): nothing
 *   that creates, edits, renders, spends, connects accounts or publishes, on any surface. Every
 *   other workspace is refused by `resolveWorkspaceActor`, reads included. Only a CONFIRMED email
 *   is matched against the allowlist (`allowlistEmail`).
 * - **None**: No Mission Control access (a regular creator, including an unconfirmed allowlisted email)
 *
 * PURE: no `next/server` import. Agent code (`agent-tools.ts`) imports this module, so keep it safe
 * for the Workflow DevKit bundle. The route helpers that return a `NextResponse` live in
 * `mc-capability-gates.ts`.
 *
 * CRITICAL: This module exists because `resolveWorkspaceActor.via` short-circuits on `created_by`
 * (ENG-539). An external user who owns a workspace would get `via: 'owner'` and bypass
 * `via === 'allowlist'` checks. The capability model checks `is_staff` directly to prevent this.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { allowlistEmail } from './allowlist-email'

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
   * For an external user this is also the whole of what they may see (ENG-914).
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
): Promise<McCapabilities> {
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
  // An unconfirmed email matches no allowlist entry (ENG-925): the account is a regular creator.
  const email = allowlistEmail(userData.user)
  if (!email) return { kind: 'none', workspaceIds: [] }

  const { data: allowlistedWorkspaces, error: allowlistError } = await client.rpc(
    'get_allowlisted_workspaces',
    { p_email: email }
  )

  if (allowlistError) {
    console.error('[getMcCapabilities] allowlist check failed', { userId, error: allowlistError })
    return unknownCapabilities()
  }

  if (allowlistedWorkspaces && allowlistedWorkspaces.length > 0) {
    // Map from RPC return type {workspace_id}[] to string[]
    const workspaceIds = Array.isArray(allowlistedWorkspaces)
      ? allowlistedWorkspaces.map(row => 
          typeof row === 'object' && row && 'workspace_id' in row 
            ? String(row.workspace_id) 
            : String(row)
        )
      : []
    return { kind: 'external', workspaceIds }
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
