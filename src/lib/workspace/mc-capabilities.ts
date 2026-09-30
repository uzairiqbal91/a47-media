/**
 * Mission Control capability model (ENG-885).
 *
 * Determines what a user can do in Mission Control based on their role:
 * - **Staff**: Full access (all workspaces, generate, setup/config)
 * - **External**: Can *see* the full A47 Mission Control roster, but may only approve/reject on
 *   allowlisted workspace(s). Everything else is view-only. No generate, chat, or automations.
 *   Brand Setup and Connectors are visible read-only.
 * - **None**: No Mission Control access
 *
 * PURE: no `next/server` import. `resolveWorkspaceActor` imports this module, and the agent turn
 * workflow imports that, so anything here lands in the Workflow DevKit bundle. The route helpers that
 * return a `NextResponse` live in `mc-capability-gates.ts`.
 *
 * CRITICAL: This module exists because `resolveWorkspaceActor.via` short-circuits on `created_by`
 * (ENG-539). An external user who owns a workspace would get `via: 'owner'` and bypass
 * `via === 'allowlist'` checks. The capability model checks `is_staff` directly to prevent this.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

export type McCapabilityKind = 'staff' | 'external' | 'none'

export interface McCapabilities {
  /** The user's Mission Control role */
  kind: McCapabilityKind
  /**
   * Workspace IDs the user may **act** on (approve / reject).
   * - Staff: empty array (staff may act on every workspace via is_staff)
   * - External: allowlisted workspace IDs only
   * - None: empty array
   *
   * Externals still *view* the rest of Mission Control; this list is the action gate, not visibility.
   */
  workspaceIds: string[]
}

/**
 * Determine a user's Mission Control capabilities.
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
  // Allowlist RPCs are service_role-only. A client that cannot call them cannot
  // tell an external user from a regular creator, so callers must pass a service client.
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
    return { kind: 'none', workspaceIds: [] }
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
  const emailRaw = typeof userData?.user?.email === 'string' ? userData.user.email.trim() : ''
  const email = emailRaw.toLowerCase()

  if (userError || !email) {
    console.error('[getMcCapabilities] user lookup failed', { userId, error: userError })
    return { kind: 'none', workspaceIds: [] }
  }

  const { data: allowlistedWorkspaces, error: allowlistError } = await client.rpc(
    'get_allowlisted_workspaces',
    { p_email: email }
  )

  if (allowlistError) {
    console.error('[getMcCapabilities] allowlist check failed', { userId, email, error: allowlistError })
    return { kind: 'none', workspaceIds: [] }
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

/** Staff may review any workspace. Externals may review only their allowlisted workspace(s). */
export function canReviewWorkspace(capabilities: McCapabilities, workspaceId: string): boolean {
  if (capabilities.kind === 'staff') return true
  if (capabilities.kind === 'external') return capabilities.workspaceIds.includes(workspaceId)
  return false
}

/**
 * Staff and regular dashboard creators can generate. Allowlisted non-staff (external) cannot.
 *
 * @param client - Service-role Supabase client. Allowlist RPCs are not granted to anon or authenticated.
 * @param userId - User ID to check
 */
export async function canUserGenerate(
  client: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const capabilities = await getMcCapabilities(client, userId)
  return capabilities.kind !== 'external'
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
