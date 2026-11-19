import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/lib/supabase/service'
import { isWorkspaceUnlocked, type OnboardingStatus } from './workspace-types'
import { WORKSPACE_LOCKED_REFUSAL } from '@/lib/clients/onboarding-copy'
import { allowlistEmail } from './allowlist-email'
import { isEmailAllowlistedForWorkspace } from './allowlist-lookup'

/**
 * Resolves the human acting on a workspace, and whether they may.
 *
 * Authorization is `created_by = actor OR is_staff(actor) OR allowlisted (exact email, or same
 * business-domain coworker — ENG-954)`.
 *
 * ─── External users (ENG-930) ───
 *
 * Allowlisted externals may open only the workspace(s) on their allowlist. A workspace they are
 * not allowlisted for is refused, the same as a stranger. Approve/reject still requires allowlist
 * via `assertCanReview`.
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
  via: WorkspaceActorVia
}

/** The arms of the predicate that admit an actor to a workspace. */
export type WorkspaceActorVia = 'owner' | 'staff' | 'allowlist'

export type WorkspaceActorResult =
  | ({ ok: true } & WorkspaceActorSession)
  | { ok: false; reason: 'not_authorized' }
  | { ok: false; reason: 'workspace_not_found' }
  | { ok: false; reason: 'infra_error'; error: string }
  // #361 — the actor is authorized but the workspace is still onboarding, and the caller opted into the
  // folded gate (`requireOnboarded`). Carries the workspace so {@link workspaceActorErrorResponse} can
  // emit the same 403 the standalone {@link requireOnboarded} does.
  | { ok: false; reason: 'not_onboarded'; workspace: WorkspaceActorRow }

/** Options for {@link resolveWorkspaceActor}. */
export interface ResolveWorkspaceActorOptions {
  /** Fold the O6 onboarding gate into the resolve so a side-effecting route can't forget it (#361).
   *  When true, an authorized actor on a not-yet-onboarded workspace resolves to
   *  `{ ok: false, reason: 'not_onboarded' }` — defense-in-depth over the opt-in standalone call. */
  requireOnboarded?: boolean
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
  /** ENG-2114: a person's hidden personal workspace (their own brand), not a brand workspace. */
  is_personal?: boolean | null
  /** ENG-2109: 'chat' for a brand made with add_brand; 'mission_control' for everything else. */
  origin?: string | null
}

const WORKSPACE_COLUMNS =
  'id, workspace_kind, name, slug, created_by, lens_id, brand_kit_id, agent_config, archived_at, onboarding_status, content_language, content_languages, is_personal, origin'

/**
 * @returns
 *   - `{ ok: true, ... }` — actor is the creator, is staff, or is allowlisted for this workspace
 *   - `{ ok: false, reason: 'not_authorized' }` — none of the above, including an external Mission
 *     Control user on a workspace they are not allowlisted for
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
  options?: ResolveWorkspaceActorOptions,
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
  if (row.workspace_kind !== 'standard') {
    return { ok: false, reason: 'workspace_not_found' }
  }

  // Owner path first: it needs no RPC, and it is the common case for the
  // self-serve workspaces auto-created at signup.
  let via: WorkspaceActorVia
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
      // An unconfirmed email grants no allowlist access (ENG-925): anyone can sign up with a
      // client's address, so the allowlist trusts only an address its owner has proved.
      const email = userErr ? null : allowlistEmail(userData?.user)
      if (!email) {
        return { ok: false, reason: 'not_authorized' }
      }

      const allowlistCheck = await isEmailAllowlistedForWorkspace(client, email, workspaceId)
      if (!allowlistCheck.ok) {
        return {
          ok: false,
          reason: 'infra_error',
          error: allowlistCheck.error,
        }
      }
      if (allowlistCheck.allowed) {
        via = 'allowlist'
      } else {
        return { ok: false, reason: 'not_authorized' }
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
  result: Exclude<WorkspaceActorResult, { ok: true }>,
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
/**
 * ENG-2145 review — the same check, but `null` when it could not run. For a WRITE whose target
 * depends on the answer (a staff member's retired own brand versus a customer's own brand), "could
 * not check" must refuse, not quietly count as "not staff".
 */
export async function readStaffActor(client: SupabaseClient, actorUserId: string): Promise<boolean | null> {
  const { data, error } = await client.rpc('is_staff', { uid: actorUserId })
  if (error) {
    console.error('[resolve-workspace-actor] is_staff RPC failed', { error: error.message })
    return null
  }
  return data === true
}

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
