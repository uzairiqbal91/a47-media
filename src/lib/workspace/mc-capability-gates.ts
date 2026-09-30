/**
 * Mission Control capability gates for ROUTES (ENG-912).
 *
 * Each helper returns a 403 `NextResponse` for the route to return, or null to proceed. They sit apart
 * from the pure capability model in `mc-capabilities.ts` because they import `next/server`, and that
 * module is reachable from the agent turn workflow, whose bundle must not import `next/server`.
 * Import these from route handlers and server actions only.
 */

import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { canReviewWorkspace, canUserGenerate, getMcCapabilities } from './mc-capabilities'

/**
 * Approve/reject only — not generate, publish, brand, or setup.
 * Staff: any workspace. External: allowlisted workspace only.
 * Returns a 403 for the route to return. Does not throw.
 */
export async function assertCanReview(
  client: SupabaseClient,
  userId: string,
  workspaceId: string,
): Promise<NextResponse | null> {
  const capabilities = await getMcCapabilities(client, userId)
  if (canReviewWorkspace(capabilities, workspaceId)) return null
  return forbiddenResponse('You can only approve or reject work on your own workspace')
}

function forbiddenResponse(message: string): NextResponse {
  return NextResponse.json({ error: 'Forbidden', message }, { status: 403 })
}

/**
 * Block allowlisted external users from generation. Regular creators and staff pass.
 * Returns a 403 for the route to return. Does not throw.
 *
 * @param client - Service-role Supabase client. Allowlist RPCs are not granted to anon or authenticated.
 * @param userId - User ID to check
 */
export async function assertCanGenerate(
  client: SupabaseClient,
  userId: string,
): Promise<NextResponse | null> {
  const canGenerate = await canUserGenerate(client, userId)
  if (canGenerate) return null
  return forbiddenResponse('Content generation is not available for limited access users')
}

/**
 * Block allowlisted external users. Regular dashboard creators (kind `none`) and staff pass.
 * External means allowlisted and not staff — not every non-staff account.
 * Returns a 403 for the route to return. Does not throw.
 *
 * @param client - Service-role Supabase client. Allowlist RPCs are not granted to anon or authenticated.
 * @param userId - User ID to check
 */
export async function forbidIfExternal(
  client: SupabaseClient,
  userId: string,
): Promise<NextResponse | null> {
  const capabilities = await getMcCapabilities(client, userId)
  if (capabilities.kind !== 'external') return null
  return forbiddenResponse('This operation is not available for limited access users')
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
 * @returns 403 when the user is external, otherwise null. Does not throw.
 */
export async function forbidIfLimited(
  client: SupabaseClient,
  userId: string,
): Promise<NextResponse | null> {
  const capabilities = await getMcCapabilities(client, userId)
  if (capabilities.kind !== 'external') return null
  return forbiddenResponse('Content generation is not available for limited access users')
}
