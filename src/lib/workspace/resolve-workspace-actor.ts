import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/lib/supabase/service'
import { isWorkspaceUnlocked, type OnboardingStatus } from './workspace-types'
import { WORKSPACE_LOCKED_REFUSAL } from '@/lib/clients/onboarding-copy'
import { getMcCapabilities } from './mc-capabilities'

/**
 * Resolves the human acting on a workspace, and whether they may.
 *
 * Authorization is `created_by = actor OR is_staff(actor) OR is_workspace_allowlisted(actor_email, workspaceId)`.
 *
 * ─── Viewers are refused unless the caller opts in (ENG-914 follow-up) ───
 *
 * An allowlisted external user may LOOK at any other Mission Control workspace (`via: 'viewer'`),
 * but may not act there. Nearly a hundred callers treat `ok: true` as permission to act, so the
 * viewer arm is deny-by-default: it resolves to `not_authorized` unless the caller passes
 * `{ allowViewer: true }`. Only handlers with no side effects (GET routes, pages that only read)
 * may pass it. Never pass it from a mutation, a server action, the agent effect executor, an agent
 * turn, an automation, a publish, or anything that spends money. The return type only includes
 * `'viewer'` for callers that opted in, so a new mutating caller cannot see a viewer by accident.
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

export interface WorkspaceActorSession<Via extends WorkspaceViewerVia = WorkspaceActorVia> {
  /** The verified workspace record. */
  workspace: WorkspaceActorRow
  /** The Supabase service client (RLS bypassed — authorization already verified). */
  client: SupabaseClient
  /** The verified workspaceId for query filters. */
  workspaceId: string
  /** The human this work executes as — never the workspace creator by default. */
  actorUserId: string
  /** Which arm of the predicate authorized this actor. `'viewer'` only reaches callers that passed
   *  `{ allowViewer: true }` — see {@link WorkspaceViewerActorResult}. */
  via: Via
}

/** The arms that may act on a workspace. */
export type WorkspaceActorVia = 'owner' | 'staff' | 'allowlist'

/** An external user looking at a workspace they are not allowlisted for. Read-only. */
export type WorkspaceViewerVia = WorkspaceActorVia | 'viewer'

export type WorkspaceActorResult<Via extends WorkspaceViewerVia = WorkspaceActorVia> =
  | ({ ok: true } & WorkspaceActorSession<Via>)
  | { ok: false; reason: 'not_authorized' }
  | { ok: false; reason: 'workspace_not_found' }
  | { ok: false; reason: 'infra_error'; error: string }
  // #361 — the actor is authorized but the workspace is still onboarding, and the caller opted into the
  // folded gate (`requireOnboarded`). Carries the workspace so {@link workspaceActorErrorResponse} can
  // emit the same 403 the standalone {@link requireOnboarded} does.
  | { ok: false; reason: 'not_onboarded'; workspace: WorkspaceActorRow }

/** What a read-only caller that passed `{ allowViewer: true }` gets back. */
export type WorkspaceViewerActorResult = WorkspaceActorResult<WorkspaceViewerVia>

/** Options for {@link resolveWorkspaceActor}. */
export interface ResolveWorkspaceActorOptions {
  /** Fold the O6 onboarding gate into the resolve so a side-effecting route can't forget it (#361).
   *  When true, an authorized actor on a not-yet-onboarded workspace resolves to
   *  `{ ok: false, reason: 'not_onboarded' }` — defense-in-depth over the opt-in standalone call. */
  requireOnboarded?: boolean
  /** Let an external Mission Control user who is not allowlisted for this workspace through as
   *  `via: 'viewer'`. Default: refused as `not_authorized`. READ-ONLY callers only (see the header). */
  allowViewer?: false
}

/** Options for a read-only caller that lets viewers through. */
export interface ResolveWorkspaceViewerOptions extends Omit<ResolveWorkspaceActorOptions, 'allowViewer'> {
  allowViewer: true
}

export interface WorkspaceActorRow {
  id: string
  workspace_kind: 'standard'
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
  // ENG-404 U3 — the language MENU, so the generation tools can validate an operator's explicit
  // language choice against what this client actually allows, without a second query.
  content_languages: string[] | null
}

const WORKSPACE_COLUMNS =
  'id, workspace_kind, name, slug, created_by, lens_id, brand_kit_id, agent_config, archived_at, onboarding_status, content_language, content_languages'

