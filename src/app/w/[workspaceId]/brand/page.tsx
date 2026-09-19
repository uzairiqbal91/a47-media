import { notFound, redirect } from 'next/navigation'

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'
import { loadBrandBook } from '@/lib/clients/brand-book'
import { loadUndoableReonboarding } from '@/lib/clients/reonboarding-history'
import { loadBrandSoundSummary } from '@/lib/clients/brand-setup-summary'
import { deriveBrandSetupStatus } from '@/lib/clients/brand-setup-status'
import { BRAND_SCREEN_PARAM, parseBrandScreen } from '@/lib/clients/brand-screen-param'
import { resolvePublisherDisplayName } from '@/lib/clients/publisher-display-name'
import { lensReviewGateState } from '@/lib/clients/lens-review-open-findings'
import { BrandSetupOverview } from '@/components/workspace/brand/BrandSetupOverview'
import { BrandScreen } from '@/components/workspace/brand/BrandScreen'
import { DesktopOnly } from '@/components/workspace/DesktopOnly'

/**
 * ENG-481 — Brand Setup. `/w/[workspaceId]/brand`, and `?screen=voice|rules|look|sound`.
 *
 * ─── One route, two shapes ───
 *
 * With no `screen` this is the OVERVIEW: four status cards, readable on a phone, no editors.
 * With one it is that section's focused screen, which carries the editors and is desktop-only —
 * the same wall the whole page used to stand behind, now only where the width is needed.
 *
 * The screen is in the URL rather than component state because the editors call
 * `router.refresh()` after a save, and state would snap back to the overview on every refresh.
 *
 * ─── Why this is a SERVER component ───
 *
 * Every screen needs the master lens version, the guideline version, the compliance posture and
 * the confirmed writing limits from ONE consistent snapshot, so no screen can show a version a
 * neighbouring one disagrees with. `loadBrandBook` reads them together.
 *
 * ─── The gate ───
 *
 * The workspace layout already refuses a locked workspace and bounces it to onboarding, so a
 * request that reaches here is for a workspace the caller may see. Staff get the editors; a
 * non-staff owner gets the same document, read-only (`canEdit`) — it is THEIR brand document, and
 * the thing they must not be able to do is change what the writer is held to.
 */

export const dynamic = 'force-dynamic'

type Props = {
  params: Promise<{ workspaceId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function WorkspaceBrandPage({ params, searchParams }: Props) {
  const [{ workspaceId }, query] = await Promise.all([params, searchParams])
  const screen = parseBrandScreen(query[BRAND_SCREEN_PARAM])

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/auth/login')

  const service = await createServiceClient()
  const { data: workspaceRow } = await service
    .from('client_workspaces')
    .select('id, name, created_by, onboarding_status')
    .eq('id', workspaceId)
    .eq('workspace_kind', 'standard')
    .is('archived_at', null)
    .maybeSingle()

  const workspace = workspaceRow as {
    id: string
    name: string
    created_by: string | null
    onboarding_status: string | null
  } | null
  if (!workspace) notFound()

  const { data: publisher } = await supabase
    .from('publishers')
    .select('is_staff')
    .eq('id', user.id)
    .maybeSingle()
  const isStaff = (publisher as { is_staff?: boolean } | null)?.is_staff === true

  // ONE predicate, the one this codebase uses everywhere: the creator, or staff.
  if (!isStaff && workspace.created_by !== user.id) notFound()

  const live = isWorkspaceUnlocked(workspace.onboarding_status)
  const [data, currentUserDisplayName, sound] = await Promise.all([
    loadBrandBook(service, { workspaceId, workspaceName: workspace.name, live }),
    resolvePublisherDisplayName(service, user.id),
    // Only the overview's Sound card needs the voice settings; the screens do not.
    screen ? Promise.resolve(null) : loadBrandSoundSummary(service, workspaceId),
  ])

  if (!screen) {
    const status = deriveBrandSetupStatus({
      live,
      masterLens: data.masterLens
        ? {
            versionNumber: data.masterLens.versionNumber,
            isDefinitive: data.masterLens.isDefinitive,
            definitiveVersionNumber: data.masterLens.definitiveVersionNumber,
          }
        : null,
      rulesReview: data.rulesReview,
      visualIdentity: data.visualIdentity,
      logoUrl: data.logoUrl,
      websiteUrl: data.websiteUrl,
      colorOverrides: data.colorOverrides,
      hasUploadedLogo: data.hasUploadedLogo,
      sound,
    })
    // ENG-564 — read only for the operators who could act on it. A non-staff owner is never
    // offered the undo, so resolving it for them would be a query whose answer is discarded.
    const lastChange = isStaff && live ? await loadUndoableReonboarding(service, workspaceId) : null

    return (
      <BrandSetupOverview
        data={data}
        status={status}
        canEdit={isStaff}
        lastChange={lastChange}
      />
    )
  }

  // ENG-481 round 2 — the Voice screen's rail says where the lens review stands (clear, needs
  // one, running, undecided). Read here, on the server, so the draft block never paints a state
  // the review card disagrees with.
  const reviewGate =
    screen === 'voice' && data.masterLens
      ? await lensReviewGateState(service, workspaceId, {
          versionId: data.masterLens.versionId,
          versionNumber: data.masterLens.versionNumber,
        })
      : null

  return (
    <DesktopOnly
      title="Editing Brand Setup needs a bigger screen"
      body="The voice guide, the rules, the colours, typefaces and logo are edited side by side and compared as you go. That works at a desk and badly on a phone, so we do not pretend otherwise. The overview still reads on a phone."
      resumeHref={`/w/${workspaceId}/brand?${BRAND_SCREEN_PARAM}=${screen}`}
    >
      <BrandScreen
        screen={screen}
        data={data}
        canEdit={isStaff}
        currentUserDisplayName={currentUserDisplayName ?? 'Staff'}
        reviewGate={reviewGate}
      />
    </DesktopOnly>
  )
}
