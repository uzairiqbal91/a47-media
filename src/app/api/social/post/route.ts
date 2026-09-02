import { NextRequest, NextResponse } from 'next/server'
import { after } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  APPROVAL_REQUIRED_MESSAGE,
  blockedByApprovalGate,
  verifyContentOutputOwnership,
  verifyContentOutputWorkspace,
} from '@/lib/social/verify-ownership'
import type { ContentOutputDetails } from '@/types/content-output'
import {
  tryClaimPostUpload,
  handlePostFailure,
  matchesAuthPattern,
  getErrorMessage,
  type SocialPlatform,
} from '@/lib/social/post-helpers'
import { createPost, isTokenExpiredError, extractPfmError, type PlatformConfigurations } from '@/lib/social/postforme-client'
import { prepareMediaForPostForMe } from '@/lib/social/prepare-media'
import { assertPublishAllowed, publishBlockedToHttp } from '@/lib/compliance/publish-guard'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { applyCaptionSources } from '@/lib/content/publish-sources'
import { captionLength, platformCaptionLimit } from '@/lib/social/fit-caption'
import { recordPublishRefusal } from '@/lib/content/publish-refusals'
import { beginPublishing } from '@/lib/compliance/publish-state'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { getPostablePlatforms, type PostType } from '@/lib/social/posting-registry'

export const maxDuration = 120

// Typed twin of VALID_SOCIAL_PLATFORMS (src/lib/social/posting-registry.ts).
// Kept local because this route needs the Set to narrow `platform` to
// SocialPlatform; the shared constant is a ReadonlySet<string> and cannot.
// Same six members — update both together.
const VALID_PLATFORMS = new Set<SocialPlatform>(['youtube', 'tiktok', 'facebook', 'instagram', 'linkedin', 'x'])

const PLATFORM_NAMES: Record<string, string> = {
  youtube: 'YouTube',
  tiktok: 'TikTok',
  facebook: 'Facebook',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  x: 'X',
}

