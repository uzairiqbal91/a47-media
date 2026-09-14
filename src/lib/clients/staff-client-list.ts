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
   * Whether the caller is staff — the answer this function already had to compute.
   *
   * Returned rather than thrown away because an empty `workspaces` cannot stand in for it: a staff
   * member with no Definitive-lens clients gets `[]` too. Callers that need the flag (the shells,
   * to decide whether the bottom tab bar pins Mission Control) would otherwise ask the database the
   * same question a second time in the same request. Fails CLOSED — an RPC error reports `false`.
   */
  isStaff: boolean
  workspaces: StaffClientWorkspace[]
}

/**
 * Cross-staff client list for the sidebar: every `is_staff` user sees every
 * non-archived client workspace that has GONE LIVE.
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
 * Returns no workspaces for non-staff (the Clients section is staff-only) or on infra
 * failure. Uses the service client AFTER an `is_staff` check, which preserves
 * the single-owner RLS invariant on `client_workspaces` — the staff bypass
 * stays at the verified service-client boundary (see `staff-workspace-client.ts`).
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
    return { isStaff: false, workspaces: [] }
  }
  if (isStaff !== true) return { isStaff: false, workspaces: [] }

  const { data: rows, error } = await service
    .from('client_workspaces')
    .select('id, name, slug, lens_id, onboarding_status, is_personal, is_test')
    .eq('workspace_kind', 'standard')
    .is('archived_at', null)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('[staff-client-list] client_workspaces query failed:', error)
    return { isStaff: true, workspaces: [] }
  }

  return {
    isStaff: true,
    workspaces: (rows ?? [])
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
      })),
  }
}
