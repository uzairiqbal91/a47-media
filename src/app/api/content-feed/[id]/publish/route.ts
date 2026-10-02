import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, requireOnboarded } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { assertPublishAllowed, publishBlockedToHttp } from '@/lib/compliance/publish-guard'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { loadBrandClaimsForOutput } from '@/lib/content/brand-claim-gate'
import { sourcesGateReason } from '@/lib/content/publish-sources'
import { recordPublishRefusal } from '@/lib/content/publish-refusals'
import { checkClaims } from '@/lib/content/claim-check'
import { claimCheckBodyHash, resolveClaimCheckOverride } from '@/lib/content/claim-check-override'
import { resolveArticleBody } from '@/lib/content/article-body'
import {
  carouselQaHasHardBlocker,
  carouselRequiresQaEvidence,
  readCarouselQaFromCarouselCopy,
} from '@/lib/content/carousel-qa-snapshot'
import { blockedByCancelledPlanItem } from '@/lib/editorial/sweep/approve-from-plan'
import { ARTICLE_PICTURES_PENDING_CODE, articlePicturesRefusal } from '@/lib/content/article-pictures-state'

// The publish-time claim check runs an LLM judge INSIDE this request. ENG-171 moved that judge to
// a reasoning model with its own 60s per-call ceiling (`CLAIM_CHECK_TIMEOUT_MS`), measured at ~11s
// median and 17.9s on the largest article. Without a declared ceiling here the route inherits the
// platform default, so the judge's own budget could outlive the function that is waiting on it —
// the block would surface as a dead request rather than as the fail-closed 422 the gate intends.
// 300s matches the WordPress publish route and the repo-wide ceiling.
export const maxDuration = 300

type RouteParams = { params: Promise<{ id: string }> }

/**
 * POST /api/content-feed/[id]/publish
 *
 * INTERNAL publish — a dry run. It marks an APPROVED piece as `published` in the Workbench so the
 * produce -> review -> publish loop can be exercised end to end, and it posts to NO real account.
 *
 * ─── Why a dry run, deliberately ───
 *
 * The real social poster lives at `/api/social/post` and is wired only into the self-serve library.
 * Pointing this client-surface button at it means connecting each client's OWN social accounts and
 * treating every click as an irreversible outward post — a decision to make consciously, per client,
 * not a default. Until that decision is made, this proves the loop without anything leaving the
 * building.
 *
 * ─── What it fixes ───
 *
 * The previous version was broken three ways, any one of which stopped a clean run:
 *   1. It authorized with a bare "does this workspace exist" check — so ANY signed-in user could
 *      publish ANY client's content by id. Now it authorizes the actor on the workspace via
 *      `resolveWorkspaceActor` (created_by = actor OR is_staff), the house predicate.
 *   2. It inserted `content_output_posts` rows with status `'pending'`/`'scheduled'`, which the
 *      CHECK constraint rejects (only `queued|uploading|completed|failed`) — so the upsert 500'd,
 *      every time. Those rows are gone; a dry run writes none.
 *   3. It skipped the compliance chokepoint entirely. Now it runs `assertPublishAllowed`: a
 *      regulated piece marked "published" without an independent human approval is a false record,
 *      dry run or not. It is a strict no-op for non-regulated content.
 */
/**
 * Workbench dry-run shared by the cookie route and Bearer `/api/v1`.
 * Marks `review_status` inside the Workbench and posts nowhere.
 * The caller has already authenticated the human `actorUserId`.
 */
