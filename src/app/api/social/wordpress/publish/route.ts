import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { getWordPressCredentials } from '@/lib/social/wordpress/wordpress-connection-store'
import { articlePictureUrls, publishToWordPress } from '@/lib/social/wordpress/wordpress-client'
import { fetchFeaturedImage } from '@/lib/social/wordpress/featured-image'
import { extractWordPressContent, extractWordPressImageUrl } from '@/lib/social/wordpress/wordpress-content'
import { piecePictureDenial } from '@/lib/social/piece-picture-denial'
import { sourcesGateReason } from '@/lib/content/publish-sources'
import { recordPublishRefusal } from '@/lib/content/publish-refusals'
import { APPROVAL_REQUIRED_MESSAGE } from '@/lib/social/verify-ownership'
import { checkContentGates } from '@/lib/social/publish-headless'
import { assertPublishAllowed, publishBlockedToHttp } from '@/lib/compliance/publish-guard'
import { beginPublishing } from '@/lib/compliance/publish-state'
import { loadBrandClaimsForOutput } from '@/lib/content/brand-claim-gate'
import { checkClaims } from '@/lib/content/claim-check'
import { claimCheckBodyHash, resolveClaimCheckOverride } from '@/lib/content/claim-check-override'
import { formatSourceFootnote, normalizeSources } from '@/lib/content/sources'
import type { ContentOutputDetails } from '@/types/content-output'
import { isInstagramOnlyVideoContent } from '@/lib/content/agent-media-kinds'

// Headroom over the client's internal timeouts (image 30s + media 120s + post 60s +
// term lookups) so a slow WordPress host can't get the function killed mid-publish
// (which would strand an 'uploading' row). 300s is the repo-wide ceiling.
export const maxDuration = 300

/**
 * POST /api/social/wordpress/publish
 *
 * Publish a content_output to the workspace's connected WordPress site.
 * WordPress is neither OAuth nor Post-for-Me, so it has its own route (not
 * /api/social/post). The workspace is resolved server-side from the content
 * output's `client_workspace_id`, then authorized via resolveWorkspaceActor.
 */
/**
 * WordPress publish shared by the cookie route and Bearer `/api/v1`.
 * Same gates as the UI. The caller has already authenticated the human `actorUserId`.
 */
