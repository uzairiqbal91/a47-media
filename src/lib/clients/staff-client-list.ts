import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/lib/supabase/server'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'

/**
 * Definitive-lens gate, shared across every Clients-section surface so the
 * "which client workspaces are live" rule lives in ONE place.
 *
 * A lens counts as Definitive when it has a current, definitive `master`
 * version. NOTE: `lens_versions` is NOT soft-deleted (no `archived_at`
 * column) — filtering on it 400s the query. Mission Control shipped that bug
 * once (the gate silently passed nobody); keep the filter list exactly these
 * four predicates. Mirrors `listClientWorkspaces` in `client-crud.ts`.
 */
export async function getDefinitiveLensIds(
  client: SupabaseClient,
  lensIds: string[],
): Promise<Set<string>> {
  const ids = new Set<string>()
  if (lensIds.length === 0) return ids

  const { error, data } = await client
    .from('lens_versions')
    .select('lens_id')
    .in('lens_id', lensIds)
    .eq('lens_type', 'master')
    .eq('is_definitive', true)
    .eq('is_current', true)

  if (error) {
    console.error('[staff-client-list] lens_versions query failed:', error)
    return ids
  }

  for (const v of data ?? []) {
    const row = v as { lens_id: string | null }
    if (row.lens_id) ids.add(row.lens_id)
  }
  return ids
}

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
 * So the gate now asks the question it always meant. `isWorkspaceUnlocked` is the one reader of
 * `onboarding_status` (CLAUDE.md), it fails closed, and it is the same predicate the O6 gate uses —
 * so a client is listed here exactly when the product will let anyone do anything with them.
 *
 * Checked against prod before switching (2026-09-02): all 13 non-archived workspaces with a
 * Definitive master lens were `onboarded`, and all 4 `onboarding` workspaces had none. The two
 * gates agreed on every existing row, so no live client disappears from anyone's sidebar.
 *
 * {@link getDefinitiveLensIds} is unchanged and still used by the Clients roster, where "does this
 * client have a Definitive lens" is a BADGE rather than a visibility rule — and where the answer
 * becoming true earlier is accurate, not a bug.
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
    .select('id, name, slug, lens_id, onboarding_status')
    .is('archived_at', null)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('[staff-client-list] client_workspaces query failed:', error)
    return { isStaff: true, workspaces: [] }
  }

  return {
    isStaff: true,
    workspaces: (rows ?? [])
      .filter((w) => isWorkspaceUnlocked((w as { onboarding_status?: string | null }).onboarding_status))
      .map((w) => ({
        id: w.id as string,
        name: w.name as string,
        slug: w.slug as string,
        lens_id: (w.lens_id as string | null) ?? null,
      })),
  }
}
