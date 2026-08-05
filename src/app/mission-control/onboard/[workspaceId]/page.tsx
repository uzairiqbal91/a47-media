import { redirect, notFound } from 'next/navigation'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getCurrentLensVersion } from '@/lib/clients/lens-persistence'
import { getCurrentInterview } from '@/lib/clients/interview-persistence'
import { loadCurrentEditorialGuideline } from '@/lib/clients/client-crud'
import { loadComplianceConfig } from '@/lib/clients/compliance-config'
import { OnboardingFlow } from '@/components/mission-control/OnboardingFlow'
import { workspaceHasDefinitiveMasterLens } from '@/lib/clients/definitive-master-lens'
import { deriveWorkspaceCompletion } from '@/lib/clients/workspace-completion'
import { loadClientConfirmation } from '@/lib/clients/lens-client-confirmation'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import type { ClientConfirmationState } from '@/components/clients/ClientConfirmationCard'
import type { WorkspaceRow } from '@/lib/workspace/workspace-types'

/**
 * `/mission-control/onboard/[workspaceId]` — the client onboarding flow (O4).
 *
 * Staff-only. Fetches the SAME pipeline reads the (retiring) Clients detail page fetched — a move,
 * not a rebuild — plus the onboarding-basics initial values (content_language + compliance config),
 * and hands them to `OnboardingFlow`, which re-mounts `PipelineStepper` as the guideline spine.
 */

type Params = { params: Promise<{ workspaceId: string }> }