export async function executeWordPressPublish(
  req: NextRequest,
  actorUserId: string,
  /** `machineActor`: an API key, whose own approval proves no person looked (ENG-2231). */
  options: { machineActor?: boolean } = {},
): Promise<Response> {
  try {
    // rpc-trycatch-ok: this route-level catch covers JSON, storage, image, and WordPress failures;
    // the try_claim_post_upload RPC still checks its returned `error` explicitly below.
    const body = await req.json().catch(() => ({}))
    const contentOutputId = String(body.contentOutputId ?? '').trim()
    const postStatusOverride = body.postStatus === 'publish' || body.postStatus === 'draft' ? body.postStatus : undefined
    const categoryOverride = typeof body.category === 'string' && body.category.trim() ? body.category.trim() : undefined
    const titleOverride = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : undefined

    if (!contentOutputId) {
      return NextResponse.json({ error: 'contentOutputId is required' }, { status: 400 })
    }

    const service = await createServiceClient()

    // Resolve the content output and its owning workspace.
    const { data: output, error: outputError } = await service
      .from('content_outputs')
      .select('*')
      .eq('id', contentOutputId)
      .single()

    if (outputError || !output) {
      return NextResponse.json({ error: 'Content output not found' }, { status: 404 })
    }

    const workspaceId: string | null = (output as { client_workspace_id?: string | null }).client_workspace_id ?? null
    if (!workspaceId) {
      return NextResponse.json(
        { error: 'This content is not linked to a workspace, so it cannot be published to WordPress.' },
        { status: 400 },
      )
    }

    // Authorize the actor against the workspace and enforce the onboarding gate.
    const actor = await resolveWorkspaceActor(workspaceId, actorUserId, service, { requireOnboarded: true })
    if (!actor.ok) return workspaceActorErrorResponse(actor)

    // ENG-925 — refuse an external (review-only) user, or anyone whose access cannot be checked (503),
    // BEFORE anything below: the claim check is a paid model call, and beginPublishing and the
    // try_claim_post_upload row are writes. Nothing may be claimed for a caller who is then refused.
    const capabilityDenial = await forbidIfExternal(service, actorUserId)
    if (capabilityDenial) return capabilityDenial

    // ENG-1268 — a video carousel or style-matched video would post here without its videos or pages.
    if (isInstagramOnlyVideoContent((output as { content?: unknown }).content)) {
      return NextResponse.json({ error: 'This video posts to Instagram only.' }, { status: 422 })
    }

    // Load the workspace's WordPress connection (decrypted, server-only).
    const creds = await getWordPressCredentials(workspaceId)
    if (!creds) {
      return NextResponse.json(
        { error: 'No WordPress site is connected for this client. Add one under Connectors first.' },
        { status: 400 },
      )
    }

    // Build the post from the content output.
    const details = output as unknown as ContentOutputDetails
    const wpContent = extractWordPressContent(details, titleOverride ?? (body.articleTitle as string | undefined) ?? null)
    if (!wpContent || !wpContent.markdown.trim()) {
      return NextResponse.json({ error: 'This output has no text content to publish.' }, { status: 400 })
    }

    // Editorial approval gate. This route is workspace-EXCLUSIVE (it refuses NULL
    // client_workspace_id above) and publishes the article body to the CLIENT's own
    // live site, from the same PublishDialog that offers the social buttons — so of
    // all the publishing surfaces it is the one that most needs the check.
    //
    // ENG-172: the regulated exemption is now a REAL lookup, restored together with the compliance
    // chokepoint below. Until that landed this passed `async () => false`, which was described in
    // this comment as refusing regulated clients — it does not. `blockedByApprovalGate` checks
    // `review_status` FIRST and unconditionally, so an editorially-approved regulated piece passed
    // straight through and shipped the full body to the client's live site with no compliance
    // governance at all: no compliance approval, no separation of duties, no artifact-hash binding,
    // no disclaimer scan. Editorial approval and compliance approval are different records, and
    // clearing the first says nothing about the second.
    //
    // ENG-2486 — the same free content checks every social publisher runs: approval, a cancelled
    // plan item, an article's pictures still being made, and the carousel QA gate. This route used
    // to run only the first two, so an article could reach the client's site before its pictures.
    const gates = await checkContentGates(service, details, {
      machineActor: options.machineActor === true,
      routine: null,
    })
    if (!gates.ok) {
      return NextResponse.json(gates.http?.body ?? { error: gates.refusal.reason }, { status: gates.http?.status ?? 400 })
    }

    // ENG-2486 — AFTER the free content checks, as in `preparePublish` (ENG-536): a draft is told to
    // get approved, not to regenerate, and writes no `publish_refusals` row for a gate it never reached.
    // Source-verification gate (U7 / #provenance / AE9): keyed off the server-managed `content_class`
    // (with the NULL grandfather), NOT research_derived + source-array length. A `factual` piece must
    // carry attachable sources or it is refused BEFORE the claim check / any WordPress call;
    // `factual_unverified` and a post-migration NULL are blocked outright. A fabricated "Sources:" line
    // in the body cannot satisfy the gate — the check is on the class + persisted sources, not text.
    const gateReason = sourcesGateReason(details)
    if (gateReason) {
      // ENG-298 R8 — one row per refusal, at the refusal site. Best-effort: never changes this response.
      await recordPublishRefusal(service, {
        surface: 'wordpress',
        gate: 'sources',
        reason: gateReason,
        contentOutputId: details.id,
        workspaceId,
        contentClass: details.content_class,
      })
      return NextResponse.json(
        { error: `Cannot publish: ${gateReason}.`, code: 'sources_required' },
        { status: 422 },
      )
    }

    // Publish-time claim check (U8 / AE7): this route ships the FULL article body to a live blog, so
    // the same wrong-outlet / over-claim guard the agent's executePublishContent runs must gate it
    // here too — not only the source-existence check above. CHECK THE EXACT TEXT THAT SHIPS:
    // `wpContent.markdown` is the fully reconstructed body (blog: introduction + every section +
    // conclusion; newsletter: greeting + introduction + sections + sign_off; LinkedIn: full_text).
    // We deliberately do NOT feed `resolveArticleBody(details.content)` here — for structured
    // long-form it returns only a FRAGMENT (a blog's conclusion) or NULL (a newsletter has no
    // body/full_text/conclusion key), so it would judge a much smaller body than ships and let an
    // intro/section misattribution (the CBS/NY-Post AE7 bug) past the check. `wpContent.markdown` is
    // guaranteed non-empty (checked above). checkClaims itself no-ops for non-`factual` classes, the
    // kill switch, and empty verified excerpts. Uses ONLY persisted excerpts — no re-fetch (KTD15).
    const claim = await checkClaims({
      body: wpContent.markdown,
      sources: details.sources,
      contentClass: details.content_class,
      // Log key only (never persisted, never sent to the judge) — makes a block diagnosable.
      outputId: contentOutputId,
      // ENG-980 — the brand's own claims, from the server-owned grounding row: masked, not judged.
      brandClaims: await loadBrandClaimsForOutput(service, contentOutputId),
    })
    if (!claim.ok) {
      // ENG-171 U7 — the operator override. This is the surface that matters: the other two are an
      // internal dry run and a tool that is off by default, so excluding the client's live site
      // (the original scoping) would have bought no throughput at all (KTD3).
      //
      // The body hashed is `wpContent.markdown` — the exact string just judged, NOT the
      // `contentMarkdown` below that appends the source footnote. What the operator acknowledges is
      // a verdict on the judged text; the footnote is our own verified-citations block, added after
      // and never part of what was refused.
      //
      // Authorization is NOT inherited: the acknowledgement arrives as a fresh request that has
      // already re-run `resolveWorkspaceActor` and the approval gate above.
      const override = await resolveClaimCheckOverride({
        claim,
        payload: body,
        outputId: contentOutputId,
        judgedBody: wpContent.markdown,
        // Workspace-EXCLUSIVE route — it refuses a NULL client_workspace_id far above, so the
        // NOT NULL audit column always has a value here.
        workspaceId: details.client_workspace_id,
        actorUserId,
        client: service,
        verdict: claim.diagnostics?.verdict,
        score: claim.diagnostics?.score,
      })
      if (!override.allowed) {
        // ENG-298 R8 — one row per refusal, as the social publishers record theirs. Best-effort.
        await recordPublishRefusal(service, {
          surface: 'wordpress',
          gate: 'claim_check',
          reason: claim.reason ?? 'the piece failed the publish-time claim check',
          contentOutputId: details.id,
          workspaceId,
          contentClass: details.content_class,
        })
        return NextResponse.json(
          {
            error: override.error ?? claim.reason ?? 'the piece failed the publish-time claim check',
            code: 'claim_check_failed',
            overridable: claim.overridable === true,
            ...(claim.overridable
              ? {
                  body_hash: claimCheckBodyHash(contentOutputId, wpContent.markdown),
                  output_id: contentOutputId,
                }
              : {}),
          },
          { status: override.status ?? 422 },
        )
      }
    }
    // A research_derived body ALWAYS gets the verified footnote — the gate above already guaranteed
    // real sources exist (empty → 422). Dedupe only the exact canonical block derived from the
    // persisted verified set. A generated body can spoof both `Sources:` and the `---\nSources:`
    // structural marker, but it cannot make either stand in for the canonical URLs.
    const verifiedFootnote = formatSourceFootnote(normalizeSources(details.sources))
    const contentMarkdown =
      details.research_derived && verifiedFootnote && !wpContent.markdown.includes(verifiedFootnote)
        ? wpContent.markdown + verifiedFootnote
        : wpContent.markdown

    // ENG-2375: the article's pictures and the featured one are read with the service key, and the text that
    // names them can be edited. Each must be the piece's own. Above the chokepoint, like every refusal here.
    const imageUrl = extractWordPressImageUrl(details)
    const { data: run, error: runError } = await service
      .from('runs')
      .select('publisher_id')
      .eq('id', details.run_id)
      .maybeSingle()
    if (runError) {
      return NextResponse.json(
        { error: 'We could not check these pictures just now. Please try again in a moment.' },
        { status: 503, headers: { 'Retry-After': '5' } },
      )
    }
    const pictureDenial = await piecePictureDenial(
      service,
      { id: details.id, run_id: details.run_id, client_workspace_id: workspaceId },
      (run as { publisher_id?: string | null } | null)?.publisher_id ?? '',
      [...articlePictureUrls(contentMarkdown), ...(imageUrl ? [imageUrl] : [])],
    )
    if (pictureDenial) return pictureDenial

    // ─── The compliance chokepoint (ENG-172) ───
    //
    // The sixth publish surface finally calls it. Until this landed, a regulated piece could reach a
    // CMA-supervised client's live site governed only by the editorial approval gate.
    //
    // ORDER — BELOW the claim check, deliberately, and NOT where ENG-172's own scope said to put it.
    // `beginPublishing` moves the piece into the `publishing` state, and the social routes document
    // the invariant: "a refusal after `beginPublishing` strands a regulated piece in the `publishing`
    // state with no automatic exit". The claim check REFUSES — it is the reason 46% of live articles
    // are blocked — so putting the chokepoint above it would strand a regulated piece on every
    // claim-check block. `content-feed/[id]/publish`, the only other surface carrying both gates, has
    // the same order (source gate → claim check → assertPublishAllowed). Every refusal sits above
    // `beginPublishing`; nothing below it can say no.
    //
    // THE TEXT SCREENED IS `contentMarkdown`, the exact string that ships, footnote included — not
    // `wpContent.markdown`, which is what the claim check judges. The two differ by the appended
    // source list, and they differ for a reason: the claim check must not judge a citation block
    // derived from the sources it is judging against, while a disclaimer or prohibited-phrase screen
    // must see everything the reader will see.
    let clearance
    try {
      clearance = await assertPublishAllowed(service, contentOutputId, actorUserId, contentMarkdown)
      if (clearance.regulated) await beginPublishing(service, contentOutputId, actorUserId, clearance.piece)
    } catch (e) {
      const mapped = publishBlockedToHttp(e)
      if (mapped) return NextResponse.json(mapped.body, { status: mapped.status })
      throw e
    }

    // Fail closed on divergence: the approval gate resolved "regulated" from the workspace while the
    // compliance guard resolves it from the piece (and keeps enforcing once a piece exists even if the
    // workspace's jurisdiction is later cleared). If the first exempted this piece and the second does
    // not treat it as regulated, NEITHER gate approved it — publishing then would be the fail-open
    // this whole route was one connector away from.
    if (gates.exemptedAsRegulated && !clearance.regulated) {
      console.error('[wordpress-publish] approval gate exempted a piece the compliance guard does not treat as regulated', {
        contentOutputId,
        workspaceId,
      })
      return NextResponse.json({ error: APPROVAL_REQUIRED_MESSAGE }, { status: 400 })
    }

    const postStatus = postStatusOverride ?? creds.config.postStatus ?? 'draft'
    const category = categoryOverride ?? creds.config.category
    // content_outputs has no publisher_id (ownership is via runs.publisher_id);
    // the social posting flow records the acting user, so match that here.
    const publisherId = actorUserId

    // Atomically CLAIM the upload slot BEFORE doing any work — race-safe via the
    // try_claim_post_upload CAS (INSERT ... ON CONFLICT DO UPDATE ... WHERE status NOT
    // IN ('uploading','completed')), the same guard the other social routes use. Two
    // concurrent publishes for the same output cannot both proceed: the loser gets a
    // 409 instead of creating a duplicate post on the client's live site. A plain
    // upsert here (the old code) re-introduced the exact race migration 20260417 killed.
    const { data: claimed, error: claimError } = await service.rpc('try_claim_post_upload', {
      p_publisher_id: publisherId,
      p_content_output_id: contentOutputId,
      p_platform: 'wordpress',
      p_post_type: 'blog_post',
      p_payload: null,
    })
    if (claimError) {
      console.error('[wordpress publish] claim failed:', claimError)
      return NextResponse.json({ error: 'Could not start WordPress publish. Please try again.' }, { status: 500 })
    }
    if (claimed !== true) {
      // The slot is already owned. WordPress publishing is idempotent (unlike fire-once
      // social posts), so if a prior publish COMPLETED, return it as success — a
      // double-click or a lost HTTP response shouldn't surface an error. Only an
      // in-flight ('uploading') publish is a real conflict → 409.
      const { data: existingPost } = await service
        .from('content_output_posts')
        .select('status, external_id, url, payload')
        .eq('content_output_id', contentOutputId)
        .eq('platform', 'wordpress')
        .maybeSingle()
      if (existingPost?.status === 'completed') {
        const payload = (existingPost.payload ?? {}) as { postStatus?: string }
        return NextResponse.json({
          success: true,
          alreadyPublished: true,
          postId: existingPost.external_id,
          url: existingPost.url,
          status: payload.postStatus ?? 'publish',
        })
      }
      return NextResponse.json(
        { error: 'A WordPress publish for this content is already in progress.' },
        { status: 409 },
      )
    }

    // Fetch the hero/featured image so it can be uploaded and set as the post
    // thumbnail. Non-fatal — a missing or failed image still publishes the text, and the operator
    // is told (`warning` in the response, `featuredImageError` on the post row).
    const featured = imageUrl ? await fetchFeaturedImage(imageUrl, wpContent.title) : null
    const featuredImage = featured?.image ?? null
    if (featured?.error) {
      console.warn('[wordpress publish] featured image unavailable; publishing without it.', { contentOutputId, error: featured.error })
    }

    try {
      const result = await publishToWordPress({
        siteId: creds.siteId,
        username: creds.username,
        appPassword: creds.appPassword,
        title: titleOverride ?? wpContent.title,
        contentMarkdown,
        postStatus,
        excerpt: wpContent.excerpt,
        category,
        tags: wpContent.tags,
        postType: creds.config.postType,
        authorId: creds.config.authorId ?? null,
        featuredImage,
        inlineFeaturedImage: creds.config.inlineFeaturedImage ?? false,
        // Idempotency key → a per-output-unique slug, so a retry recovers THIS output's
        // post and never collides with a different story that slugifies the same (every
        // non-Latin title collapses to "post" under buildSeoSlug — a real client case).
        idempotencyKey: contentOutputId,
      })

      await service
        .from('content_output_posts')
        .update({
          status: 'completed',
          external_id: result.wordpressPostId ? String(result.wordpressPostId) : null,
          url: result.wordpressLink,
          error_message: null,
          payload: {
            mode: result.mode,
            postStatus: result.status,
            featuredMediaId: result.featuredMediaId ?? null,
            ...(result.mediaUploadError ? { mediaUploadError: result.mediaUploadError } : {}),
            ...(featured?.error ? { featuredImageError: featured.error } : {}),
          },
        })
        .eq('content_output_id', contentOutputId)
        .eq('platform', 'wordpress')

      const featuredProblem = featured?.error ?? (result.mediaUploadError ? 'the upload to WordPress failed' : null)
      return NextResponse.json({
        success: true,
        postId: result.wordpressPostId,
        url: result.wordpressLink,
        status: result.status,
        mode: result.mode,
        ...(featuredProblem ? { warning: `Posted without its featured picture: ${featuredProblem}.` } : {}),
      })
    } catch (publishError) {
      const message = publishError instanceof Error ? publishError.message : 'WordPress publish failed'
      console.error('[wordpress publish] failed:', message)
      await service
        .from('content_output_posts')
        .update({ status: 'failed', error_message: message.slice(0, 500) })
        .eq('content_output_id', contentOutputId)
        .eq('platform', 'wordpress')
      return NextResponse.json({ error: message }, { status: 502 })
    }
  } catch (error) {
    console.error('[wordpress publish route]', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return executeWordPressPublish(req, user.id)
}
