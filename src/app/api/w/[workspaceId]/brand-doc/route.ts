import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import { getCurrentGuidelineVersion } from '@/lib/clients/editorial-guideline-persistence'

/**
 * GET /api/w/[workspaceId]/brand-doc  (O3)
 *
 * The canonical Brand doc read layer for the workspace Brand tab — "everything the agent knows"
 * in one payload: the unified {@link loadBrandIdentity} identity (voice · visual identity · palette
 * · reference gallery · the APPROVED guideline markdown the agent actually consumes) PLUS the
 * CURRENT structured guideline version so the tab can render every §section with its StatusMarker
 * and offer inline edit + re-approve via the reused EditorialGuidelineEditor.
 *
 * Auth (Load-bearing convention #3): gated by `resolveWorkspaceActor` — `created_by OR is_staff`.
 * The read is available to the workspace owner or any staff member; the EDIT/APPROVE capability
 * is narrower and reported separately as `canApprove`.
 *
 * `canApprove` is modeled as a capability (§G), not a hardcoded gate at the call site: today it
 * resolves to `is_staff`, but a future `client_reviewer` role feeds the same flag so read+approve
 * drops in without touching this route. The approve/save routes it unlocks
 * (`/api/clients/[workspaceId]/editorial-guideline/*`) verify staff themselves — this flag only
 * decides whether the UI offers the affordance.
 *
 * 200 → { identity, currentGuidelineVersion, canApprove, currentUserId, currentUserDisplayName }
 * 401 → unauthenticated
 * 403 → not owner and not staff (collapsed with not-found, ids stay un-enumerable)
 * 500 → infra
 */

export const maxDuration = 30

type Params = { params: Promise<{ workspaceId: string }> }

export async function GET(_request: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Read-only: an external Mission Control viewer may look (ENG-914).
  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, { allowViewer: true })
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const { client, actorUserId, workspace } = actor

  // Capability: can this actor edit + approve the guideline? Today == is_staff; a future
  // client_reviewer role would set this the same way. Never trust a client-supplied flag.
  const { data: isStaff } = await client.rpc('is_staff', { uid: actorUserId })
  const canApprove = isStaff === true

  // The unified identity (voice + visual identity + palette + reference gallery + APPROVED
  // guideline markdown) and the current structured guideline version, read in parallel.
  const [identity, currentGuidelineVersion, publisherRow] = await Promise.all([
    // ENG-316 · KTD1 — `suppressGuidelineApprovalAlert`: this is the Brand TAB. Someone looking at
    // a client's brand document is not a generation run, so a never-approved guideline must not
    // raise the "the agent is generating without it" alert from here. The banner surfaces
    // (Mission Control onboarding, the workspace view) carry that message instead.
    loadBrandIdentity(workspaceId, client, {
      withImageBranding: true,
      suppressGuidelineApprovalAlert: true,
    }),
    getCurrentGuidelineVersion(client, { workspaceId }),
    client
      .from('publishers')
      .select('name, display_name')
      .eq('id', actorUserId)
      .maybeSingle(),
  ])

  const publisher = publisherRow.data as
    | { name?: string | null; display_name?: string | null }
    | null
  const currentUserDisplayName =
    publisher?.display_name?.trim() ||
    publisher?.name?.trim() ||
    user.email ||
    'Staff'

  return NextResponse.json({
    identity: {
      name: identity.name,
      lensName: identity.lensName,
      // The Brand tab renders this to the CLIENT, so it gets the document as they authored it.
      // `identity.lensMarkdown` is the model-facing copy and carries the U6a fidelity-sample
      // wrapper plus a "STYLE DEMONSTRATION ONLY" instruction written at a writer model — neither
      // belongs in front of the person whose brand document it is.
      lensMarkdown: identity.lensMarkdownForDisplay,
      hasBrandKit: identity.hasBrandKit,
      visualIdentity: identity.visualIdentity,
      colors: identity.colors,
      guidelines: identity.guidelines,
      // The markdown the AGENT actually consumes today — null until a guideline is approved.
      editorialGuideline: identity.editorialGuideline,
      palette: identity.palette,
      paletteDirective: identity.paletteDirective,
      referenceImageUrls: identity.referenceImageUrls,
    },
    // onboarding_status so the tab can show the pre-approval "not yet feeding the agent" hint.
    // Normalised through the ONE shared predicate before it crosses the wire (U9a) — mirrors
    // `mission-control/page.tsx`: the raw column left `WorkspaceBrandGuideline` comparing a
    // literal, which fails OPEN (any unexpected value reads as not-onboarding). Exactly two values
    // ever leave this route, so the client's literal comparison is safe.
    onboardingStatus: isWorkspaceUnlocked(workspace.onboarding_status)
      ? ('onboarded' as const)
      : ('onboarding' as const),
    currentGuidelineVersion,
    canApprove,
    currentUserId: actorUserId,
    currentUserDisplayName,
  })
}
