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
  // Check if user is staff
  const { data: isStaff, error: staffError } = await client.rpc('is_staff', { uid: userId })
  
  if (staffError) {
    console.error('[getMcCapabilities] staff check failed', { userId, error: staffError })
    return { kind: 'none', workspaceIds: [] }
  }

  if (isStaff) {
    return { kind: 'staff', workspaceIds: [] }
  }

  // Not staff - check for allowlist entries.
  // admin.getUserById returns { data: { user: User } } — unwrap data.user (same as lookupActorEmail).
  const { data: userData, error: userError } = await client.auth.admin.getUserById(userId)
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
 * Approve/reject only — not generate, publish, brand, or setup.
 * Staff: any workspace. External: allowlisted workspace only.
 */
export async function assertCanReview(
  client: SupabaseClient,
  userId: string,
  workspaceId: string,
): Promise<void> {
  const capabilities = await getMcCapabilities(client, userId)
  if (canReviewWorkspace(capabilities, workspaceId)) return
  throw new Response(
    JSON.stringify({
      error: 'Forbidden',
      message: 'You can only approve or reject work on your own workspace',
    }),
    {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    },
  )
}

/**
 * Check if a user can generate content (staff-only capability).
 *
 * @param client - Service-role Supabase client. Allowlist RPCs are not granted to anon or authenticated.
 * @param userId - User ID to check
 * @returns true if user is staff, false otherwise
 *
 * @example
 * ```ts
 * const canGenerate = await canUserGenerate(supabase, user.id)
 * if (!canGenerate) {
 *   return new Response('Forbidden', { status: 403 })
 * }
 * ```
 */
export async function canUserGenerate(
  client: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const capabilities = await getMcCapabilities(client, userId)
  return capabilities.kind === 'staff'
}

/**
 * Assert that a user can generate content. Throws with 403 response if not.
 *
 * Use this helper in all generate endpoints to enforce consistent capability checks.
 *
 * @param client - Service-role Supabase client. Allowlist RPCs are not granted to anon or authenticated.
 * @param userId - User ID to check
 * @throws Response with 403 status if user cannot generate
 *
 * @example
 * ```ts
 * await assertCanGenerate(supabase, user.id)
 * // Continue with generate logic...
 * ```
 */
export async function assertCanGenerate(
  client: SupabaseClient,
  userId: string,
): Promise<void> {
  const canGenerate = await canUserGenerate(client, userId)
  if (!canGenerate) {
    throw new Response(
      JSON.stringify({ 
        error: 'Forbidden',
        message: 'Content generation is not available for your account'
      }),
      { 
        status: 403,
        headers: { 'Content-Type': 'application/json' }
      }
    )
  }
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

/**
 * Assert that a user is staff (not external). Throws with 403 response if external or no access.
 *
 * Use this for staff-only operations like OAuth connects, workspace/feed CRUD, brand/config changes.
 *
 * @param client - Service-role Supabase client. Allowlist RPCs are not granted to anon or authenticated.
 * @param userId - User ID to check
 * @throws Response with 403 status if user is not staff
 *
 * @example
 * ```ts
 * await forbidIfExternal(supabase, user.id)
 * // Continue with staff-only operation...
 * ```
 */
export async function forbidIfExternal(
  client: SupabaseClient,
  userId: string,
): Promise<void> {
  const capabilities = await getMcCapabilities(client, userId)
  if (capabilities.kind !== 'staff') {
    throw new Response(
      JSON.stringify({ 
        error: 'Forbidden',
        message: 'This operation is only available to staff users'
      }),
      { 
        status: 403,
        headers: { 'Content-Type': 'application/json' }
      }
    )
  }
}

/**
 * Assert that a user can generate content on consumer paths (dashboard creators + staff).
 * 
 * External/limited users (kind === 'external') are forbidden.
 * Regular creators (kind === 'none') are allowed.
 * Staff (kind === 'staff') are allowed.
 * 
 * Use this for consumer generation routes (ai-images, ai-videos, podcasts, power-studio)
 * where both staff AND regular creators should generate, but limited/external users should not.
 *
 * @param client - Service-role Supabase client. Allowlist RPCs are not granted to anon or authenticated.
 * @param userId - User ID to check
 * @throws Response with 403 status if user is limited/external
 *
 * @example
 * ```ts
 * await forbidIfLimited(supabase, user.id)
 * // Continue with consumer generation...
 * ```
 */
export async function forbidIfLimited(
  client: SupabaseClient,
  userId: string,
): Promise<void> {
  const capabilities = await getMcCapabilities(client, userId)
  if (capabilities.kind === 'external') {
    throw new Response(
      JSON.stringify({ 
        error: 'Forbidden',
        message: 'Content generation is not available for limited access users'
      }),
      { 
        status: 403,
        headers: { 'Content-Type': 'application/json' }
      }
    )
  }
}
