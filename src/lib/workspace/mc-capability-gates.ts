/**
 * Mission Control capability gates for ROUTES (ENG-912).
 *
 * Each helper returns a 403 `NextResponse` for the route to return, or null to proceed. When the
 * capability lookup fails (`kind: 'unknown'`) every gate here answers a retryable 503 instead: a
 * database blip must never let an external user through (ENG-925, fail closed). They sit apart
 * from the pure capability model in `mc-capabilities.ts` because they import `next/server`, and that
 * module is reachable from the agent turn workflow, whose bundle must not import `next/server`.
 * Import these from route handlers and server actions only.
 */

import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/lib/supabase/server'
import { canReviewWorkspace, getMcCapabilities } from './mc-capabilities'

/**
 * Approve/reject only — not generate, publish, brand, or setup.
 *
 * Who may review `workspaceId`: its OWNER (`client_workspaces.created_by`, read here from the row,
 * never from the request), staff (any workspace), or an external user allowlisted for it with a
 * confirmed email. Everyone else gets a 403. A failed owner lookup is a 503, never a pass.
 *
 * @param workspaceId - The workspace the reviewed item belongs to, taken from a server-owned row
 *   (`content_outputs.client_workspace_id`, or the route's workspace the approval row is bound to).
 * Returns a response for the route to return, or null to proceed. Does not throw.
 */
export async function assertCanReview(
  client: SupabaseClient,
  userId: string,
  workspaceId: string,
): Promise<NextResponse | null> {
  const { data: workspace, error } = await client
    .from('client_workspaces')
    .select('created_by')
    .eq('id', workspaceId)
    .is('archived_at', null)
    .maybeSingle()
  if (error) {
    console.error('[assertCanReview] workspace owner lookup failed', { workspaceId, error: error.message })
    return unavailableResponse()
  }
  if ((workspace as { created_by?: string } | null)?.created_by === userId) return null

  const capabilities = await getMcCapabilities(client, userId)
  if (capabilities.kind === 'unknown') return unavailableResponse()
  if (canReviewWorkspace(capabilities, workspaceId)) return null
  return forbiddenResponse('You can only approve or reject work on your own workspace')
}

function forbiddenResponse(message: string): NextResponse {
  return NextResponse.json({ error: 'Forbidden', message }, { status: 403 })
}

/** What a caller is told when access could not be checked (a database blip). Retryable. */
export const ACCESS_CHECK_UNAVAILABLE_MESSAGE = 'We could not check your access just now. Please try again in a moment.'

function unavailableResponse(): NextResponse {
  return NextResponse.json(
    { error: 'access_check_unavailable', message: ACCESS_CHECK_UNAVAILABLE_MESSAGE },
    { status: 503, headers: { 'Retry-After': '5' } },
  )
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
  const capabilities = await getMcCapabilities(client, userId)
  if (capabilities.kind === 'unknown') return unavailableResponse()
  if (capabilities.kind !== 'external') return null
  return forbiddenResponse('Content generation is not available for limited access users')
}

/** What an external user is told when a route refuses them (ENG-925). */
export const EXTERNAL_REVIEW_ONLY_MESSAGE =
  'Your access is review-only: you can view, approve and reject content, but not create, edit, render, connect accounts, spend credits or publish.'

/**
 * Block allowlisted external users. Regular dashboard creators (kind `none`) and staff pass.
 * External means allowlisted and not staff — not every non-staff account.
 *
 * ENG-925 (Andre, 30 Sep): an external user may only LOOK and APPROVE/REJECT. Every other
 * side-effecting entry point calls this (or `assertCanGenerate` / `forbidIfLimited`, which refuse the
 * same people). Approve/reject routes use `assertCanReview` instead.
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
  if (capabilities.kind === 'unknown') return unavailableResponse()
  if (capabilities.kind !== 'external') return null
  return forbiddenResponse(EXTERNAL_REVIEW_ONLY_MESSAGE)
}

/**
 * {@link forbidIfExternal} for a route that holds no service client of its own: it opens one only to
 * ask. The one-line guard for every side-effecting route that is not an approve/reject (ENG-925).
 */
export async function forbidExternalUser(userId: string): Promise<NextResponse | null> {
  let client: SupabaseClient
  try {
    client = await createServiceClient()
  } catch (error) {
    console.error('[forbidExternalUser] service client unavailable', { userId, error })
    return unavailableResponse()
  }
  return forbidIfExternal(client, userId)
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
 * @returns 403 when the user is external, 503 when that could not be checked, otherwise null. Does not throw.
 */
export async function forbidIfLimited(
  client: SupabaseClient,
  userId: string,
): Promise<NextResponse | null> {
  const capabilities = await getMcCapabilities(client, userId)
  if (capabilities.kind === 'unknown') return unavailableResponse()
  if (capabilities.kind !== 'external') return null
  return forbiddenResponse('Content generation is not available for limited access users')
}