/**
 * POST /api/social/post
 *
 * Unified social posting route. Delegates to Post for Me's API.
 * Uses fire-and-forget pattern: returns 200 immediately, posts in background via after().
 * Status updates come via webhook (Unit 4) or cleanupStalePosts as safety net.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json()
    const { contentOutputId, platform, postType, payload, workspaceId, includeSources } = body as {
      contentOutputId: string
      platform: SocialPlatform
      postType?: string
      payload?: Record<string, unknown>
      workspaceId?: string
      includeSources?: boolean
    }

    if (!contentOutputId || !platform || !VALID_PLATFORMS.has(platform)) {
      return NextResponse.json({ error: 'contentOutputId and valid platform are required' }, { status: 400 })
    }

    const serviceClient = await createServiceClient()

    // IDOR protection: a supplied `workspaceId` binds the output to that exact
    // client — it can only NARROW the lookup, never widen it; legacy/self-serve
    // publishes retain their run-owner check.
    const output = workspaceId
      ? await verifyContentOutputWorkspace(serviceClient, contentOutputId, workspaceId)
      : await verifyContentOutputOwnership(serviceClient, contentOutputId, user.id)
    if (!output) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    // Workspace authorization (`created_by = actor OR is_staff(actor)`) + the O6
    // onboarding lock — keyed on the SERVER-owned `output.client_workspace_id`,
    // never on the request's `workspaceId`.
    //
    // ENG-244. Keyed on the request field, this gate was optional: omitting one
    // key sent the request down `verifyContentOutputOwnership`, whose only test
    // is `runs.publisher_id = user.id` — a historical fact about who once ran
    // the pipeline, not a live statement about who may act on this client now.
    // Two things followed. (1) Revocation stopped working: a staff operator
    // whose `is_staff` was cleared kept publishing every workspace output whose
    // run they had published — 78 such outputs across 8 publishers, on
    // workspaces they did not create, measured on prod. `resolveWorkspaceActor`
    // exists precisely so that flag is re-read on every side-effecting call.
    // (2) The onboarding lock on a client that has not gone live was skipped.
    // And this is not only a crafted request: `/dashboard/history/[id]` loads a
    // run by `publisher_id` with no workspace exclusion, and the `PublishModal`
    // it renders posts here WITHOUT `workspaceId`.
    //
    // Same shape and order as the WordPress surface, the reference
    // implementation: load the output, derive its workspace, then authorize.
    // When `workspaceId` IS supplied the two ids are necessarily equal —
    // `verifyContentOutputWorkspace` already required the match — so this
    // strictly widens WHEN the gate runs and never narrows it.
    // Self-serve content (NULL workspace) has no workspace to authorize against.
    const gatedWorkspaceId = output.client_workspace_id
    if (gatedWorkspaceId) {
      const actor = await resolveWorkspaceActor(
        gatedWorkspaceId,
        user.id,
        serviceClient,
        { requireOnboarded: true },
      )
      if (!actor.ok) return workspaceActorErrorResponse(actor)
    }

    // Enforce the same format-aware matrix server-side. Hiding a button in the
    // UI is not an authorization/content-validity boundary; a crafted request
    // must not send a text-only output to YouTube or Instagram.
    const { data: runFormat } = await serviceClient
      .from('runs')
      .select('format_specs!runs_format_spec_id_fkey(spec_name, format)')
      .eq('id', output.run_id)
      .single()
    const rawFormatSpec = runFormat?.format_specs
    const formatSpec = (Array.isArray(rawFormatSpec) ? rawFormatSpec[0] : rawFormatSpec) as
      | { spec_name?: string; format?: string }
      | null
      | undefined
    const eligible = getPostablePlatforms(
      formatSpec?.format ?? '',
      formatSpec?.spec_name ?? '',
      output,
    ).find((entry) => entry.platform === platform)
    if (!eligible || (postType && postType !== eligible.postType)) {
      return NextResponse.json(
        { error: `${PLATFORM_NAMES[platform]} is not available for this output format.` },
        { status: 422 },
      )
    }

    // Compliance chokepoint (U6/KTD7): a regulated piece cannot publish without a valid
    // independent approval, an unchanged artifact, and a fresh ruleset. The caption that will
    // actually ship is pre-screened for prohibited phrases here (it is NOT covered by the approved
    // artifact hash). No-op for non-regulated.
    // Research-source provenance gate (#provenance): a research-derived piece must ship its sources
    // with it — a full `Sources` footnote for text, a compact `Sources:` caption block (sized to the
    // platform limit) for video/graphic/audio. Refuse the publish if a derived piece has no
    // attachable sources. Source-less creative content is untouched. Runs BEFORE the compliance
    // chokepoint so the pre-screen sees the exact caption that will ship.
    const baseCaption = extractCaption(output, payload)
    if (eligible.postType === 'text' && !baseCaption.trim()) {
      return NextResponse.json(
        { error: `${PLATFORM_NAMES[platform]} requires text for this post.`, code: 'caption_required' },
        { status: 422 },
      )
    }
    // The composer's "Include sources" box, which ships unchecked. Read as an EXPLICIT opt-out:
    // only a literal `false` omits the block, so an API caller that never mentions sources keeps
    // the historical behavior instead of silently losing citations.
    //
    // Regulated clients are carved out server-side. Their publishes answer to a jurisdiction that
    // A47 does not get to waive from a compose box, and the operator ticking a checkbox is not the
    // independent approval that authorized the piece — so the flag is ignored and the sources ship.
    // Done here rather than in `applyCaptionSources` because only the route has a database client.
    const regulatedClient = output.client_workspace_id
      ? await isRegulatedWorkspace(serviceClient, output.client_workspace_id)
      : false
    const sourcesOptedOut = includeSources === false && !regulatedClient
    const sourced = applyCaptionSources(output, baseCaption, platform, {
      includeSources: !sourcesOptedOut,
    })
    if (sourced.omittedSources) {
      // An uncited research post is a decision worth being able to find later. The
      // `content_output_posts.payload` written a few lines down is overwritten with the provider's
      // post id once submission succeeds, so it is not a place this survives — the log is.
      console.warn('[social-post] publishing research-derived content WITHOUT its sources, at operator request', {
        contentOutputId,
        platform,
        workspaceId: output.client_workspace_id,
        actorId: user.id,
        contentClass: output.content_class,
      })
    }
    if (sourced.blocked) {
      // ENG-298 R8 — one row per refusal, at the refusal site. Best-effort: never changes this response.
      await recordPublishRefusal(serviceClient, {
        surface: 'social_post',
        gate: 'sources',
        reason: sourced.reason,
        contentOutputId: output.id,
        workspaceId: output.client_workspace_id,
        contentClass: output.content_class,
      })
      return NextResponse.json(
        { error: `Cannot publish: ${sourced.reason}.`, code: 'sources_required' },
        { status: 422 }
      )
    }
    const captionToPublish = sourced.caption

    // Refuse synchronously rather than letting an asynchronous provider rejection look successful.
    // Never truncate here: the compliance gate below must inspect the exact caption that ships.
    const captionCap = platformCaptionLimit(platform)
    const captionUsed = captionLength(captionToPublish, platform)
    if (captionUsed > captionCap) {
      return NextResponse.json(
        {
          error: `This caption is ${captionUsed - captionCap} characters over ${PLATFORM_NAMES[platform] || platform}'s ${captionCap}-character limit. Shorten it before posting.`,
          code: 'caption_too_long',
          limit: captionCap,
          length: captionUsed,
        },
        { status: 422 },
      )
    }
    const youtubeTitle = platform === 'youtube' && typeof payload?.title === 'string'
      ? payload.title
      : null
    if (youtubeTitle && Array.from(youtubeTitle).length > 100) {
      return NextResponse.json(
        { error: 'The YouTube title is over the 100-character limit.', code: 'title_too_long' },
        { status: 422 },
      )
    }

    // Editorial approval gate — client-workspace content ONLY.
    // `/api/content-feed/[id]/publish` already refuses anything not 'approved'
    // or 'published', and this route is now a live posting surface for the very
    // same client content (the workspace PublishDialog calls it), so without
    // this a staff operator could post a client's draft or an explicitly
    // REJECTED piece to their real social accounts.
    //
    // Keys on `output.client_workspace_id` — SERVER state — not the request's
    // `workspaceId`. Gating on the request field would let a caller skip the
    // check by omitting it: the request then falls to
    // verifyContentOutputOwnership, which succeeds for the run's publisher, and
    // a workspace owner is normally exactly that publisher.
    //
    // Placed AFTER the source-provenance 422 (never shadows it) but BEFORE the
    // compliance chokepoint, whose beginPublishing would otherwise strand a
    // refused regulated piece in the 'publishing' state.
    // Self-serve content (NULL workspace) has no review workflow and is exempt.
    const approval = await blockedByApprovalGate(output, (wsId) =>
      isRegulatedWorkspace(serviceClient, wsId),
    )
    if (approval.blocked) {
      return NextResponse.json({ error: approval.blocked }, { status: 400 })
    }

    // Look up the Post for Me account for this platform — BEFORE the compliance chokepoint.
    //
    // Keyed on `gatedWorkspaceId`, the SAME server-derived value the authorization gate above used,
    // never the request's `workspaceId`. Deriving the two from different sources is how they
    // diverge: with the request field, a workspace-bound output published WITHOUT `workspaceId`
    // (exactly what the history page's PublishModal does) authorized against the CLIENT's workspace
    // and then posted through the OPERATOR'S PERSONAL connection. The piece ships to the wrong
    // channel and `rollupFromPosts` records it as the client output's published state. Fixing only
    // the gate leaves that intact: the gate decides WHETHER we may publish, this decides WHERE it
    // lands, and a check that authorizes one workspace while acting on another is not a boundary.
    // When the request DOES supply `workspaceId`, `verifyContentOutputWorkspace` already required
    // it to equal this value, so that path is byte-identical to before.
    //
    // ORDER: this sits above `assertPublishAllowed`/`beginPublishing` for the same reason the
    // approval gate does, stated at that gate's own comment — a refusal after `beginPublishing`
    // strands a regulated piece in the `publishing` state with no automatic exit (`rollupFromPosts`
    // needs a claimed `content_output_posts` row, and none exists this early; `retractPiece` throws
    // for anything not already published). Keying the lookup on the server workspace made this 400
    // reachable for a whole new population — every workspace-bound output whose client has no
    // connector — so the refusal had to move above the chokepoint with it. It needs nothing the
    // chokepoint provides.
    let connectionQuery = serviceClient
      .from('social_connections')
      .select('postforme_account_id')
      .eq('platform', platform)
      .eq('connected', true)
    connectionQuery = gatedWorkspaceId
      ? connectionQuery.eq('client_workspace_id', gatedWorkspaceId)
      : connectionQuery.eq('publisher_id', user.id).is('client_workspace_id', null)
    const { data: connection, error: connectionError } = await connectionQuery.maybeSingle()

    if (connectionError) {
      // Do not fold a lookup failure into "not connected" — they are different facts and the
      // operator's next action differs. `maybeSingle` also errors when the filter matches MORE than
      // one row, which the unique constraint permits across publishers on the same workspace.
      console.error('[social-post] social_connections lookup failed', {
        contentOutputId,
        platform,
        workspaceId: gatedWorkspaceId,
        error: connectionError.message,
      })
      return NextResponse.json({ error: 'Could not resolve the connected account.' }, { status: 500 })
    }

    if (!connection?.postforme_account_id) {
      // The message follows the SCOPE we actually looked in. Telling a self-serve user to visit
      // "the client's Connectors tab" names a surface they have no client for.
      return NextResponse.json(
        {
          error: gatedWorkspaceId
            ? `${PLATFORM_NAMES[platform] || platform} is not connected for this client. Connect it in the client's Connectors tab.`
            : `${PLATFORM_NAMES[platform] || platform} is not connected. Connect it in Settings → Integrations.`,
          code: 'not_connected',
          workspaceId: gatedWorkspaceId ?? null,
        },
        { status: 400 }
      )
    }

    let clearance
    try {
      clearance = await assertPublishAllowed(serviceClient, contentOutputId, user.id, captionToPublish)
      if (clearance.regulated) await beginPublishing(serviceClient, contentOutputId, user.id)
    } catch (e) {
      const mapped = publishBlockedToHttp(e)
      if (mapped) return NextResponse.json(mapped.body, { status: mapped.status })
      throw e
    }

    // Fail closed when the approval gate exempted this piece as regulated but the
    // compliance guard does not treat it as regulated -- the two resolve the
    // workspace from different columns, so a divergence would pass a piece that
    // neither gate approved.
    if (approval.exemptedAsRegulated && !clearance.regulated) {
      console.error('[social-post] Approval gate exempted a piece the compliance guard does not treat as regulated', {
        contentOutputId,
        workspaceId: output.client_workspace_id,
      })
      return NextResponse.json({ error: APPROVAL_REQUIRED_MESSAGE }, { status: 400 })
    }


    // Atomically claim the "uploading" slot. Returns false if another
    // concurrent request is already in flight for this (output, platform).
    const claimed = await tryClaimPostUpload(serviceClient, {
      publisherId: user.id,
      contentOutputId,
      platform,
      postType: eligible.postType,
      payload: payload ?? undefined,
    })
    if (!claimed) {
      return NextResponse.json(
        { error: 'A post is already in progress for this platform' },
        { status: 409 }
      )
    }

    // Invalidate the PREVIOUS attempt's identifiers. `try_claim_post_upload`
    // re-claims the existing (content_output_id, platform) row on retry and does
    // not clear these, so without this the reconciliation cron would poll the
    // prior attempt's Post for Me id and settle this row from the wrong
    // submission — and the webhook's completed-guard would then swallow the
    // correct result. A stale `url` would likewise outlive a failed re-post.
    // `.eq('status','uploading')` scopes this to the row THIS request just
    // claimed. Without it, a webhook redelivery that settles the row to
    // 'completed' in the window between the claim and this write would have its
    // permalink nulled out.
    const { error: clearError } = await serviceClient
      .from('content_output_posts')
      .update({ external_id: null, url: null })
      .eq('content_output_id', contentOutputId)
      .eq('platform', platform)
      .eq('status', 'uploading')
    if (clearError) {
      // Not fatal, but the reconciler could now settle this row from the prior
      // attempt's post id, so make it visible rather than silently degrading.
      console.error('[social-post] Failed to clear prior attempt identifiers:', clearError)
    }

    // Fire-and-forget: submit to Post for Me in background
    const userId = user.id
    const pfmAccountId = connection.postforme_account_id

    after(async () => {
      try {
        // Prepare media URLs (generate signed URLs for private content)
        const mediaItems = await resolveMedia(output, eligible.postType)

        // Text/caption with research sources already appended + gated above (#provenance).
        const caption = captionToPublish

        // Build platform-specific configurations
        const platformConfigs = buildPlatformConfigs(platform, eligible.postType, payload)

        // Submit to Post for Me
        const post = await createPost({
          caption,
          social_accounts: [pfmAccountId],
          media: mediaItems.length > 0 ? mediaItems : null,
          platform_configurations: platformConfigs,
          external_id: contentOutputId,
        })

        // Store Post for Me post ID for webhook correlation.
        // From here on, status resolution is driven by /api/social/webhook
        // (Post for Me webhook) — no server-side polling. The stale-post
        // cleanup cron serves as the safety net for missed webhooks.
        await serviceClient
          .from('content_output_posts')
          .update({
            external_id: post.id,
            payload: { postforme_post_id: post.id },
          })
          .eq('content_output_id', contentOutputId)
          .eq('platform', platform)
      } catch (error) {
        // Auth errors → auto-disconnect, on the server-derived scope.
        //
        // TWO predicates, because they OVERLAP rather than nest. `isTokenExpiredError` needs a
        // provider error that is HTTP 401/403 or whose message contains the CONTIGUOUS string
        // "token expired" / "token revoked" / "reconnect". `matchesAuthPattern` carries each
        // platform's own wording — and almost none of it satisfies the strict test: "token has
        // expired" does not contain "token expired", nor do "oauthexception", "invalid_grant",
        // "session has expired" or "token has been revoked".
        //
        // Handing `handlePostFailure` a workspace ran the loose test on the CLIENT's live
        // connector; skipping it entirely, as the previous round did, meant a genuinely revoked
        // connector stayed flagged `connected` forever while every publish failed — the Connectors
        // tab showing healthy, no reconnect prompt, one notification per attempt. Neither is
        // acceptable, and "the strict check makes the loose one redundant" was simply false.
        //
        // So the loose table is reused HERE, where the scope is right, gated on
        // `extractPfmError(error) !== null` — the error actually came back from the provider. That
        // is what keeps a media-prep failure (which mentions "token" often enough) from
        // disconnecting anything, which was the real concern behind skipping it.
        const pfmError = extractPfmError(error)
        const isAuthFailure =
          isTokenExpiredError(error) ||
          (pfmError !== null && matchesAuthPattern(platform, getErrorMessage(error)))
        if (isAuthFailure) {
          // INVARIANT: stays keyed on the same value the SELECT above used. Splitting the two
          // would disconnect a row we did not post through — leaving the expired connection live
          // and marking a healthy one dead. (Pre-fix both read the request field, so they agreed;
          // this is the invariant that keeps them agreeing, not a defect that once existed.)
          let disconnectQuery = serviceClient
            .from('social_connections')
            .update({ connected: false, connected_at: null })
            .eq('platform', platform)
          disconnectQuery = gatedWorkspaceId
            ? disconnectQuery.eq('client_workspace_id', gatedWorkspaceId)
            : disconnectQuery.eq('publisher_id', userId).is('client_workspace_id', null)
          await disconnectQuery
        }

        const platformName = PLATFORM_NAMES[platform] || platform
        await handlePostFailure(serviceClient, {
          userId,
          contentOutputId,
          platform,
          error,
          notificationTitle: `${platformName} post failed`,
          notificationMessage: `Failed to post to ${platformName}.`,
          logPrefix: 'social-post',
          // The disconnect is handled ABOVE, on the server-derived scope, using the same pattern
          // table. Opting out here prevents a SECOND pass that would run the loose table
          // ungated — on media-prep failures too — against whichever row `workspaceId` happened
          // to name. Detection is not lost: see the two-predicate check above.
          skipDisconnect: true,
        })
      }
    })

    return NextResponse.json({ success: true, status: 'uploading', sourcesOmitted: !!sourced.omittedSources })
  } catch (error) {
    console.error('[social-post] Request error:', error)
    return NextResponse.json({ error: 'Failed to submit post' }, { status: 500 })
  }
}

// ─── Helpers ─────────────────────────────────────────────────

async function resolveMedia(
  output: ContentOutputDetails,
  postType: PostType,
): Promise<Array<{ url: string }>> {
  const items: Array<{ url: string }> = []

  const isVideoPost = postType === 'video' || postType === 'reel' || postType === 'video_tweet'
  const isImagePost = [
    'image_tweet',
    'single_photo',
    'multi_photo',
    'single_image',
    'carousel',
    'single_image_li',
    'multi_image_li',
  ].includes(postType)

  if (isVideoPost && output.video_url) {
    const signedUrl = await prepareMediaForPostForMe(output.video_url)
    return [{ url: signedUrl }]
  }
  if (!isImagePost) return items

  // Images (carousel/multi-image). The registry only offers combinations whose complete asset set
  // fits the destination; never silently drop slides from a narrative carousel.
  if (output.generated_image_urls && output.generated_image_urls.length > 0) {
    for (const imgUrl of output.generated_image_urls) {
      const signedUrl = await prepareMediaForPostForMe(imgUrl)
      items.push({ url: signedUrl })
    }
  }

  // Hero image (single image posts)
  const heroUrl = output.hero_image?.image_url
  if (items.length === 0 && heroUrl) {
    const signedUrl = await prepareMediaForPostForMe(heroUrl)
    items.push({ url: signedUrl })
  }

  // Infographic
  const infoUrl = output.infographic_image?.image_url
  if (items.length === 0 && infoUrl) {
    const signedUrl = await prepareMediaForPostForMe(infoUrl)
    items.push({ url: signedUrl })
  }

  return items
}

function extractCaption(
  output: ContentOutputDetails,
  payload?: Record<string, unknown> | null
): string {
  // Use payload text if provided (user-edited text from the modal)
  if (typeof payload?.text === 'string') {
    return payload.text
  }
  if (typeof payload?.caption === 'string') {
    return payload.caption
  }
  if (typeof payload?.commentary === 'string') {
    return payload.commentary
  }

  // Fall back to content from the output
  const content = output.content as Record<string, unknown> | null | undefined
  if (content && typeof content === 'object') {
    if (typeof content.text === 'string') return content.text
    if (typeof content.linkedin_post === 'string') return content.linkedin_post
    if (typeof content.blog_post === 'string') return content.blog_post
    // Free-form/structured text nests the story under a `content` wrapper (content.content.body /
    // full_text) — the agent's `generate_full_pipeline(modality:'text')` shape. The Sources footnote
    // is already baked into this body at generation.
    const inner = (content.content && typeof content.content === 'object' ? content.content : content) as Record<string, unknown>
    if (typeof inner.body === 'string') return inner.body
    if (typeof inner.full_text === 'string') return inner.full_text
  }

  // Carousel/graphic: the authored post caption lives on carousel_copy.caption (not `content`).
  const carouselCaption = output.carousel_copy?.caption
  if (typeof carouselCaption === 'string' && carouselCaption.trim()) return carouselCaption

  // NOTE (ENG-185): deliberately NO `infographic_image.caption` fallback here. `UnifiedPostModal`
  // omits `text` entirely when the operator clears the caption box, so an absent key means "post the
  // image alone" — a real, common choice on the non-regulated path. Substituting the stored caption
  // would publish AI-authored copy to a client's live account against an explicit edit, and would
  // hand X (280) a caption clamped only to the graphic ceiling (2,200). The regulated case needs no
  // fallback either: the publish chokepoint refuses an empty caption outright.
  return ''
}

function buildPlatformConfigs(
  platform: SocialPlatform,
  postType: PostType,
  payload?: Record<string, unknown> | null
): PlatformConfigurations | null {
  if (!payload) return null

  switch (platform) {
    case 'youtube':
      return {
        youtube: {
          title: typeof payload.title === 'string' ? payload.title : undefined,
          privacy_status: payload.privacy as 'public' | 'private' | 'unlisted' | undefined,
          made_for_kids: false,
        },
      }
    case 'tiktok':
      return {
        tiktok: {
          is_ai_generated: true, // Always true — our content is AI-generated
          privacy_status: typeof payload.privacy === 'string' ? payload.privacy : 'public',
          auto_add_music: postType === 'single_photo' || postType === 'multi_photo' || undefined,
        },
      }
    case 'facebook':
      return {
        facebook: {
          placement: 'timeline',
        },
      }
    case 'instagram':
      return {
        instagram: {
          placement: payload.placement as 'reels' | 'stories' | 'timeline' | undefined,
        },
      }
    case 'linkedin':
      return null // LinkedIn only uses base config (caption)
    case 'x':
      return null // X only uses base config (caption)
    default:
      return null
  }
}
