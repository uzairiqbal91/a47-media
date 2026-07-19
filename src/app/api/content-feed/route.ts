import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'

export const maxDuration = 30

/**
 * GET /api/content-feed
 *
 * Paginated, filtered content feed for a workspace.
 *
 * Query params:
 *   workspace_id (required) — workspace to query
 *   status — filter by review_status (draft, pending_review, approved, rejected, published)
 *   format — filter by format spec name pattern
 *   cursor — base64-encoded cursor for pagination (created_at|id)
 *   limit — items per page (default 20, max 50)
 */
export async function GET(req: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { searchParams } = new URL(req.url)
  const workspaceId = searchParams.get('workspace_id')
  const status = searchParams.get('status')
  const format = searchParams.get('format')
  const conversationId = searchParams.get('conversation_id')
  const cursor = searchParams.get('cursor')
  const limit = Math.min(parseInt(searchParams.get('limit') || '20', 10) || 20, 50)

  if (!workspaceId) {
    return NextResponse.json({ error: 'workspace_id is required' }, { status: 400 })
  }

  // Authorize the actor (defense-in-depth alongside RLS). The feed is the surface U1
  // fills; gating it on the creator alone would have shown a colleague's client an empty
  // feed forever — the same list-vs-detail disagreement this codebase has shipped before.
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  // #399: a regulated workspace decides content through the compliance gate, so the review route
  // 403s Approve/Reject here. Surface that ONCE for the whole (workspace-scoped) feed so the UI can
  // hide the dead buttons instead of letting operators click into a 403. `actor.client` is the
  // service-role client the resolver already authorized.
  const regulated = await isRegulatedWorkspace(actor.client, workspaceId)

  // Build query
  let query = supabase
    .from('content_outputs')
    .select(`
      id,
      run_id,
      content,
      version_number,
      is_current,
      created_at,
      status,
      review_status,
      confidence_score,
      reviewed_by,
      reviewed_at,
      rejection_reason,
      carousel_structure,
      carousel_copy,
      generated_image_urls,
      infographic_image,
      audio_file,
      video_url,
      video_status,
      hero_image,
      runs!inner (
        id,
        format_spec_id,
        news_id,
        publisher_id,
        format_specs!runs_format_spec_id_fkey (
          id,
          spec_name,
          format
        ),
        news (
          title,
          summary,
          image_scrape_url
        )
      )
    `)
    .eq('client_workspace_id', workspaceId)
    .eq('is_current', true)
    .order('created_at', { ascending: false })

  // Apply status filter
  if (status && status !== 'all') {
    query = query.eq('review_status', status)
  }

  // Chat-scoped feed: restrict to runs from one conversation. Validated as a UUID before it reaches
  // the PostgREST embedded filter (injection guard). The Content Library tab omits this → all content.
  if (conversationId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(conversationId)) {
    query = query.eq('runs.conversation_id', conversationId)
  }

  // Apply cursor pagination (composite key: created_at DESC, id DESC)
  if (cursor) {
    try {
      const decoded = Buffer.from(cursor, 'base64').toString('utf-8')
      const [cursorTs, cursorId] = decoded.split('|')
      // Validate cursor values to prevent PostgREST filter injection
      const isValidTs = cursorTs && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z?$/.test(cursorTs)
      const isValidId = cursorId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursorId)
      if (isValidTs && isValidId) {
        query = query.lt('created_at', cursorTs)
      }
    } catch {
      // Invalid cursor — ignore and start from beginning
    }
  }

  // Fetch one extra to determine hasMore
  query = query.limit(limit + 1)

  const { data: items, error } = await query

  if (error) {
    console.error('[content-feed] Query error:', error.message, error.details, error.hint)
    return NextResponse.json({ error: 'Failed to fetch content feed' }, { status: 500 })
  }

  const hasMore = (items?.length ?? 0) > limit
  const feedItems = (items ?? []).slice(0, limit)

  // Build next cursor from last item
  let nextCursor: string | null = null
  if (hasMore && feedItems.length > 0) {
    const lastItem = feedItems[feedItems.length - 1]
    nextCursor = Buffer.from(`${lastItem.created_at}|${lastItem.id}`).toString('base64')
  }

  // Format response
  const formatted = feedItems.map((item) => {
    const run = Array.isArray(item.runs) ? item.runs[0] : item.runs
    const rawFormatSpec = run?.format_specs
    const rawNews = run?.news
    const formatSpec = Array.isArray(rawFormatSpec) ? rawFormatSpec[0] : rawFormatSpec
    const news = Array.isArray(rawNews) ? rawNews[0] : rawNews

    // Real thumbnail: the actual produced image, in priority order (infographic → first carousel
    // slide → completed hero → the source article image). Falls back to null → the card shows a
    // format icon rather than a meaningless colour swatch.
    const infographic = item.infographic_image as { image_url?: string } | null
    const genUrls = (item.generated_image_urls as string[] | null) ?? []
    const hero = item.hero_image as { status?: string; image_url?: string } | null
    const thumbnailUrl =
      infographic?.image_url ||
      genUrls[0] ||
      (hero?.status === 'completed' ? hero?.image_url : null) ||
      news?.image_scrape_url ||
      null

    const content = item.content as { title?: string; kind?: string } | null

    return {
      id: item.id,
      runId: item.run_id,
      title: news?.title ?? content?.title ?? 'Untitled',
      summary: news?.summary ?? '',
      imageUrl: news?.image_scrape_url ?? null,
      thumbnailUrl,
      format: formatSpec?.spec_name ?? 'unknown',
      formatName: formatSpec?.spec_name ?? 'Unknown Format',
      reviewStatus: item.review_status ?? 'draft',
      confidenceScore: item.confidence_score ?? null,
      reviewedBy: item.reviewed_by,
      reviewedAt: item.reviewed_at,
      rejectionReason: item.rejection_reason,
      createdAt: item.created_at,
      hasCarousel: !!item.carousel_structure,
      hasAudio: !!item.audio_file,
      hasVideo: !!item.video_url,
      hasImages: !!(item.generated_image_urls && Array.isArray(item.generated_image_urls) && item.generated_image_urls.length > 0),
      heroImage: item.hero_image,
      versionNumber: item.version_number,
      // Agent multi-scene video (U5): the review surface links off `kind` + `videoStatus`.
      videoStatus: item.video_status ?? null,
      kind: content?.kind ?? null,
    }
  })

  return NextResponse.json({
    items: formatted,
    nextCursor,
    hasMore,
    regulated,
  })
}