/**
 * @returns
 *   - `{ ok: true, ... }` — actor is the creator, is staff, or is allowlisted for this workspace
 *   - `{ ok: true, via: 'viewer' }` — ONLY with `{ allowViewer: true }`: an external Mission Control
 *     user looking at a workspace they are not allowlisted for (read-only)
 *   - `{ ok: false, reason: 'not_authorized' }` — none of the above (including a viewer, by default)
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
  injectedClient: SupabaseClient | undefined,
  options: ResolveWorkspaceViewerOptions,
): Promise<WorkspaceViewerActorResult>
export async function resolveWorkspaceActor(
  workspaceId: string,
  actorUserId: string,
  injectedClient?: SupabaseClient,
  options?: ResolveWorkspaceActorOptions,
): Promise<WorkspaceActorResult>
export async function resolveWorkspaceActor(
  workspaceId: string,
  actorUserId: string,
  injectedClient?: SupabaseClient,
  options?: ResolveWorkspaceActorOptions | ResolveWorkspaceViewerOptions,
): Promise<WorkspaceViewerActorResult> {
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
  if (row.workspace_kind !== 'standard') {
    return { ok: false, reason: 'workspace_not_found' }
  }

  // Owner path first: it needs no RPC, and it is the common case for the
  // self-serve workspaces auto-created at signup.
  let via: WorkspaceViewerVia
  if (row.created_by === actorUserId) {
    via = 'owner'
  } else {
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
    if (staffCheck === true) {
      via = 'staff'
    } else {
      // Not owner, not staff — check allowlist (ENG-885)
      const { data: userData, error: userErr } = await client.auth.admin.getUserById(actorUserId)
      if (userErr || !userData?.user?.email) {
        return { ok: false, reason: 'not_authorized' }
      }

      const { data: allowlistCheck, error: allowlistErr } = await client.rpc('is_workspace_allowlisted', {
        p_email: userData.user.email,
        p_workspace_id: workspaceId,
      })
      if (allowlistErr) {
        return {
          ok: false,
          reason: 'infra_error',
          error: allowlistErr.message ?? 'allowlist RPC failed',
        }
      }
      if (allowlistCheck === true) {
        via = 'allowlist'
      } else {
        // An external user may *look* at any other Mission Control workspace, but cannot act there.
        // Deny by default: only a read-only caller that opted in sees a viewer at all.
        if (options?.allowViewer !== true) {
          return { ok: false, reason: 'not_authorized' }
        }
        const capabilities = await getMcCapabilities(client, actorUserId)
        if (capabilities.kind !== 'external') {
          return { ok: false, reason: 'not_authorized' }
        }
        via = 'viewer'
      }
    }
  }

  // Folded O6 gate (#361): applied AFTER authorization (an unauthorized actor gets the same 403 either
  // way — never told about onboarding state) and only when the caller opts in. Keeps the same semantics
  // as the standalone requireOnboarded, just un-forgettable by a side-effecting route.
  if (options?.requireOnboarded && !isWorkspaceUnlocked(row.onboarding_status)) {
    return { ok: false, reason: 'not_onboarded', workspace: row }
  }

  return { ok: true, workspace: row, client, workspaceId, actorUserId, via }
}

/**
 * The O6 hard gate, server side. A workspace that has not gone live must not be DRIVEN — no agent
 * turn, no generation, no publish, no automation — even by a crafted request that bypasses the UI
 * redirect. Read surfaces (brand-doc, the onboarding flow's own reads) are NOT gated; only
 * side-effecting routes call this.
 *
 * WHAT OPENS IT CHANGED IN U9a (R15): a workspace goes live when its Master Lens reaches Definitive,
 * not when its editorial guideline is approved. Roughly twenty call sites consume this predicate and
 * none of them changes — they simply start opening one onboarding step earlier in a client's
 * lifecycle. The publishing surfaces keep their own approval gates, so this widens who can START
 * work in a workspace, not what can ship from it unreviewed.
 *
 * Grandfathered clients (incl. berita ks) were backfilled `onboarded`, so this is a no-op for
 * every workspace that existed before the release — the gate applies only to NEW clients.
 *
 * @returns a 403 `Response` when the workspace is not live yet, or `null` when it is (the caller
 *   proceeds).
 */
