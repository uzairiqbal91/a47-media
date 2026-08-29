import { createClient, createServiceClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { MissionControlDashboard } from '@/components/mission-control/MissionControlDashboard'
import { listExceptions } from '@/lib/mission-control/exceptions'
import { listOpsAlerts } from '@/lib/mission-control/ops-alerts'
import { loadRosterComplianceStates } from '@/lib/mission-control/roster-compliance'
import { buildLaunchpadModel, type LaunchpadWorkspaceRow } from '@/lib/mission-control/launchpad'
import { loadSlopTells } from '@/lib/mission-control/slop-tells'

/**
 * Mission Control — the launchpad (ENG-436).
 *
 * RLS on `client_workspaces` is single-owner (`created_by = auth.uid()`), so the user-bound client
 * would bifurcate visibility across staff — staff A could not see workspaces created by staff B. We
 * fetch via the service client AFTER verifying `is_staff`, which preserves the shared-visibility
 * actor invariant (mirrors `/dashboard/clients/page.tsx`).
 *
 * ─── One query feeds the whole page ───
 *
 * Every region — the tile grid, the health-check line, the four folds, the numbers strip — is
 * derived from the single select below plus the exception and ops-alert loads that were already
 * here. `launchpad.ts` does the deriving. The page got THREE columns wider and TWO queries lighter
 * than the version it replaces: the Definitive-lens gate and the writer-constraints batch are both
 * gone, because nothing on the launchpad renders either.
 *
 * ─── "Live" is now UNLOCKED, not "Master Lens is Definitive" ───
 *
 * The page used to gate its scoreboard on a current Definitive master lens. It now keys on the same
 * predicate the workspace layout's front door enforces, so a tile always opens. The two rules can
 * disagree in both directions and the sidebar still uses the Definitive one — see the plan's
 * System-Wide Impact. A census run before this shipped found zero rows where they disagree.
 *
 * ─── Why the query's `error` is checked rather than defaulted to [] ───
 *
 * A select naming a column production does not have returns a PostgREST 400. The old code read
 * `data` only, so that arrived as an empty client list: Mission Control rendered a calm, working,
 * completely empty page. That has happened here before
 * (docs/solutions/integration-issues/mission-control-clients-definitive-lens-visibility.md). The
 * error now becomes a state the dashboard renders as a failure, not as "no clients".
 */
export default async function MissionControlPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/auth/login')

  const { data: isStaff } = await supabase.rpc('is_staff', { uid: user.id })

  if (!isStaff) {
    // A plain staff-only note. The page used to render its empty state here, complete with a
    // working-looking Add client button that 403s — an invitation to do something impossible.
    return <MissionControlDashboard isStaff={false} userId={user.id} />
  }

  const service = await createServiceClient()

  const { data: rawWorkspaces, error: workspacesError } = await service
    .from('client_workspaces')
    .select(`
      id, name, onboarding_status, am_user_id, updated_at, is_personal, is_test,
      workspace_content_stats (
        draft_count,
        pending_review_count,
        approved_count,
        published_count,
        updated_at
      )
    `)
    .is('archived_at', null)
    .order('created_at', { ascending: false })

  if (workspacesError) {
    console.error('[mission-control] client query failed:', workspacesError)
  }

  const workspaces = (rawWorkspaces ?? []) as unknown as LaunchpadWorkspaceRow[]

  // Resolve AM display names in one batch, never per row.
  const amIds = Array.from(
    new Set(
      workspaces
        .map((w) => w.am_user_id ?? null)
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

  // The exception stream is NOT gated on which clients get tiles. That partition answers "which
  // clients are live enough to launch into"; this answers "who needs a human right now". A client
  // mid-onboarding whose run just failed still needs one, and so does a test workspace.
  const [queue, opsAlerts, complianceStates] = await Promise.all([
    listExceptions(user.id),
    listOpsAlerts(user.id),
    // ENG-288 — for EVERY row, not just live ones: a workspace can be marked regulated during
    // onboarding, which is exactly how Daman Markets acquired a jurisdiction and no approvers.
    loadRosterComplianceStates(service, workspaces.map((w) => w.id)),
  ])

  const model = buildLaunchpadModel({
    rows: workspaces,
    queryFailed: !!workspacesError,
    amNameById,
    complianceById: complianceStates,
    exceptions: queue.exceptions,
    exceptionTotal: queue.total,
    exceptionsPartial: queue.partial,
  })

  // ENG-447 U8 (R17) — the AI-tells tile, scoped to the SAME live partition the other tiles use.
  //
  // Loaded after the model rather than inside the `Promise.all` above, because it needs the live
  // workspace ids that partition produces. Passing the ids in rather than re-deriving them here is
  // the point: a test or onboarding workspace's throwaway drafts are excluded by exactly the
  // mechanism that excludes them everywhere else, rather than by a second rule free to drift.
  const slopTells = await loadSlopTells(service, model.live.map((c) => c.id))

  return (
    <MissionControlDashboard
      isStaff
      userId={user.id}
      model={model}
      opsAlerts={opsAlerts}
      slopTells={slopTells}
    />
  )
}
