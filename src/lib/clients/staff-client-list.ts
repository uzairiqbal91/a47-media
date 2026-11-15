import { createServiceClient } from '@/lib/supabase/server'
import { isLiveClientWorkspace } from '@/lib/workspace/workspace-types'
import { allowlistEmail } from '@/lib/workspace/allowlist-email'
import { lookupAllowlistedWorkspaceIds } from '@/lib/workspace/allowlist-lookup'

export interface StaffClientWorkspace {
  id: string
  name: string
  slug: string
  lens_id: string | null
}

export interface StaffClientList {
  /**
   * User role: staff see all live workspaces and may act on them. An external user sees only the
   * live workspaces on their allowlist, and may approve/reject only on those.
   *
   * Returned rather than thrown away because an empty `workspaces` cannot stand in for it: a staff
   * member with no Definitive-lens clients gets `[]` too, and an external user with no allowlist
   * entries also gets `[]`. Callers that need the flag (the shells, to decide whether the bottom
   * tab bar pins Mission Control) would otherwise ask the database the same question a second time
   * in the same request. Fails CLOSED — an RPC error reports both false.
   *
   * ENG-885 / ENG-930: staff and allowlisted externals use Mission Control; `isMcPlaceholder` opens
   * the shell with nothing to show until staff maps the user in SQL.
   */
  isStaff: boolean
  isExternal: boolean
  /** Non-staff, confirmed email, no allowlist row yet — blank Mission Control (ENG-930). */
  isMcPlaceholder: boolean
  /**
   * Live workspaces for the sidebar and launchpad.
   * Staff: all live workspaces. External: only allowlisted live workspaces. Placeholder / regular users: empty.
   */
  workspaces: StaffClientWorkspace[]
  /**
   * ENG-885: Workspace IDs this external user may approve/reject on.
   * Empty for staff. Empty for users with no allowlist.
   */
  allowlistedIds: string[]
  /**
   * Exact-email mappings only (ENG-954). Empty for staff. When a business-domain coworker also
   * inherits other clients, those extras are in `allowlistedIds` but not here — the launchpad uses
   * that split to put a small mark on this login's own client.
   */
  ownWorkspaceIds: string[]
}

function emptyList(partial: Partial<StaffClientList> = {}): StaffClientList {
  return {
    isStaff: false,
    isExternal: false,
    isMcPlaceholder: false,
    workspaces: [],
    allowlistedIds: [],
    ownWorkspaceIds: [],
    ...partial,
  }
}

function toLiveClientList(
  rows: Array<Record<string, unknown>> | null,
): StaffClientWorkspace[] {
  return (rows ?? [])
    // ENG-2109: brands made in chat are not agency clients; Mission Control lists them on their own.
    .filter((w) => (w as { origin?: string | null }).origin !== 'chat')
    .filter((w) =>
      isLiveClientWorkspace({
        onboarding_status: (w as { onboarding_status?: string | null }).onboarding_status,
        is_personal: (w as { is_personal?: boolean | null }).is_personal,
        is_test: (w as { is_test?: boolean | null }).is_test,
      }),
    )
    .map((w) => ({
      id: w.id as string,
      name: w.name as string,
      slug: w.slug as string,
      lens_id: (w.lens_id as string | null) ?? null,
    }))
}

/**
 * Live standard workspaces, newest first. `onlyIds` narrows the query to those ids (an external
 * user's allowlist); omit it only for staff.
 */
async function loadLiveStandardWorkspaces(
  service: Awaited<ReturnType<typeof createServiceClient>>,
  onlyIds?: string[],
): Promise<{ rows: Array<Record<string, unknown>> | null; error: { message?: string } | null }> {
  let query = service
    .from('client_workspaces')
    .select('id, name, slug, lens_id, onboarding_status, is_personal, is_test, origin')
    .eq('workspace_kind', 'standard')
    .is('archived_at', null)
    .order('created_at', { ascending: false })
  if (onlyIds && onlyIds.length > 0) query = query.in('id', onlyIds)
  const { data: rows, error } = await query
  return { rows: rows as Array<Record<string, unknown>> | null, error }
}

