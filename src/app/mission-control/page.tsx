import { createClient, createServiceClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { MissionControlDashboard } from '@/components/mission-control/MissionControlDashboard'

/**
 * Mission Control (U2): list is gated by Master-Lens Definitive state.
 *
 * RLS on `client_workspaces` is single-owner (`created_by = auth.uid()`), so
 * the user-bound client would bifurcate visibility across staff — staff A
 * could not see workspaces created by staff B. We fetch via the service
 * client AFTER verifying `is_staff`, which preserves the shared-visibility
 * actor invariant (mirrors `/dashboard/clients/page.tsx`).
 *
 * The filter is `EXISTS (lens_versions.is_definitive)` semantics, expressed
 * as a two-step JS fetch (mirrors `listClientWorkspaces` in
 * `src/lib/clients/client-crud.ts`) — a bare `lens_id IS NOT NULL` check
 * would leak workspaces whose lens was set by some other path.
 */
export default async function MissionControlPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/auth/login')

  const { data: isStaff } = await supabase.rpc('is_staff', { uid: user.id })

  if (!isStaff) {
    return <MissionControlDashboard workspaces={[]} />
  }

  const service = await createServiceClient()

  const { data: rawWorkspaces } = await service
    .from('client_workspaces')
    .select(`
      id, name, slug, lens_id,
      lenses!client_workspaces_lens_id_fkey (id, name),
      workspace_content_stats (
        draft_count,
        pending_review_count,
        approved_count,
        published_count
      )
    `)
    .is('archived_at', null)
    .order('created_at', { ascending: false })

  const workspaces = rawWorkspaces ?? []

  const lensIds = workspaces
    .map((w) => w.lens_id as string | null)
    .filter((id): id is string => !!id)

  const definitiveLensIds = new Set<string>()
  if (lensIds.length > 0) {
    // Defensive `archived_at IS NULL` (C-006): the `is_definitive=true`
    // predicate alone is unlikely to match an archived row in practice
    // (archived versions shouldn't be Definitive), but stating the soft-delete
    // filter explicitly makes intent unambiguous and matches the convention
    // in `loadMasterLens` / `listClientWorkspaces`.
    const { data: versions } = await service
      .from('lens_versions')
      .select('lens_id')
      .in('lens_id', lensIds)
      .eq('lens_type', 'master')
      .eq('is_definitive', true)
      .eq('is_current', true)
      .is('archived_at', null)
    for (const v of versions ?? []) {
      const row = v as { lens_id: string | null }
      if (row.lens_id) definitiveLensIds.add(row.lens_id)
    }
  }

  const filtered = workspaces.filter(
    (w) => w.lens_id && definitiveLensIds.has(w.lens_id as string)
  )

  return <MissionControlDashboard workspaces={filtered} />
}