export async function executeContentFeedDryRun(
  req: NextRequest,
  id: string,
  actorUserId: string,
): Promise<Response> {
  // This internal-only action requires an explicit acknowledgement. A claim-check override, when
  // present, travels in the same body and is still independently validated below.
  const overridePayload: unknown = await req.json().catch(() => null)
  if (
    !overridePayload ||
    typeof overridePayload !== 'object' ||
    (overridePayload as Record<string, unknown>).confirm_internal_only !== true
  ) {
    return NextResponse.json(
      {
        error: 'Confirm that this only changes the Workbench status and does not post anywhere.',
        code: 'confirmation_required',
      },
      { status: 400 },
    )
  }

  // Service client for the reads/writes; authorization is done explicitly below, not via RLS.
  const service = await createServiceClient()

  const { data: contentOutput } = await service
    .from('content_outputs')
    // content_class / created_at / sources / research_derived feed the Phase-2 publish gate (U5/U7): a
    // column missing from a gate-read select arrives as undefined → reads as NULL → and for created_at
    // a missing value fails CLOSED, while a missing class would grandfather the row (KTD6). Select the
    // full fixed list so the gate never fails open.
    .select('id, review_status, client_workspace_id, content_class, created_at, sources, research_derived, content, carousel_copy, hero_image')
    .eq('id', id)
    .single()

  if (!contentOutput) {
    return NextResponse.json({ error: 'Content not found or access denied' }, { status: 403 })
  }
  const co = contentOutput as {
    id: string
    review_status: string | null
    client_workspace_id: string | null
    content_class: import('@/lib/content/content-class').ContentClass | null
    created_at: string | null
    sources: unknown
    research_derived: boolean | null
    content: unknown
    carousel_copy: unknown
    hero_image: unknown
  }

  // ─── Authorize on the workspace — the real (and only) boundary ───
  // Self-serve was retired in #354, so every publishable content_output has a workspace. The old
  // `else` fallback looked up `runs.eq('id', co.id)` — a content_output id is never a run id, so it
  // resolved null → always 403 (#350). It authorized nothing; workspace-less rows (all legacy drafts,
  // none `approved`/`published` — verified in prod) were never publishable here. Reject them explicitly
  // rather than fall through unauthorized.
  if (!co.client_workspace_id) {
    return NextResponse.json({ error: 'Content not found or access denied' }, { status: 403 })
  }
  const actor = await resolveWorkspaceActor(co.client_workspace_id, actorUserId, service)
  // Collapse not-authorized and not-found to one 403 so ids stay un-enumerable.
  if (!actor.ok) {
    return NextResponse.json({ error: 'Content not found or access denied' }, { status: 403 })
  }
  // O6 hard gate: never publish for a client that is still onboarding.
  const gate = requireOnboarded(actor.workspace)
  if (gate) return gate

  // The loop is draft -> (review) approved -> (publish) published. Idempotent on an already-published
  // piece so a double-click is harmless.
  if (co.review_status !== 'approved' && co.review_status !== 'published') {
    return NextResponse.json(
      { error: 'This content must be approved before it can be published.', code: 'not_approved' },
      { status: 400 },
    )
  }

  const cancelled = await blockedByCancelledPlanItem(service, co.id)
  if (cancelled) {
    return NextResponse.json({ error: cancelled, code: 'cancelled_plan' }, { status: 400 })
  }

  // ENG-859 — an article whose pictures are still being made is not marked published until they land.
  const picturesWait = articlePicturesRefusal(co.hero_image, 'publish')
  if (picturesWait) {
    return NextResponse.json({ error: picturesWait, code: ARTICLE_PICTURES_PENDING_CODE }, { status: 409 })
  }

  // Gated on the RENDERER, not on "has slides" — see `carouselRequiresQaEvidence`. Spelling the
  // condition out at each site is what let this one and the review route diverge in the first place.
  if (carouselRequiresQaEvidence(co.carousel_copy)) {
    const qa = readCarouselQaFromCarouselCopy(co.carousel_copy)
    if (!qa || carouselQaHasHardBlocker(qa)) {
      return NextResponse.json(
        {
          error: !qa
            ? 'Render and verify every carousel slide before publishing.'
            : 'This carousel has copy or render failures that must be fixed before publishing.',
          code: !qa ? 'carousel_qa_required' : 'carousel_qa_blocked',
          reasons: qa?.reasonCodes ?? ['qa_snapshot_unavailable'],
        },
        { status: 422 },
      )
    }
  }

  // ─── The source-verification gate (U7) — a SIBLING of the compliance chokepoint (KTD9) ───
  // Even though this is a dry run that flips review_status internally, a factual_unverified piece
  // (research ran, nothing verified) or a post-migration NULL-class row (client-mintable) must NOT be
  // recorded as "published". Refuse BEFORE the review_status write. A creative or grandfathered
  // pre-migration row passes through untouched.
  const sourceGate = sourcesGateReason(co)
  if (sourceGate) {
    // ENG-298 R8 — one row per refusal, at the refusal site. Best-effort: never changes this response.
    await recordPublishRefusal(service, {
      surface: 'content_feed',
      gate: 'sources',
      reason: sourceGate,
      contentOutputId: co.id,
      workspaceId: co.client_workspace_id,
      contentClass: co.content_class,
    })
    return NextResponse.json(
      { error: `Cannot publish: ${sourceGate}.`, code: 'sources_required' },
      { status: 422 },
    )
  }

  // ─── The publish-time claim check (U8 / AE7) — a SIBLING of the source gate ───
  // This is the primary human publish surface: it flips review_status='published' on the ARTICLE BODY.
  // A factual body that over-claims or misattributes a claim to the wrong outlet must be refused here
  // too, not only in the agent's executePublishContent. Resolve the shipping body; a non-text output
  // (resolveArticleBody → null) has no claims to check, so skip. checkClaims no-ops for non-`factual`
  // classes, the kill switch, and empty verified excerpts. Uses ONLY persisted excerpts — no re-fetch.
  const resolvedBody = resolveArticleBody(co.content)
  if (resolvedBody) {
    const claim = await checkClaims({
      body: resolvedBody.body,
      sources: co.sources,
      contentClass: co.content_class,
      // Log key only (never persisted, never sent to the judge) — makes a block diagnosable.
      outputId: co.id,
      // ENG-980 — the brand's own claims, from the server-owned grounding row: masked, not judged.
      brandClaims: await loadBrandClaimsForOutput(service, co.id),
    })
    if (!claim.ok) {
      // ENG-171 U7 — a COMPLETED adverse verdict becomes an operator confirmation; a judge FAILURE
      // stays a hard stop (KTD8). The acknowledgement is re-authorized by the whole route above:
      // this is a fresh request, so `resolveWorkspaceActor` and the onboarding gate have already run
      // again. It does NOT inherit authorization from the refused request.
      //
      // `co.client_workspace_id` is guaranteed non-null here — the route 403s on a workspace-less
      // row well before this point — so the audit row always has the NOT NULL column it needs. It is
      // still passed through the fail-closed check rather than asserted, because a future change to
      // that early return would otherwise silently produce unrecorded overrides.
      const override = await resolveClaimCheckOverride({
        claim,
        payload: overridePayload,
        outputId: co.id,
        judgedBody: resolvedBody.body,
        workspaceId: co.client_workspace_id,
        actorUserId,
        client: service,
        verdict: claim.diagnostics?.verdict,
        score: claim.diagnostics?.score,
      })
      if (!override.allowed) {
        // ENG-298 R8 — the claim check is a publish gate too, and R8 covers both. Written only on
        // the arm that actually refuses: an ALLOWED override is a publish, not a refusal.
        await recordPublishRefusal(service, {
          surface: 'content_feed',
          gate: 'claim_check',
          reason: override.error ?? claim.reason ?? null,
          contentOutputId: co.id,
          workspaceId: co.client_workspace_id,
          contentClass: co.content_class,
        })
        return NextResponse.json(
          {
            error: override.error ?? claim.reason ?? 'the piece failed the publish-time claim check',
            code: 'claim_check_failed',
            // The UI needs all three to offer "publish anyway?": whether it MAY, what to say, and
            // which exact body the confirmation applies to.
            overridable: claim.overridable === true,
            ...(claim.overridable
              ? { body_hash: claimCheckBodyHash(co.id, resolvedBody.body), output_id: co.id }
              : {}),
          },
          { status: override.status ?? 422 },
        )
      }
    }
  }

  // ─── The compliance chokepoint — enforced even for a dry run ───
  try {
    await assertPublishAllowed(service, co.id, actorUserId)
  } catch (e) {
    const mapped = publishBlockedToHttp(e)
    if (mapped) return NextResponse.json(mapped.body, { status: mapped.status })
    throw e
  }

  // Mark published INTERNALLY. No `content_output_posts` rows, no external post.
  const { error: updateError } = await service
    .from('content_outputs')
    .update({ review_status: 'published' })
    .eq('id', co.id)

  if (updateError) {
    console.error('[content-feed/publish] update failed:', updateError.message)
    return NextResponse.json({ error: 'Could not mark the content published.' }, { status: 500 })
  }

  return NextResponse.json({
    success: true,
    published: 'internal',
    message:
      'Marked published in the Workbench. Nothing was posted to a live social account (dry run).',
  })
}