export default async function OnboardClientPage({ params }: Params) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    redirect('/auth/login')
  }

  // Staff gate — reads `publishers.is_staff` (RLS allows self-read).
  const { data: publisher } = await supabase
    .from('publishers')
    .select('is_staff')
    .eq('id', user.id)
    .single()
  if (publisher?.is_staff !== true) {
    redirect('/dashboard')
  }

  const service = await createServiceClient()
  const { data: workspaceData } = await service
    .from('client_workspaces')
    .select('*')
    .eq('id', workspaceId)
    .is('archived_at', null)
    .single()
  if (!workspaceData) {
    notFound()
  }
  const workspace = workspaceData as WorkspaceRow

  const [sampleLens, qaLens, masterLens, interview, editorialGuidelineState, compliance] =
    await Promise.all([
      getCurrentLensVersion(service, { workspaceId, lensType: 'sample' }),
      getCurrentLensVersion(service, { workspaceId, lensType: 'qa' }),
      getCurrentLensVersion(service, { workspaceId, lensType: 'master' }),
      getCurrentInterview(service, workspaceId),
      loadCurrentEditorialGuideline(workspaceId, service),
      loadComplianceConfig(service, workspaceId),
    ])

  // Master Lens Definitive lookup — Step 5 gate (R1) + stale-badge timestamp.
  let masterLensDefinitiveSet = false
  let masterLensDefinitiveAt: string | null = null
  if (workspace.lens_id) {
    const { data: definitiveRow } = await service
      .from('lens_versions')
      .select('created_at')
      .eq('lens_id', workspace.lens_id)
      .eq('lens_type', 'master')
      .eq('is_current', true)
      .eq('is_definitive', true)
      .maybeSingle()
    if (definitiveRow) {
      masterLensDefinitiveSet = true
      masterLensDefinitiveAt = (definitiveRow as { created_at?: string }).created_at ?? null
    }
  }

  // ─── U9a / R32: is this workspace live, and if not, should it be? ───
  //
  // Derived here rather than threaded down from a promotion response — see
  // `WorkspaceCompletionBanner` for why every client-side route to this fact has a place to forget.
  // Uses the SCOPED, currency-free unlock predicate (R17), which is the same question the unlock
  // write asks: a version promoted and since superseded still evidences that this lens reached
  // Definitive, and unlocking is write-once.
  // A FAILED read is not "nothing is promoted" (KTD8, and the predicate's own contract says so).
  // Folding `ok: false` into `pending` renders the banner to nobody in precisely the case where the
  // page cannot rule out that this workspace is promoted-but-locked — hiding the only recovery
  // affordance behind a transient query error. It gets its own state instead.
  const scopedDefinitive = await workspaceHasDefinitiveMasterLens(service, workspaceId)
  if (!scopedDefinitive.ok) {
    console.error('[onboard] definitive-master-lens read failed', {
      workspaceId,
      error: scopedDefinitive.error,
    })
  }

  const sampleInputsUpdatedAt =
    (workspace.sample_inputs?.length ?? 0) > 0 ? workspace.updated_at : null

  // AM display name + current-user display name (Approve dialog + stale badge).
  // `onboarded_by` joins the lookup for R34: without it the derivation asks the map for a name it
  // was never given and silently renders "Live" with no attribution, which reads identically to a
  // grandfathered row that genuinely has none.
  const publisherIds = [workspace.am_user_id, user.id, workspace.onboarded_by].filter(
    (id): id is string => !!id,
  )
  const { data: publishers } = await service
    .from('publishers')
    .select('id, name, display_name')
    .in('id', publisherIds)
  const publisherMap = new Map(
    (publishers ?? []).map((p) => {
      const row = p as { id: string; name: string | null; display_name: string | null }
      return [row.id, row.display_name || row.name || 'Unknown']
    }),
  )
  const amName = workspace.am_user_id ? publisherMap.get(workspace.am_user_id) ?? null : null
  const currentUserDisplayName = publisherMap.get(user.id) ?? 'Unknown'

  // U9b / R34 + U9a / R32 — one derivation, server-side, for all four states.
  //
  // `deriveWorkspaceCompletion` is pure and takes the predicate's THREE-way result rather than a
  // boolean, so "the read failed" cannot be collapsed into "nothing is promoted" here (KTD8). It is
  // computed on the server specifically so `PipelineStepper`'s optimistic-Definitive latch cannot
  // reach it: that latch holds a belief the server has not confirmed, and a "this client is live"
  // banner must never render from one.
  const completion = deriveWorkspaceCompletion({
    onboardingStatus: workspace.onboarding_status,
    onboardedAt: workspace.onboarded_at ?? null,
    onboardedByName: workspace.onboarded_by
      ? publisherMap.get(workspace.onboarded_by) ?? null
      : null,
    definitiveMaster: scopedDefinitive,
  })

  // R35. Read here so the card renders on every visit, not only the one where it was recorded.
  // Never throws the page: a confirmation is a display record, and losing the whole onboarding
  // screen because its read failed would be a far worse outcome than not showing it.
  //
  // ─── But a failed read is NOT "no confirmation" (added in review) ───
  //
  // The catch used to collapse both into `null`, which the card rendered as "Not recorded.
  // Optional." That is the shape `docs/solutions/conventions/
  // a-never-throwing-catch-turns-a-fail-loud-guard-back-into-a-silent-failure.md` records: the
  // never-throw contract is right, but on its own it converts a loud failure into a silent one.
  // Two concrete harms, not one:
  //   1. The operator is told no confirmation exists when the truth is unknown.
  //   2. Worse — the card then offers "Record client confirmation", and the write is an
  //      unconditional UPDATE. Acting on that copy OVERWRITES a real record's name, note,
  //      timestamp and recorder with no history kept.
  // So it gets the same three-way shape `scopedDefinitive` uses above (KTD8), and the alert keeps
  // the failure visible to staff instead of leaving it in a server log nobody reads.
  let clientConfirmation: ClientConfirmationState = { ok: true, confirmation: null }
  try {
    clientConfirmation = {
      ok: true,
      confirmation: await loadClientConfirmation(service, workspaceId),
    }
  } catch (err) {
    clientConfirmation = { ok: false }
    console.error('[onboard] client confirmation read failed', {
      workspaceId,
      error: (err as Error).message,
    })
    // Best-effort by contract — `reportOpsAlert` never throws and never changes this path's
    // behaviour, so awaiting it cannot cost us the page. Deduped per workspace: a persistently
    // broken read is one row whose count climbs, not a stream.
    await reportOpsAlert(service, {
      kind: 'confirmation_read_failed',
      dedupeKey: workspaceId,
      message: `Client-confirmation read failed for workspace ${workspace.name}`,
      context: { workspaceId, error: (err as Error).message },
    })
  }

  const regulated = Boolean(compliance.jurisdiction || compliance.regulator)

  return (
    <OnboardingFlow
      workspaceName={workspace.name}
      basics={{
        workspaceId,
        initialContentLanguage: workspace.content_language,
        initialRegulated: regulated,
        initialJurisdiction: compliance.jurisdiction,
        initialRegulator: compliance.regulator,
      }}
      completion={{
        state: completion.state,
        liveSince: completion.liveSince,
        liveBy: completion.liveBy,
        lensId: workspace.lens_id ?? null,
        currentVersionId: masterLens?.versionId ?? null,
      }}
      clientConfirmation={{
        state: clientConfirmation,
        currentVersionNumber: masterLens?.versionNumber ?? null,
      }}
      pipeline={{
        workspaceId,
        workspaceName: workspace.name,
        amName,
        sampleLens,
        qaLens,
        masterLens,
        interview,
        initialSampleInputs: workspace.sample_inputs ?? [],
        currentGuidelineVersion: editorialGuidelineState?.currentVersion ?? null,
        guidelineVersions: editorialGuidelineState?.versionHistory ?? [],
        masterLensDefinitiveSet,
        masterLensDefinitiveAt,
        sampleInputsUpdatedAt,
        currentUserId: user.id,
        currentUserDisplayName,
      }}
    />
  )
}
