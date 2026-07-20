import { NextRequest, NextResponse } from 'next/server'
import { after } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { verifyContentOutputOwnership } from '@/lib/social/verify-ownership'
import type { ContentOutputDetails } from '@/types/content-output'
import {
  tryClaimPostUpload,
  handlePostFailure,
  type SocialPlatform,
} from '@/lib/social/post-helpers'
import { createPost, isTokenExpiredError, type PlatformConfigurations } from '@/lib/social/postforme-client'
import { prepareMediaForPostForMe } from '@/lib/social/prepare-media'
import { assertPublishAllowed, publishBlockedToHttp } from '@/lib/compliance/publish-guard'
import { applyCaptionSources } from '@/lib/content/publish-sources'
import { beginPublishing, rollupFromPosts } from '@/lib/compliance/publish-state'

export const maxDuration = 120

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
    const { contentOutputId, platform, postType, payload } = body as {
      contentOutputId: string
      platform: SocialPlatform
      postType?: string
      payload?: Record<string, unknown>
    }

    if (!contentOutputId || !platform || !VALID_PLATFORMS.has(platform)) {
      return NextResponse.json({ error: 'contentOutputId and valid platform are required' }, { status: 400 })
    }

    const serviceClient = await createServiceClient()

    // IDOR protection: verify the content output belongs to this user
    const output = await verifyContentOutputOwnership(serviceClient, contentOutputId, user.id)
    if (!output) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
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

    // LinkedIn: fall back to direct integration (Post for Me's LinkedIn OAuth is broken)
    if (platform === 'linkedin') {
      const linkedinEndpoint = postType === 'single_image_li'
        ? '/api/linkedin/post-image'
        : postType === 'multi_image_li'
          ? '/api/linkedin/post-multi-image'
          : '/api/linkedin/post-text'
      const res = await fetch(new URL(linkedinEndpoint, req.url), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: req.headers.get('cookie') || '' },
        body: JSON.stringify({ content_output_id: contentOutputId, text: captionToPublish }),
      })
      const data = await res.json()
      // LinkedIn/X settle content_output_posts synchronously → roll up the piece now.
      if (clearance.regulated) await rollupFromPosts(serviceClient, contentOutputId, user.id)
      return NextResponse.json(data, { status: res.status })
    }

    // X (Twitter): fall back to direct Twitter API for thread support.
    // Post for Me posts the entire caption as a single tweet; the direct route
    // splits text into 280-char segments and posts them as a reply chain.
    if (platform === 'x') {
      const res = await fetch(new URL('/api/x/post', req.url), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: req.headers.get('cookie') || '' },
        body: JSON.stringify({
          content_output_id: contentOutputId,
          tweet_text: captionToPublish,
        }),
      })
      const data = await res.json()
      // LinkedIn/X settle content_output_posts synchronously → roll up the piece now.
      if (clearance.regulated) await rollupFromPosts(serviceClient, contentOutputId, user.id)
      return NextResponse.json(data, { status: res.status })
    }

    // Look up Post for Me account ID for this platform
    const { data: connection } = await serviceClient
      .from('social_connections')
      .select('postforme_account_id')
      .eq('publisher_id', user.id)
      .eq('platform', platform)
      .eq('connected', true)
      .single()

    if (!connection?.postforme_account_id) {
      return NextResponse.json(
        { error: `${PLATFORM_NAMES[platform] || platform} is not connected. Please connect it in Settings.` },
        { status: 400 }
      )
    }

    // Atomically claim the "uploading" slot. Returns false if another
    // concurrent request is already in flight for this (output, platform).
    const claimed = await tryClaimPostUpload(serviceClient, {
      publisherId: user.id,
      contentOutputId,
      platform,
      postType,
      payload: payload ?? undefined,
    })
    if (!claimed) {
      return NextResponse.json(
        { error: 'A post is already in progress for this platform' },
        { status: 409 }
      )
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
          await serviceClient
            .from('social_connections')
            .update({ connected: false, connected_at: null })
            .eq('publisher_id', userId)
            .eq('platform', platform)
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