export async function POST(req: NextRequest, { params }: RouteParams) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  {
    const capabilityDenial = await forbidIfExternal(await createServiceClient(), user.id)
    if (capabilityDenial) return capabilityDenial
  }
  return executeContentFeedDryRun(req, id, user.id)
}

/**
 * Undo only the internal Workbench marker. External posts are deliberately untouched: the unified
 * Post for Me integration has no reliable per-post delete operation, so this endpoint must never
 * imply that a live social or WordPress post was removed.
 */
export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  {
    const capabilityDenial = await forbidIfExternal(await createServiceClient(), user.id)
    if (capabilityDenial) return capabilityDenial
  }

  const body: unknown = await req.json().catch(() => null)
  if (
    !body ||
    typeof body !== 'object' ||
    (body as Record<string, unknown>).confirm_internal_only !== true
  ) {
    return NextResponse.json(
      {
        error: 'Confirm that this only changes the Workbench status and leaves external posts live.',
        code: 'confirmation_required',
      },
      { status: 400 },
    )
  }

  const service = await createServiceClient()
  const { data: contentOutput } = await service
    .from('content_outputs')
    .select('id, review_status, client_workspace_id')
    .eq('id', id)
    .single()

  const output = contentOutput as {
    id: string
    review_status: string | null
    client_workspace_id: string | null
  } | null
  if (!output?.client_workspace_id) {
    return NextResponse.json({ error: 'Content not found or access denied' }, { status: 403 })
  }

  const actor = await resolveWorkspaceActor(output.client_workspace_id, user.id, service)
  if (!actor.ok) {
    return NextResponse.json({ error: 'Content not found or access denied' }, { status: 403 })
  }

  // A regulated piece's publish state lives in `compliance_pieces`, and un-publishing it is a
  // RETRACTION — an audited transition that also attempts the per-channel deletes. Flipping
  // `review_status` here would leave the compliance record saying `published` while the Workbench
  // says `approved`: the shadow flip the gate exists to prevent, and on the retraction side the
  // more dangerous direction, because it makes a still-live regulated post look withdrawn.
  if (await isRegulatedWorkspace(service, output.client_workspace_id)) {
    return NextResponse.json(
      {
        error:
          'This is a regulated workspace — published content must be withdrawn through the compliance gate’s retraction, which also records the audit entry and attempts to remove the live posts. This action cannot undo it.',
      },
      { status: 403 },
    )
  }

  if (output.review_status === 'approved') {
    return NextResponse.json({ success: true, reviewStatus: 'approved', changed: false })
  }
  if (output.review_status !== 'published') {
    return NextResponse.json(
      { error: 'Only content marked published can be returned to Approved.' },
      { status: 409 },
    )
  }

  const { error } = await service
    .from('content_outputs')
    .update({ review_status: 'approved' })
    .eq('id', output.id)
    .eq('review_status', 'published')
  if (error) {
    console.error('[content-feed/publish] undo internal mark failed:', error.message)
    return NextResponse.json({ error: 'Could not undo the published mark.' }, { status: 500 })
  }

  return NextResponse.json({
    success: true,
    reviewStatus: 'approved',
    changed: true,
    message: 'Returned to Approved in the Workbench. External posts were not removed.',
  })
}
