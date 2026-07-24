import { NextRequest, NextResponse } from 'next/server'
import { after } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  blockedByApprovalGate,
  verifyContentOutputOwnership,
  verifyContentOutputWorkspace,
} from '@/lib/social/verify-ownership'
import type { ContentOutputDetails } from '@/types/content-output'
import {
  tryClaimPostUpload,
  handlePostFailure,
  type SocialPlatform,
} from '@/lib/social/post-helpers'
import { createPost, isTokenExpiredError, type PlatformConfigurations } from '@/lib/social/postforme-client'
import { prepareMediaForPostForMe } from '@/lib/social/prepare-media'
import { assertPublishAllowed, publishBlockedToHttp } from '@/lib/compliance/publish-guard'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { applyCaptionSources } from '@/lib/content/publish-sources'
import { beginPublishing } from '@/lib/compliance/publish-state'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { getPostablePlatforms } from '@/lib/social/posting-registry'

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
    const { contentOutputId, platform, postType, payload, workspaceId } = body as {
      contentOutputId: string
      platform: SocialPlatform
      postType?: string
      payload?: Record<string, unknown>
      workspaceId?: string
    }

    if (!contentOutputId || !platform || !VALID_PLATFORMS.has(platform)) {
      return NextResponse.json({ error: 'contentOutputId and valid platform are required' }, { status: 400 })
    }

    const serviceClient = await createServiceClient()

    if (workspaceId) {
      const actor = await resolveWorkspaceActor(
        workspaceId,
        user.id,
        serviceClient,
        { requireOnboarded: true },
      )
      if (!actor.ok) return workspaceActorErrorResponse(actor)
    }

    // IDOR protection: workspace publishes bind the output to the exact client;
    // legacy/self-serve publishes retain their run-owner check.
    const output = workspaceId
      ? await verifyContentOutputWorkspace(serviceClient, contentOutputId, workspaceId)
      : await verifyContentOutputOwnership(serviceClient, contentOutputId, user.id)
    if (!output) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    // Whether the approval gate below will wave this piece through only because
    // its workspace is regulated (compliance owns its approval instead).
    const exemptedAsRegulated = Boolean(
      output.client_workspace_id &&
        output.review_status !== 'approved' &&
        output.review_status !== 'published',
    )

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
    // artifact hash). No-op for non-regulated. LinkedIn/X re-run the chokepoint with their own
    // caption inside the delegated routes below.
    // Research-source provenance gate (#provenance): a research-derived piece must ship its sources
    // with it — a full `Sources` footnote for text, a compact `Sources:` caption block (sized to the
    // platform limit) for video/graphic/audio. Refuse the publish if a derived piece has no
    // attachable sources. Source-less creative content is untouched. Runs BEFORE the compliance
    // chokepoint so the pre-screen sees the exact caption that will ship.
    const baseCaption = extractCaption(output, payload)
    const sourced = applyCaptionSources(output, baseCaption, platform)
    if (sourced.blocked) {
      return NextResponse.json(
        { error: `Cannot publish: ${sourced.reason}.`, code: 'sources_required' },
        { status: 422 }
      )
    }
    const captionToPublish = sourced.caption
    let clearance
    try {
      clearance = await assertPublishAllowed(serviceClient, contentOutputId, user.id, captionToPublish)
      if (clearance.regulated) await beginPublishing(serviceClient, contentOutputId, user.id)
    } catch (e) {
      const mapped = publishBlockedToHttp(e)
      if (mapped) return NextResponse.json(mapped.body, { status: mapped.status })
      throw e
    }

    // Fail closed on a disagreement between the two gates. The approval gate
    // reads content_outputs.client_workspace_id; assertPublishAllowed derives its
    // workspace from runs.client_workspace_id. Nothing in the schema enforces
    // that those match (convention only). If they ever diverge, an unapproved
    // piece could be waved through here as "regulated" and then treated as
    // non-regulated by the compliance guard — passing both gates while approved
    // by neither. Refuse instead.
    if (exemptedAsRegulated && !clearance.regulated) {
      console.error('[social-post] Approval gate exempted a piece the compliance guard does not treat as regulated', {
        contentOutputId,
        workspaceId: output.client_workspace_id,
      })
      return NextResponse.json(
        { error: 'This piece must be approved in the client workspace before it can be published.' },
        { status: 400 },
      )
    }

    // Look up Post for Me account ID for this platform
    let connectionQuery = serviceClient
      .from('social_connections')
      .select('postforme_account_id')
      .eq('platform', platform)
      .eq('connected', true)
    connectionQuery = workspaceId
      ? connectionQuery.eq('client_workspace_id', workspaceId)
      : connectionQuery.eq('publisher_id', user.id).is('client_workspace_id', null)
    const { data: connection } = await connectionQuery.maybeSingle()

    if (!connection?.postforme_account_id) {
      return NextResponse.json(
        {
          error: `${PLATFORM_NAMES[platform] || platform} is not connected. Please connect it in the client's Connectors tab.`,
        },
        { status: 400 }
      )
    }

    // Atomically claim the "uploading" slot. Returns false if another
    // concurrent request is already in flight for this (output, platform).
    // Editorial approval gate — client-workspace content ONLY, and the last
    // check before we ship. `/api/content-feed/[id]/publish` already refuses
    // anything not 'approved' or 'published', and this route is now a live
    // posting surface for the very same client content (the workspace
    // PublishDialog calls it), so without this a staff operator could post a
    // client's draft or an explicitly REJECTED piece to their real accounts.
    //
    // Keys on `output.client_workspace_id` — SERVER state — not the request's
    // `workspaceId`. Gating on the request field would let a caller skip the
    // check by omitting it: the request then falls to
    // verifyContentOutputOwnership, which succeeds for the run's publisher, and
    // a workspace owner is normally exactly that publisher.
    //
    // Placed after the source and compliance refusals so it never shadows them.
    // Self-serve content (NULL workspace) has no review workflow and is exempt.
    const approvalBlock = await blockedByApprovalGate(serviceClient, output, (wsId) =>
      isRegulatedWorkspace(serviceClient, wsId),
    )
    if (approvalBlock) {
      return NextResponse.json({ error: approvalBlock }, { status: 400 })
    }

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
        const mediaItems = await resolveMedia(output)

        // Text/caption with research sources already appended + gated above (#provenance).
        const caption = captionToPublish

        // Build platform-specific configurations
        const platformConfigs = buildPlatformConfigs(platform, payload)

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
        // Check for auth errors → auto-disconnect
        if (isTokenExpiredError(error)) {
          let disconnectQuery = serviceClient
            .from('social_connections')
            .update({ connected: false, connected_at: null })
            .eq('platform', platform)
          disconnectQuery = workspaceId
            ? disconnectQuery.eq('client_workspace_id', workspaceId)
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
          workspaceId,
        })
      }
    })

    return NextResponse.json({ success: true, status: 'uploading' })
  } catch (error) {
    console.error('[social-post] Request error:', error)
    return NextResponse.json({ error: 'Failed to submit post' }, { status: 500 })
  }
}

// ─── Helpers ─────────────────────────────────────────────────

async function resolveMedia(
  output: ContentOutputDetails
): Promise<Array<{ url: string }>> {
  const items: Array<{ url: string }> = []

  // Video
  if (output.video_url) {
    const signedUrl = await prepareMediaForPostForMe(output.video_url)
    items.push({ url: signedUrl })
  }

  // Images (carousel/multi-image)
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
  if (payload?.text && typeof payload.text === 'string') {
    return payload.text
  }
  if (payload?.caption && typeof payload.caption === 'string') {
    return payload.caption
  }
  if (payload?.commentary && typeof payload.commentary === 'string') {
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

  return ''
}

function buildPlatformConfigs(
  platform: SocialPlatform,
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
