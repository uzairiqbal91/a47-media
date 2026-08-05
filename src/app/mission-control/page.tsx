import { createClient, createServiceClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { MissionControlDashboard } from '@/components/mission-control/MissionControlDashboard'
import { getDefinitiveLensIds } from '@/lib/clients/staff-client-list'
import { listExceptions } from '@/lib/mission-control/exceptions'
import { listOpsAlerts } from '@/lib/mission-control/ops-alerts'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'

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
      id, name, slug, lens_id, onboarding_status, am_user_id, updated_at,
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

  // Shared Definitive-lens gate (single source of truth — also drives the
  // cross-staff sidebar list in `listStaffClientWorkspaces`).
  const definitiveLensIds = await getDefinitiveLensIds(service, lensIds)

  const filtered = workspaces.filter(
    (w) => w.lens_id && definitiveLensIds.has(w.lens_id as string)
  )

  // The roster (O4) is the FULL client directory — onboarding AND live — unlike the scoreboard
  // above, which is gated to Definitive-lens clients. Resolve AM display names in one batch.
  const amIds = Array.from(
    new Set(
      workspaces
        .map((w) => w.am_user_id as string | null)
        .filter((id): id is string => !!id),
    ),
  )
  const amNameById = new Map<string, string>()
  if (amIds.length > 0) {
    const { data: amPublishers } = await service
      .from('publishers')
      .select('id, name, display_name')
      .in('id', amIds)
    for (const p of amPublishers ?? []) {
      const row = p as { id: string; name: string | null; display_name: string | null }
      amNameById.set(row.id, row.display_name || row.name || 'Unknown')
    }
  }

  const roster = workspaces.map((w) => {
    const ws = w as {
      id: string
      name: string
      onboarding_status?: string | null
      am_user_id?: string | null
      updated_at?: string | null
    }
    return {
      id: ws.id,
      name: ws.name,
      // Normalised through the ONE shared predicate (U9a). This used to be an inline
      // `=== 'onboarding'` literal, which failed OPEN in the opposite direction to the server gate:
      // any value that was not exactly 'onboarding' rendered here as a live client. Downstream
      // (`ClientRoster`) compares literals, so normalising here is what makes that safe.
      onboardingStatus: (isWorkspaceUnlocked(ws.onboarding_status) ? 'onboarded' : 'onboarding') as
        | 'onboarding'
        | 'onboarded',
      amName: ws.am_user_id ? amNameById.get(ws.am_user_id) ?? null : null,
      lastActivity: ws.updated_at ?? null,
    }
  })

  // The exception stream is NOT gated on the Definitive-lens filter above. That filter
  // answers "which clients are live enough to show a scoreboard for"; this answers "who
  // needs a human right now". A client mid-onboarding whose run just failed still needs one.
  // The exception stream and the U14 ops-alerts panel are independent reads — load them together.
  const [queue, opsAlerts] = await Promise.all([listExceptions(user.id), listOpsAlerts(user.id)])

  return <MissionControlDashboard workspaces={filtered} queue={queue} roster={roster} opsAlerts={opsAlerts} />
}