/**
 * Client list for Mission Control: staff and external users.
 *
 * Staff users (`is_staff = true`) see ALL live client workspaces and may act on them.
 * External users (non-staff with allowlist entries, including ENG-954 same-domain coworkers on a
 * business email) see only their allowlisted live workspaces and may approve/reject only there.
 * Non-staff with confirmed email but no allowlist row get `isMcPlaceholder` (empty shell). Regular
 * creators are redirected away from Mission Control.
 *
 * ─── Why liveness and not the Definitive lens (ENG-477) ───
 *
 * This gate used to read `getDefinitiveLensIds`, and for years the two were the same fact: the only
 * thing that promoted a Master Lens was the receipt, which also flipped the workspace to
 * `onboarded`. ENG-477 split them — the voice guide is now settled on onboarding screen 4 and the
 * client goes live on screen 7 — and the sidebar immediately started listing clients three screens
 * before anyone had taken them live.
 *
 * Andre, fifth run-through: *"I also see that Torchlight 7 is already featured on the sidebar. The
 * thing is that it should not feature on the sidebar until the go-live button on the last screen
 * has been clicked."*
 *
 * So the gate now asks the question it always meant. `isLiveClientWorkspace` is the same live rule
 * the Mission Control grid and health-check count use: unlocked, not personal, not a Test client.
 * A sandbox that has gone live still belongs under Test, not in the sidebar next to real clients.
 *
 * Checked against prod before switching (2026-09-02): all 13 non-archived workspaces with a
 * Definitive master lens were `onboarded`, and all 4 `onboarding` workspaces had none. The two
 * gates agreed on every existing row, so no live client disappears from anyone's sidebar.
 *
 * `getDefinitiveLensIds` — the shared gate this file used to export — is DELETED. Its docblock
 * claimed the Clients roster still used it as a badge; the roster does not, and neither did
 * anything else. Mission Control moved to `isWorkspaceUnlocked` in the same change, so the last
 * caller went with it, and the two surfaces were left pointing at each other. A gate nothing calls
 * is not a shared rule, and leaving it exported invites the next reader to wire the wrong one.
 * Its history is in
 * `docs/solutions/integration-issues/mission-control-clients-definitive-lens-visibility.md`.
 *
 * ─── ENG-885: External user allowlist ───
 *
 * Uses the service client AFTER an `is_staff` check or allowlist lookup, which preserves the
 * single-owner RLS invariant on `client_workspaces` — the staff bypass stays at the verified
 * service-client boundary (see `staff-workspace-client.ts`).
 */
export async function listStaffClientWorkspaces(
  userId: string,
): Promise<StaffClientList> {
  const service = await createServiceClient()

  const { data: isStaff, error: staffErr } = await service.rpc('is_staff', {
    uid: userId,
  })
  if (staffErr) {
    console.error('[staff-client-list] is_staff RPC failed:', staffErr)
    return emptyList()
  }

  if (isStaff === true) {
    const { rows, error } = await loadLiveStandardWorkspaces(service)
    if (error) {
      console.error('[staff-client-list] client_workspaces query failed:', error)
      return emptyList({ isStaff: true })
    }
    return emptyList({
      isStaff: true,
      workspaces: toLiveClientList(rows),
    })
  }

  const { data: userData, error: userErr } = await service.auth.admin.getUserById(userId)
  // An unconfirmed email matches no allowlist entry (ENG-925).
  const email = userErr ? null : allowlistEmail(userData?.user)
  if (!email) {
    return emptyList()
  }

  const allowlist = await lookupAllowlistedWorkspaceIds(service, email)
  if (!allowlist.ok) {
    console.error('[staff-client-list] get_allowlisted_workspaces RPC failed:', allowlist.error)
    return emptyList()
  }

  const workspaceIds = allowlist.workspaceIds
  const ownWorkspaceIds = allowlist.exactIds

  if (workspaceIds.length === 0) {
    return emptyList({ isMcPlaceholder: true })
  }

  // Only the workspaces this person is allowlisted for. Other clients stay hidden.
  const { rows, error } = await loadLiveStandardWorkspaces(service, workspaceIds)
  if (error) {
    console.error('[staff-client-list] client_workspaces query for external user failed:', error)
    return {
      isStaff: false,
      isExternal: true,
      isMcPlaceholder: false,
      workspaces: [],
      allowlistedIds: workspaceIds,
      ownWorkspaceIds,
    }
  }

  const allowlisted = new Set(workspaceIds)
  return {
    isStaff: false,
    isExternal: true,
    isMcPlaceholder: false,
    workspaces: toLiveClientList(rows).filter((workspace) => allowlisted.has(workspace.id)),
    allowlistedIds: workspaceIds,
    ownWorkspaceIds,
  }
}

/** Who may load the Mission Control chrome (ENG-930). */
export function canOpenMissionControl(list: StaffClientList): boolean {
  return list.isStaff || list.isExternal || list.isMcPlaceholder
}