export function requireOnboarded(
  workspace: Pick<WorkspaceActorRow, 'onboarding_status'>,
): Response | null {
  if (!isWorkspaceUnlocked(workspace.onboarding_status)) {
    return Response.json(
      {
        // `error` carries the human sentence, `code` the machine token — matching every sibling
        // error in the routes this is wired into. Putting the token in `error` would show a blocked
        // operator the literal string "workspace_not_onboarded" instead of what to do about it.
        //
        // Not every caller surfaces this sentence: `ChatPanel` reports a hardcoded generic message
        // and never reads the failed response body, so the chat surface still says nothing about the
        // Master Lens. That is a gap this refusal copy cannot close on its own — noted here so the
        // next person does not assume the string reaches every operator who is blocked.
        error: WORKSPACE_LOCKED_REFUSAL,
        // The machine token is UNCHANGED on purpose. No client branches on it today, but it is the
        // stable contract for this refusal, and R29 is about what the operator is TOLD, not about
        // renaming a machine token.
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
  result: Exclude<WorkspaceViewerActorResult, { ok: true }>,
): Response {
  if (result.reason === 'infra_error') {
    console.error('[resolve-workspace-actor] infra error surfacing as 500', {
      error: result.error,
    })
    return Response.json(
      { error: 'workspace_access_check_failed', detail: result.error },
      { status: 500 },
    )
  }
  // #361 — the folded onboarding gate maps to the exact same 403 the standalone requireOnboarded emits
  // (message + `code: 'workspace_not_onboarded'`), so a route using the folded call is indistinguishable
  // from one that called requireOnboarded itself.
  if (result.reason === 'not_onboarded') {
    return requireOnboarded(result.workspace) ?? Response.json(
      { error: 'Workspace not found or access denied' },
      { status: 403 },
    )
  }
  return Response.json(
    { error: 'Workspace not found or access denied' },
    { status: 403 },
  )
}

/**
 * Is this user staff, INDEPENDENTLY of any workspace?
 *
 * ENG-539 (ENG-529 U8). {@link resolveWorkspaceActor}'s `via` cannot answer this: it short-circuits
 * on the owner path, so a staff member who happens to have CREATED the workspace resolves as
 * `'owner'` and never reaches the RPC. Reading `via === 'staff'` as "this person is staff" therefore
 * hides the staff-only control from exactly the people who built the account — which is how a
 * staff-only button ends up invisible to staff.
 *
 * The RPC is the one predicate; a `publishers.is_staff` column read is a second copy of it. Errors
 * resolve to FALSE: a staff check that could not run is not a staff check that passed.
 *
 * ⚠ Not authorization on its own. Every caller pairs this with {@link resolveWorkspaceActor}, which
 * is what establishes that the actor may touch THIS workspace at all.
 */
export async function isStaffActor(
  client: SupabaseClient,
  actorUserId: string,
): Promise<boolean> {
  const { data, error } = await client.rpc('is_staff', { uid: actorUserId })
  if (error) {
    console.error('[resolve-workspace-actor] is_staff RPC failed', { error: error.message })
    return false
  }
  return data === true
}

/**
 * Is this user an external user with workspace allowlist entries?
 * 
 * ENG-885. External users are authenticated non-staff users who have at least one
 * workspace allowlist entry. They can access Mission Control but only see workspaces
 * they're allowlisted for, and cannot generate content (view/approve/publish only).
 * 
 * Returns false for staff (staff bypass allowlist), false for users with no allowlist
 * entries, and true only for non-staff users who have allowlist entries.
 * 
 * @param client - Service client (needs auth.admin access for email lookup)
 * @param actorUserId - The user ID to check
 */
export async function isExternalUser(
  client: SupabaseClient,
  actorUserId: string,
): Promise<boolean> {
  // Staff users are not external
  const isStaff = await isStaffActor(client, actorUserId)
  if (isStaff) {
    return false
  }

  // Get user's email
  const { data: userData, error: userErr } = await client.auth.admin.getUserById(actorUserId)
  if (userErr || !userData?.user?.email) {
    console.error('[resolve-workspace-actor] failed to get user email for external check', { 
      error: userErr?.message 
    })
    return false
  }

  // Check if email has any allowlist entries
  const { data, error } = await client.rpc('get_allowlisted_workspaces', {
    p_email: userData.user.email,
  })
  if (error) {
    console.error('[resolve-workspace-actor] get_allowlisted_workspaces RPC failed', { 
      error: error.message 
    })
    return false
  }

  return Array.isArray(data) && data.length > 0
}

/**
 * Get all workspace IDs that an external user is allowlisted for.
 * 
 * ENG-885. Returns empty array for staff (they see all workspaces via is_staff),
 * or for users with no allowlist entries. Only returns workspace IDs for non-staff
 * users with allowlist entries.
 * 
 * @param client - Service client
 * @param actorUserId - The user ID to check
 * @returns Array of workspace IDs the user can access via allowlist
 */
export async function getAllowlistedWorkspaces(
  client: SupabaseClient,
  actorUserId: string,
): Promise<string[]> {
  // Staff see all workspaces, not filtered by allowlist
  const isStaff = await isStaffActor(client, actorUserId)
  if (isStaff) {
    return []
  }

  // Get user's email
  const { data: userData, error: userErr } = await client.auth.admin.getUserById(actorUserId)
  if (userErr || !userData?.user?.email) {
    console.error('[resolve-workspace-actor] failed to get user email for allowlist lookup', { 
      error: userErr?.message 
    })
    return []
  }

  // Get allowlisted workspaces
  const { data, error } = await client.rpc('get_allowlisted_workspaces', {
    p_email: userData.user.email,
  })
  if (error) {
    console.error('[resolve-workspace-actor] get_allowlisted_workspaces RPC failed', { 
      error: error.message 
    })
    return []
  }

  return Array.isArray(data) ? data.map((row: { workspace_id: string }) => row.workspace_id) : []
}
