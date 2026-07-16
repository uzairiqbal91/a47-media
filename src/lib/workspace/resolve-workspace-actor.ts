import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import type { OnboardingStatus } from './workspace-types'

/**
 * Resolves the human acting on a workspace, and whether they may.
 *
 * Authorization is `created_by = actor OR is_staff(actor)`. This is the single
 * predicate every workspace surface should gate on — the chat route, the agent's
 * tool executors, the Mission Control queue and its detail pages.
 *
 * ─── Why this exists ───
 *
 * Two gated wrappers already hand out a service-role client after a pre-flight
 * predicate: `createWorkspaceScopedClient` (throws; `created_by = userId` only)
 * and `createStaffWorkspaceSession` (discriminated union; `is_staff` only). The
 * workspace *layout* is already cross-staff, so eight of ten staff could open a
 * colleague's workspace and then 404 the moment they used its chat — the list
 * surface and the detail surface disagreed on who was allowed in.
 *
 * Both existing wrappers end in a service-role client, so accepting either
 * predicate widens power by exactly zero: the workspace filter and the publisher
 * filter are the only real boundaries in both cases.
 *
 * ─── Re-verify on every side-effecting call ───
 *
 * Authorizing once at claim time and trusting it for the rest of a turn widens
 * the revocation window from one tool call to the whole turn plus queue latency.
 * Call this again before each side-effecting tool call; a staff flag revoked
 * mid-turn must take effect at the next call, not the next task.
 */

export interface WorkspaceActorSession {
  /** The verified workspace record. */
  workspace: WorkspaceActorRow
  /** The Supabase service client (RLS bypassed — authorization already verified). */
  client: SupabaseClient
  /** The verified workspaceId for query filters. */
  workspaceId: string
  /** The human this work executes as — never the workspace creator by default. */
  actorUserId: string
  /** Which arm of the predicate authorized this actor. */
  via: 'owner' | 'staff'
}

export type WorkspaceActorResult =
  | ({ ok: true } & WorkspaceActorSession)
  | { ok: false; reason: 'not_authorized' }
  | { ok: false; reason: 'workspace_not_found' }
  | { ok: false; reason: 'infra_error'; error: string }

export interface WorkspaceActorRow {
  id: string
  name: string
  slug: string
  created_by: string
  lens_id: string | null
  brand_kit_id: string | null
  agent_config: unknown
  archived_at: string | null
  // ─── Onboarding lifecycle (O1) ───
  // Carried on the resolved actor so the O6 hard gate can decide, from the same lookup that
  // already authorized the actor, whether the workspace's full surface is unlocked yet.
  onboarding_status: OnboardingStatus
  content_language: string | null
}

const WORKSPACE_COLUMNS =
  'id, name, slug, created_by, lens_id, brand_kit_id, agent_config, archived_at, onboarding_status, content_language'

/**
 * @returns
 *   - `{ ok: true, ... }` — actor is the creator, or is staff
 *   - `{ ok: false, reason: 'not_authorized' }` — neither
 *   - `{ ok: false, reason: 'workspace_not_found' }` — missing or archived
 *   - `{ ok: false, reason: 'infra_error', error }` — the lookup or RPC failed
 *
 * `not_authorized` and `workspace_not_found` are distinct so callers and tests
 * can tell them apart, but {@link workspaceActorErrorResponse} collapses both to
 * the same 403 body so workspace ids stay un-enumerable.
 */
export async function resolveWorkspaceActor(
  workspaceId: string,
  actorUserId: string,
  injectedClient?: SupabaseClient,
): Promise<WorkspaceActorResult> {
  const client = injectedClient ?? (await createServiceClient())

  const { data: workspace, error } = await client
    .from('client_workspaces')
    .select(WORKSPACE_COLUMNS)
    .eq('id', workspaceId)
    .is('archived_at', null)
    .single()

  if (error) {
    // PGRST116 ("no rows") is what .single() returns for missing-or-archived.
    // Anything else is infra — surface it as 500, never as a permission denial.
    const code = (error as { code?: string }).code
    if (code === 'PGRST116') {
      return { ok: false, reason: 'workspace_not_found' }
    }
    return {
      ok: false,
      reason: 'infra_error',
      error: error.message ?? 'workspace lookup failed',
    }
  }
  if (!workspace) {
    return { ok: false, reason: 'workspace_not_found' }
  }

  const row = workspace as unknown as WorkspaceActorRow

  // Owner path first: it needs no RPC, and it is the common case for the
  // self-serve workspaces auto-created at signup.
  if (row.created_by === actorUserId) {
    return { ok: true, workspace: row, client, workspaceId, actorUserId, via: 'owner' }
  }

  const { data: staffCheck, error: rpcErr } = await client.rpc('is_staff', {
    uid: actorUserId,
  })
  if (rpcErr) {
    return {
      ok: false,
      reason: 'infra_error',
      error: rpcErr.message ?? 'is_staff RPC failed',
    }
  }
  if (staffCheck !== true) {
    return { ok: false, reason: 'not_authorized' }
  }

  return { ok: true, workspace: row, client, workspaceId, actorUserId, via: 'staff' }
}

/**
 * The O6 hard gate, server side. A workspace that has not completed onboarding (its editorial
 * guideline is not yet approved) must not be DRIVEN — no agent turn, no generation, no publish, no
 * automation — even by a crafted request that bypasses the UI redirect. Read surfaces (brand-doc,
 * the onboarding flow's own reads) are NOT gated; only side-effecting routes call this.
 *
 * Grandfathered clients (incl. berita ks) were backfilled `onboarded`, so this is a no-op for
 * every workspace that existed before the release — the gate applies only to NEW clients.
 *
 * @returns a 403 `NextResponse` when the workspace is still onboarding, or `null` when it is
 *   onboarded (the caller proceeds).
 */
export function requireOnboarded(
  workspace: Pick<WorkspaceActorRow, 'onboarding_status'>,
): NextResponse | null {
  if (workspace.onboarding_status !== 'onboarded') {
    return NextResponse.json(
      {
        // `error` carries the human sentence, `code` the machine token — matching every sibling
        // error in the four routes this is wired into. The four real callers (ChatPanel,
        // PublishDialog, the automations wizard, Step1SelectArticle) all render `.error` directly
        // and none read `.detail`, so putting the token in `error` showed a blocked operator the
        // literal string "workspace_not_onboarded" instead of what to do about it.
        error:
          'This client is still onboarding. Approve its editorial guideline in Mission Control before generating, publishing, or automating.',
        code: 'workspace_not_onboarded',
      },
      { status: 403 },
    )
  }
  return null
}

/**
 * Map a failed {@link resolveWorkspaceActor} to an HTTP response.
 *
 * `not_authorized` and `workspace_not_found` collapse to one 403 body so a
 * prober can't diff responses to enumerate workspace ids. `infra_error` is a
 * 500 — a transient DB failure must not read as "you don't have permission".
 */
export function workspaceActorErrorResponse(
  result: Exclude<WorkspaceActorResult, { ok: true }>,
): NextResponse {
  if (result.reason === 'infra_error') {
    console.error('[resolve-workspace-actor] infra error surfacing as 500', {
      error: result.error,
    })
    return NextResponse.json(
      { error: 'workspace_access_check_failed', detail: result.error },
      { status: 500 },
    )
  }
  return NextResponse.json(
    { error: 'Workspace not found or access denied' },
    { status: 403 },
  )
}
