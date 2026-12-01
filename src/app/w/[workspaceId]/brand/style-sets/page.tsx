import { notFound, redirect } from 'next/navigation'

import { getRequestAuth } from '@/lib/auth/request-auth'
import { resolveWorkspaceActorForRender } from '@/lib/workspace/render-workspace-actor'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'
import { loadBrandBook } from '@/lib/clients/brand-book'
import { loadReferenceSets } from '@/lib/brand/reference-sets'
import { brandSetupHref } from '@/lib/clients/brand-screen-param'
import { STYLE_SET_ROUND_PARAM, isStyleSetGeneratorEnabled, styleSetGeneratorHref, styleSetProviderKind } from '@/lib/brand/style-set-generator'
import { styleGeneratorRoleForPage } from '@/lib/brand/style-generation-role'
import { DesktopOnly } from '@/components/workspace/DesktopOnly'
import { StyleSetWizard } from '@/components/workspace/brand/style-sets/StyleSetWizard'
import { REEL_ROUND_PARAM } from '@/lib/brand/reel-round-client'

/**
 * ENG-1544 — Brand Setup › Styles › New style set: `/w/[workspaceId]/brand/style-sets`, with
 * `?round=<id>` once a round exists.
 *
 * ─── The gate ───
 *
 * Behind `STYLE_SET_GENERATOR_ENABLED`. ENG-1544 opened it to staff; ENG-1553 (Andre, 1 Dec 2026) to
 * every client owner whose brand is billed to their own account. The same admission as Brand Setup
 * (`resolveWorkspaceActor`), then the routes' rule (`styleGeneratorRoleForPage`): anyone else (an
 * allowlisted reviewer, an external person, the owner of a brand A47 pays for) gets a 404, not a
 * read-only copy, because this page's only purpose is to spend usage. The flag off is a 404 too.
 *
 * Desktop only like the other Brand Setup screens: five decks side by side need the width.
 */

export const dynamic = 'force-dynamic'

type Props = {
  params: Promise<{ workspaceId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function StyleSetGeneratorPage({ params, searchParams }: Props) {
  const [{ workspaceId }, query] = await Promise.all([params, searchParams])
  if (!isStyleSetGeneratorEnabled()) notFound()

  const { user } = await getRequestAuth()
  if (!user) redirect('/auth/login')

  const actor = await resolveWorkspaceActorForRender(workspaceId, user.id)
  if (!actor.ok) notFound()
  const { workspace, client } = actor
  const role = await styleGeneratorRoleForPage(client, { workspaceId, userId: user.id, via: actor.via })
  if (!role) notFound()

  const roundParam = query[STYLE_SET_ROUND_PARAM]
  const roundId = typeof roundParam === 'string' && roundParam.trim() ? roundParam.trim() : null
  // ENG-1563 — a reel round has its own id in `?reel=`.
  const reelParam = query[REEL_ROUND_PARAM]
  const reelRoundId = typeof reelParam === 'string' && reelParam.trim() ? reelParam.trim() : null

  const live = isWorkspaceUnlocked(workspace.onboarding_status)
  const [data, sets] = await Promise.all([
    loadBrandBook(client, { workspaceId, workspaceName: workspace.name, live }),
    loadReferenceSets(client, workspaceId),
  ])
  // The style in use today, named in the Save dialog so the person knows it stays saved.
  const identity = data.visualIdentity as { style_reference_kind?: string; style_reference_asset_ids?: string[] } | null
  const inUseIds = identity?.style_reference_kind === 'reference_set' ? (identity.style_reference_asset_ids ?? []).join(',') : ''
  const currentStyle = inUseIds ? sets.find((set) => set.items.filter((item) => item.enabled).map((item) => item.assetId).join(',') === inUseIds) ?? null : null

  return (
    <DesktopOnly
      title="Making a style set needs a bigger screen"
      body="Five sets are compared side by side, each as a whole deck. That works at a desk and badly on a phone. The Styles overview still reads on a phone."
      resumeHref={roundId ? styleSetGeneratorHref(workspaceId, roundId) : brandSetupHref(workspaceId, 'styles')}
    >
      <StyleSetWizard
        workspaceId={workspaceId}
        providerKind={styleSetProviderKind()}
        initialRoundId={roundId}
        initialReelRoundId={reelRoundId}
        currentStyleName={currentStyle?.name ?? null}
        role={role}
      />
    </DesktopOnly>
  )
}
