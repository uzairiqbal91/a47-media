import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { getWordPressCredentials } from '@/lib/social/wordpress/wordpress-connection-store'
import { publishToWordPress, type WordPressFeaturedImage } from '@/lib/social/wordpress/wordpress-client'
import { extractWordPressContent, extractWordPressImageUrl } from '@/lib/social/wordpress/wordpress-content'
import { safeFetch } from '@/lib/net/safe-fetch'
import sharp from 'sharp'
import type { ContentOutputDetails } from '@/types/content-output'

export const maxDuration = 120

// Hero images are full-resolution PNGs and routinely run 10–15 MB — well over the
// 5 MB generic download cap. Use a generous ceiling so they aren't silently dropped
// before we downscale them.
const MAX_WP_IMAGE_SIZE = 30 * 1024 * 1024
// Featured images are downscaled to a web-appropriate size before upload so they
// publish reliably even over XML-RPC (base64) on hosts with a small post_max_size.
const WP_IMAGE_MAX_WIDTH = 1600
const WP_IMAGE_JPEG_QUALITY = 82

/**
 * Download a story's hero image so it can be uploaded to the WordPress media
 * library. SSRF-guarded (our images are Supabase-hosted, but the URL is treated
 * as untrusted). Non-fatal: returns null on any failure so the post still
 * publishes without a featured image.
 */
async function fetchFeaturedImage(imageUrl: string, title: string): Promise<WordPressFeaturedImage | null> {
  try {
    const res = await safeFetch(imageUrl, { signal: AbortSignal.timeout(30_000) })
    if (!res.ok) return null
    const contentType = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim()
    if (!contentType.startsWith('image/')) return null
    const original = Buffer.from(await res.arrayBuffer())
    if (original.length === 0 || original.length > MAX_WP_IMAGE_SIZE) return null

    const base = (title || 'story').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'story'

    // Downscale + compress to a web-appropriate JPEG. Keeps the upload small enough
    // for XML-RPC/base64 on hosts with a tight post_max_size. Falls back to the
    // original bytes if sharp can't process it (e.g. an unusual format).
    try {
      const jpeg = await sharp(original)
        .rotate()
        .resize({ width: WP_IMAGE_MAX_WIDTH, withoutEnlargement: true })
        .jpeg({ quality: WP_IMAGE_JPEG_QUALITY, mozjpeg: true })
        .toBuffer()
      return {
        bytes: new Uint8Array(jpeg),
        filename: `${base}.jpg`,
        contentType: 'image/jpeg',
        altText: title || undefined,
      }
    } catch {
      const ext = contentType.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg'
      return {
        bytes: new Uint8Array(original),
        filename: `${base}.${ext}`,
        contentType,
        altText: title || undefined,
      }
    }
  } catch {
    return null
  }
}

/**
 * POST /api/social/wordpress/publish
 *
 * Publish a content_output to the workspace's connected WordPress site.
 * WordPress is neither OAuth nor Post-for-Me, so it has its own route (not
 * /api/social/post). The workspace is resolved server-side from the content
 * output's `client_workspace_id`, then authorized via resolveWorkspaceActor.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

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
    const actor = await resolveWorkspaceActor(workspaceId, user.id, service, { requireOnboarded: true })
    if (!actor.ok) return workspaceActorErrorResponse(actor)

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

    const postStatus = postStatusOverride ?? creds.config.postStatus ?? 'draft'
    const category = categoryOverride ?? creds.config.category

    // Fetch the hero/featured image so it can be uploaded and set as the post
    // thumbnail. Non-fatal — a missing or failed image still publishes the text.
    const imageUrl = extractWordPressImageUrl(details)
    const featuredImage = imageUrl ? await fetchFeaturedImage(imageUrl, wpContent.title) : null
    // content_outputs has no publisher_id (ownership is via runs.publisher_id);
    // the social posting flow records the acting user, so match that here.
    const publisherId = user.id

    // Mark uploading (upsert on content_output_id,platform).
    await service.from('content_output_posts').upsert(
      {
        publisher_id: publisherId,
        content_output_id: contentOutputId,
        platform: 'wordpress',
        method: 'api',
        status: 'uploading',
        post_type: 'blog_post',
        error_message: null,
      },
      { onConflict: 'content_output_id,platform' },
    )

    try {
      const result = await publishToWordPress({
        siteId: creds.siteId,
        username: creds.username,
        appPassword: creds.appPassword,
        title: titleOverride ?? wpContent.title,
        contentMarkdown: wpContent.markdown,
        postStatus,
        excerpt: wpContent.excerpt,
        category,
        tags: wpContent.tags,
        postType: creds.config.postType,
        authorId: creds.config.authorId ?? null,
        featuredImage,
        inlineFeaturedImage: creds.config.inlineFeaturedImage ?? false,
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
          },
        })
        .eq('content_output_id', contentOutputId)
        .eq('platform', 'wordpress')

      return NextResponse.json({
        success: true,
        postId: result.wordpressPostId,
        url: result.wordpressLink,
        status: result.status,
        mode: result.mode,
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
