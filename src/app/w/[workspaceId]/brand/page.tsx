import { notFound, redirect } from 'next/navigation'

import { getRequestAuth } from '@/lib/auth/request-auth'
import { isStaffActor } from '@/lib/workspace/resolve-workspace-actor'
import { resolveWorkspaceActorForRender } from '@/lib/workspace/render-workspace-actor'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'
import { loadBrandBook } from '@/lib/clients/brand-book'
import { loadUndoableReonboarding } from '@/lib/clients/reonboarding-history'
import { brandStylesSummary, loadBrandSoundSummary, loadVideoStyleNames } from '@/lib/clients/brand-setup-summary'
import { deriveBrandSetupStatus } from '@/lib/clients/brand-setup-status'
import { BRAND_SCREEN_PARAM, parseBrandScreen } from '@/lib/clients/brand-screen-param'
import { resolvePublisherDisplayName } from '@/lib/clients/publisher-display-name'
import { lensReviewGateState } from '@/lib/clients/lens-review-open-findings'
import { BrandSetupOverview } from '@/components/workspace/brand/BrandSetupOverview'
import { BrandScreen } from '@/components/workspace/brand/BrandScreen'
import { DesktopOnly } from '@/components/workspace/DesktopOnly'
import { shelfCounts } from '@/lib/knowledge/shelf-store'
import { canUseShelf } from '@/lib/knowledge/shelf-access'
import { isStyleSetGeneratorEnabled, styleSetProviderKind } from '@/lib/brand/style-set-generator'
import { styleGeneratorRoleForPage } from '@/lib/brand/style-generation-role'

/**
 * ENG-481 — Brand Setup. `/w/[workspaceId]/brand`, and `?screen=voice|rules|identity|styles|knowledge`.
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
 * request that reaches here is for a workspace the caller may see. Admission is the same predicate
 * as the layout (`resolveWorkspaceActor`): owner, staff, or allowlisted. Staff get the editors; a
 * non-staff owner or allowlisted client gets the same document, read-only (`canEdit`) — they may
 * read their brand, and the thing they must not be able to do is change what the writer is held to.
 */

export const dynamic = 'force-dynamic'

type Props = {
  params: Promise<{ workspaceId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function WorkspaceBrandPage({ params, searchParams }: Props) {
  const [{ workspaceId }, query] = await Promise.all([params, searchParams])
  const screen = parseBrandScreen(query[BRAND_SCREEN_PARAM])

  // ENG-1219 — the Auth call and the access check are the ones the workspace layout already made
  // for this request (same predicate, remembered for the request only).
  const { user } = await getRequestAuth()
  if (!user) redirect('/auth/login')

  const actor = await resolveWorkspaceActorForRender(workspaceId, user.id)
  if (!actor.ok) notFound()
  const { workspace, client } = actor
  const isStaff = await isStaffActor(client, user.id)
  // ENG-1525 — the knowledge shelf is the owner's as well as staff's; a review-only guest may not
  // read it. The same predicate the routes use (`authorizeShelf`), which re-check it on every request.
  const canUseKnowledge = await canUseShelf(client, user.id, actor.via)

  const live = isWorkspaceUnlocked(workspace.onboarding_status)
  const [data, currentUserDisplayName, sound, videoStyles, knowledge] = await Promise.all([
    loadBrandBook(client, { workspaceId, workspaceName: workspace.name, live }),
    resolvePublisherDisplayName(client, user.id),
    // Only the overview's Identity card needs the narrator; the screens do not.
    screen ? Promise.resolve(null) : loadBrandSoundSummary(client, workspaceId),
    // ENG-1332 — the Styles card's video style names. `client` is the actor's service client.
    screen ? Promise.resolve(null) : loadVideoStyleNames(client, workspaceId),
    // ENG-1525 — the overview's Knowledge card count.
    screen || !canUseKnowledge ? Promise.resolve(null) : shelfCounts(client, workspaceId),
  ])

  if (!screen) {
    const styles = brandStylesSummary(videoStyles, data.visualIdentity)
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
      styles,
    })
    // ENG-564 — read only for the operators who could act on it. A non-staff owner is never
    // offered the undo, so resolving it for them would be a query whose answer is discarded.
    const lastChange = isStaff && live ? await loadUndoableReonboarding(client, workspaceId) : null

    return (
      <BrandSetupOverview
        data={data}
        status={status}
        canEdit={isStaff}
        lastChange={lastChange}
        knowledge={canUseKnowledge ? knowledge : 'private'}
      />
    )
  }

  // ENG-1525 — the Knowledge screen works on a phone: it is a list with switches, not side-by-side editors.
  if (screen === 'knowledge') {
    return (
      <BrandScreen
        screen={screen}
        data={data}
        canEdit={isStaff}
        currentUserDisplayName={currentUserDisplayName ?? 'Staff'}
        reviewGate={null}
        canUseKnowledge={canUseKnowledge}
      />
    )
  }

  // ENG-481 round 2 — the Voice screen's rail says where the lens review stands (clear, needs
  // one, running, undecided). Read here, on the server, so the draft block never paints a state
  // the review card disagrees with.
  // ENG-1544 — the style set generator on Styles, behind its flag. ENG-1553 — staff, and the brand's owner
  // when the brand is billed to their own account (the same rule as the routes).
  const generatorRole = screen === 'styles' && isStyleSetGeneratorEnabled()
    ? await styleGeneratorRoleForPage(client, { workspaceId, userId: user.id, via: actor.via })
    : null
  const generator = generatorRole ? { providerKind: styleSetProviderKind(), role: generatorRole } : null

  const reviewGate =
    screen === 'voice' && data.masterLens
      ? await lensReviewGateState(client, workspaceId, {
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
        generator={generator}
      />
    </DesktopOnly>
  )
}
