import { createServiceClient } from '@/lib/supabase/server'
import { isLiveClientWorkspace } from '@/lib/workspace/workspace-types'

export interface StaffClientWorkspace {
  id: string
  name: string
  slug: string
  lens_id: string | null
}

export interface StaffClientList {
  /**
   * User role: staff see all workspaces and may act on them; external users see the same live
   * roster as view-only, and may approve/reject only on `allowlistedIds`.
   *
   * Returned rather than thrown away because an empty `workspaces` cannot stand in for it: a staff
   * member with no Definitive-lens clients gets `[]` too, and an external user with no allowlist
   * entries also gets `[]`. Callers that need the flag (the shells, to decide whether the bottom
   * tab bar pins Mission Control) would otherwise ask the database the same question a second time
   * in the same request. Fails CLOSED — an RPC error reports both false.
   *
   * ENG-885: Both staff AND external users can access Mission Control. Staff act on all workspaces;
   * external users view all live clients and act only on allowlisted ones.
   */
  isStaff: boolean
  isExternal: boolean
  /**
   * ENG-885: Live workspaces for the sidebar and launchpad.
   * Staff and external: all live workspaces. Regular users: empty.
   */
  workspaces: StaffClientWorkspace[]
  /**
   * ENG-885: Workspace IDs this external user may approve/reject on.
   * Empty for staff. Empty for users with no allowlist.
   */
  allowlistedIds: string[]
}

function toLiveClientList(
  rows: Array<Record<string, unknown>> | null,
): StaffClientWorkspace[] {
  return (rows ?? [])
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

async function loadAllLiveStandardWorkspaces(
  service: Awaited<ReturnType<typeof createServiceClient>>,
): Promise<{ rows: Array<Record<string, unknown>> | null; error: { message?: string } | null }> {
  const { data: rows, error } = await service
    .from('client_workspaces')
    .select('id, name, slug, lens_id, onboarding_status, is_personal, is_test')
    .eq('workspace_kind', 'standard')
    .is('archived_at', null)
    .order('created_at', { ascending: false })
  return { rows: rows as Array<Record<string, unknown>> | null, error }
}

/**
 * Client list for Mission Control: staff and external users.
 *
 * Staff users (`is_staff = true`) see ALL live client workspaces and may act on them.
 * External users (non-staff with allowlist entries) see the SAME live roster as view-only,
 * and may approve/reject only on allowlisted workspaces.
 * Regular users (non-staff, no allowlist) see nothing.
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
    return { isStaff: false, isExternal: false, workspaces: [], allowlistedIds: [] }
  }

  if (isStaff === true) {
    const { rows, error } = await loadAllLiveStandardWorkspaces(service)
    if (error) {
      console.error('[staff-client-list] client_workspaces query failed:', error)
      return { isStaff: true, isExternal: false, workspaces: [], allowlistedIds: [] }
    }
    return {
      isStaff: true,
      isExternal: false,
      workspaces: toLiveClientList(rows),
      allowlistedIds: [],
    }
  }

  const { data: userData, error: userErr } = await service.auth.admin.getUserById(userId)
  if (userErr || !userData?.user?.email) {
    return { isStaff: false, isExternal: false, workspaces: [], allowlistedIds: [] }
  }

  const email = userData.user.email.trim().toLowerCase()
  const { data: allowlistedIds, error: allowlistErr } = await service.rpc('get_allowlisted_workspaces', {
    p_email: email,
  })
  if (allowlistErr) {
    console.error('[staff-client-list] get_allowlisted_workspaces RPC failed:', allowlistErr)
    return { isStaff: false, isExternal: false, workspaces: [], allowlistedIds: [] }
  }

  const workspaceIds = Array.isArray(allowlistedIds)
    ? allowlistedIds.map((row: { workspace_id: string }) => row.workspace_id)
    : []

  if (workspaceIds.length === 0) {
    return { isStaff: false, isExternal: false, workspaces: [], allowlistedIds: [] }
  }

  // Same live roster staff see — action gating uses allowlistedIds, not this list.
  const { rows, error } = await loadAllLiveStandardWorkspaces(service)
  if (error) {
    console.error('[staff-client-list] client_workspaces query for external user failed:', error)
    return { isStaff: false, isExternal: true, workspaces: [], allowlistedIds: workspaceIds }
  }

  return {
    isStaff: false,
    isExternal: true,
    workspaces: toLiveClientList(rows),
    allowlistedIds: workspaceIds,
  }
}
