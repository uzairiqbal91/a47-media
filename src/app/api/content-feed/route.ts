import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { signContentVideoUrls, signedOr } from '@/lib/storage/sign-ai-video-urls'
import { signDisplayLinks } from '@/lib/storage/sign-display-links'
import {
  isStaffActor,
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { styleSetNameFromRunMetadata } from '@/lib/brand/style-choice'
import { actorCanRetract } from '@/lib/compliance/actor-can-retract'
import {
  generatedContentTitle,
  madeVideoTitle,
  protectedTopicFromRunMetadata,
  resolveArticleTextTitle,
  resolveNonTextPieceTitle,
} from '@/lib/content/article-title'
import {
  ARTICLE_REQUIREMENTS_FLAGGED_STATUSES,
  isArticleRequirementsFlagged,
  isMissingArticleRequirementsColumn,
  REQUIREMENTS_FLAGGED_FILTER,
} from '@/lib/content/article-requirements-flag'
import { guidelineCheckNeverRan } from '@/lib/content/guideline-verdict'
import { brokenLessonsForCard } from '@/lib/learning/lesson-check'
import { loadActiveLessonIds } from '@/lib/learning/lessons'
import { resolveFeedThumbnailUrl } from '@/lib/content/feed-image-status'
import { videoCarouselOf, videoCarouselSourceRunIds } from '@/lib/clip-reel/video-carousel-source'
import { loadContentLogsById, withFeedVersionPictures } from '@/lib/content/content-log'
import { loadPieceFixes } from '@/lib/content/staff-fix'
import { loadPieceSlideEdits } from '@/lib/content/load-piece-slide-edits'
import {
  applyCreatedAtIdKeysetDesc,
  decodeCreatedAtIdCursor,
  encodeCreatedAtIdCursor,
} from '@/lib/db/keyset'

export const maxDuration = 30

/**
 * A selected feed row.
 *
 * Spelled out because the select list is built at RUNTIME (ENG-326 KTD4 — one column is present or
 * absent depending on whether the migration has been applied), and supabase-js can only infer a row
 * shape from a literal select string. Without this the rows would be `any` and a typo in a field name
 * would compile.
 */
interface FeedRow {
  id: string
  run_id: string | null
  content: unknown
  version_number: number | null
  is_current: boolean | null
  created_at: string
  status: string | null
  review_status: string | null
  guideline_verdict: string | null
  /** Absent (not null) in the pre-migration window — the fallback select does not name it. */
  article_requirements_status?: string | null
  lesson_check: unknown
  reviewed_by: string | null
  reviewed_at: string | null
  rejection_reason: string | null
  carousel_structure: unknown
  carousel_copy: unknown
  generated_image_urls: unknown
  audio_file: unknown
  video_url: string | null
  video_status: string | null
  hero_image: unknown
  runs: unknown
}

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
/**
 * ENG-552 item 3 — the content_output ids that actually WENT OUT on a social account.
 *
 * `content_output_posts.status` is the social truth (`critical-invariants.md`), moved
 * `uploading → completed | failed` by the webhook and the poll cron. `completed` is the only value
 * that means a post is live; `uploading` is in flight and `failed` never landed.
 *
 * Bounded by the workspace, so this is one indexed read over that client's own posts rather than a
 * table scan, and it is only issued when the Published filter is on.
 *
 * ⚠ BOUNDED BY COUNT TOO. Every id returned is inlined into a PostgREST `id.in.(…)` on a GET, and
 * this file already states the rule 150 lines up: "Bound the id set (the `.in()` URL-limit rule)".
 * Three hundred UUIDs is an 11 KB query string, which the gateway rejects — so the Published tab
 * would 500 for exactly the clients who have published the most. Newest first, so the window is the
 * recent posts a person is actually looking for.
 *
 * A failed read is REPORTED, never answered with `[]`. The fallback would be
 * `review_status = 'published'`, which the routine's settlement writes only since ENG-713 — for
 * everything posted before that it matches nothing, and the client would read an empty tab as
 * "nothing has ever gone out". A momentary error is the better answer.
 */
const PUBLISHED_FILTER_WINDOW = 200

type PublishedIdsRead =
  | { ok: true; ids: Set<string> }
  | { ok: false; message: string }

async function readSociallyPublishedIds(
  client: SupabaseClient,
  workspaceId: string,
): Promise<PublishedIdsRead> {
  const { data, error } = await client
    .from('content_output_posts')
    .select('content_output_id, created_at, content_outputs!inner(client_workspace_id)')
    .eq('status', 'completed')
    .eq('content_outputs.client_workspace_id', workspaceId)
    .order('created_at', { ascending: false })
    .limit(PUBLISHED_FILTER_WINDOW)

  if (error) {
    console.error('[content-feed] could not read published posts for the filter:', error.message)
    return { ok: false, message: error.message }
  }

  const ids = new Set<string>()
  for (const row of (data ?? []) as { content_output_id?: string | null }[]) {
    if (row.content_output_id) ids.add(row.content_output_id)
  }
  return { ok: true, ids }
}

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
  // Feed triage (U14/R21): `source=automation` narrows to drafts produced by an automation run,
  // keyed on `agent_tasks.trigger_type='automation'` via the run's conversation.
  const source = searchParams.get('source')
  const cursor = searchParams.get('cursor')
  const limit = Math.min(parseInt(searchParams.get('limit') || '20', 10) || 20, 50)

  if (!workspaceId) {
    return NextResponse.json({ error: 'workspace_id is required' }, { status: 400 })
  }

  // Authorize the actor — THE boundary for this route now that the feed query below runs on
  // the service-role `actor.client` (RLS bypassed). Gating the feed on the creator alone
  // showed a colleague's client an empty feed forever — the list-vs-detail disagreement this
  // codebase has shipped before.
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  // ENG-1561 — the style set name on a card is for A47 staff, like the style choice it comes from.
  // It is only a label: a failed staff lookup hides it and never breaks the feed.
  const staffViewer = await isStaffActor(actor.client, user.id).catch(() => false)

  // #399: a regulated workspace decides content through the compliance gate, so the review route
  // 403s Approve/Reject here. Surface that ONCE for the whole (workspace-scoped) feed so the UI can
  // hide the dead buttons instead of letting operators click into a 403. `actor.client` is the
  // service-role client the resolver already authorized.
  const regulated = await isRegulatedWorkspace(actor.client, workspaceId)

  // Feed triage (U14): the set of conversations whose task is automation-triggered. Used both to
  // FILTER (source=automation) and to MARK each item (fromAutomation). An automation run's produced
  // `runs` row carries the automation conversation id (the agent path stamps `runs.conversation_id`).
  let automationConvIds: Set<string> | null = null
  let automationFilterIds: string[] | null = null
  if (source === 'automation') {
    // Bound the id set (the `.in()` URL-limit rule): the most recent automation conversations cover
    // the "each morning's new drafts" triage use case. Older automation drafts beyond this window are
    // still marked (via the page-bounded enrichment below) but not server-filterable.
    const AUTOMATION_FILTER_WINDOW = 100
    const { data: autoTasks } = await actor.client
      .from('agent_tasks')
      .select('conversation_id')
      .eq('workspace_id', workspaceId)
      .eq('trigger_type', 'automation')
      .not('conversation_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(AUTOMATION_FILTER_WINDOW)
    const ids = Array.from(
      new Set(((autoTasks ?? []) as { conversation_id: string | null }[]).map((t) => t.conversation_id).filter((c): c is string => !!c)),
    )
    if (ids.length === 0) {
      return NextResponse.json({ items: [], nextCursor: null, hasMore: false, regulated, canRetract: false })
    }
    automationConvIds = new Set(ids)
    automationFilterIds = ids
  }

  /**
   * The select list. `article_requirements_status` is the only variable part (ENG-326 KTD4): the
   * migration is hand-applied, so there is a window in which the column does not exist, and a
   * PostgREST select naming an absent column fails the WHOLE query rather than dropping the field.
   */
  const feedSelect = (withRequirementsFlag: boolean) => `
      id,
      run_id,
      content,
      version_number,
      is_current,
      created_at,
      status,
      review_status,
      guideline_verdict,${withRequirementsFlag ? '\n      article_requirements_status,' : ''}
      lesson_check,
      reviewed_by,
      reviewed_at,
      rejection_reason,
      carousel_structure,
      carousel_copy,
      generated_image_urls,
      audio_file,
      video_url,
      video_status,
      hero_image,
      runs!inner (
        id,
        format_spec_id,
        news_id,
        publisher_id,
        conversation_id,
        metadata,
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
    `

  /**
   * ONE builder for BOTH attempts (ENG-326 KTD4).
   *
   * ⚠ WHY IT IS A BUILDER AND NOT TWO QUERIES. This route runs on the ACTOR's service-role client
   * with RLS BYPASSED (ENG-68 — `content_outputs_select_own` is `runs.publisher_id = auth.uid()` with
   * no staff arm, so an RLS read showed a staff co-viewer an empty feed). That makes the
   * `client_workspace_id` predicate below the ONLY tenant boundary on this query. A hand-written
   * fallback select would be one omission away from serving another workspace's content, so the
   * fallback cannot be written by hand: it differs from the primary in the SELECT LIST alone.
   *
   * The actor is already authorized for this workspace (`created_by = actor OR is_staff(actor)`
   * above) — the same pattern active-runs/conversations use.
   */
  const buildFeedQuery = (
    selectList: string,
    options: { requirementsFilterAvailable: boolean; sociallyPublishedIds: string[] },
  ) => {
    let query = actor.client
      .from('content_outputs')
      .select(selectList)
      .eq('client_workspace_id', workspaceId)
      .eq('is_current', true)

    // Apply status filter
    //
    // §15 R20 — `awaiting_guideline_clearance` is a FILTER VALUE on the same control, so a blocked
    // piece is reachable in one click rather than by scanning. It keys on `guideline_verdict`, not
    // on `review_status`: the two are independent (a piece can be editorially approved AND blocked
    // by §15, which is exactly the state that needs finding).
    if (status === 'awaiting_guideline_clearance') {
      query = query.in('guideline_verdict', ['violated', 'stale_after_violation'])
    } else if (status === REQUIREMENTS_FLAGGED_FILTER) {
      // ENG-326 R9 — the "Missed writing rules" queue, on the same control and equally independent
      // of `review_status`.
      //
      // In the pre-migration window the filter is DROPPED ENTIRELY rather than translated into a
      // predicate that matches nothing: an empty result reads as "no piece needs a look", which is
      // the one wrong answer. The full feed with no badges is visibly unfiltered.
      if (options.requirementsFilterAvailable) {
        query = query.in('article_requirements_status', [...ARTICLE_REQUIREMENTS_FLAGGED_STATUSES])
      }
    } else if (status === 'published') {
      // ENG-552 item 3 — "Published" cannot be ONLY a `review_status` filter: until ENG-713 no social
      // publish surface wrote `review_status = 'published'` (the agent executor appeared to, but its
      // `content_output_posts` upsert violated a CHECK and returned first), and the chat and manual
      // social publishers still do not. Since ENG-713 the ROUTINE's settlement writes it.
      //
      // The decision (Andre, 2026-09-07) was NOT to start flipping the column, so the filter reads
      // the social truth. ENG-713 (Andre, 2026-09-17) reversed that for ROUTINE posts: the publish
      // settlement now flips the column when the post row reads `completed`. This social read stays
      // for pieces posted before that shipped, and both are matched below.
      //
      // The internal content-feed publish DOES write the column (a deliberate Workbench dry run),
      // so both are matched: either is a real way for a piece to have gone out.
      // Resolved once BEFORE this builder runs — it is called twice (primary and the fallback
      // select) and must stay synchronous, per its own docblock: the two differ in the select list
      // alone, and a builder that could await is a builder someone can make differ in more.
      query = options.sociallyPublishedIds.length > 0
        ? query.or(
            `review_status.eq.published,id.in.(${options.sociallyPublishedIds.join(',')})`,
          )
        : query.eq('review_status', 'published')
    } else if (status && status !== 'all') {
      query = query.eq('review_status', status)
    }

    // Chat-scoped feed: restrict to runs from one conversation. Validated as a UUID before it reaches
    // the PostgREST embedded filter (injection guard). The Content Library tab omits this → all content.
    if (conversationId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(conversationId)) {
      query = query.eq('runs.conversation_id', conversationId)
    }

    if (automationFilterIds) {
      query = query.in('runs.conversation_id', automationFilterIds)
    }

    // ENG-651 — composite keyset (created_at DESC, id DESC). A timestamp-only
    // `.lt('created_at')` skipped/duplicated ties; a rejected +00:00 cursor
    // silently restarted page 1. Invalid tokens still start from the top.
    query = applyCreatedAtIdKeysetDesc(query, decodeCreatedAtIdCursor(cursor))

    // Fetch one extra to determine hasMore
    return query.limit(limit + 1)
  }

  // ENG-552 item 3 — only paid for when the Published filter is actually on.
  const publishedRead: PublishedIdsRead =
    status === 'published'
      ? await readSociallyPublishedIds(actor.client, workspaceId)
      : { ok: true, ids: new Set<string>() }

  if (!publishedRead.ok) {
    // Never an empty Published tab on a failed read: that reads as "nothing has ever gone out".
    return NextResponse.json(
      { error: 'We could not check what has gone out. Try again in a moment.' },
      { status: 503 },
    )
  }

  const sociallyPublishedIdSet = publishedRead.ids
  const sociallyPublishedIds = [...sociallyPublishedIdSet]

  const primary = await buildFeedQuery(feedSelect(true), {
    requirementsFilterAvailable: true,
    sociallyPublishedIds,
  })
  let items = primary.data as FeedRow[] | null
  let error = primary.error

  if (error && isMissingArticleRequirementsColumn(error)) {
    // R14 / KTD4 — the code is deployed and the migration is not applied yet. Serve the feed without
    // the flag rather than a 500: a feed nobody can load is strictly worse than a feed with no
    // badges. Loud, because this state is invisible from the UI otherwise.
    console.warn(
      '[content-feed] article_requirements_status is missing — serving the legacy select '
      + `(apply supabase/migrations/20260818_content_output_article_requirements_flag.sql): ${error.message}`,
    )
    const fallback = await buildFeedQuery(feedSelect(false), {
      requirementsFilterAvailable: false,
      sociallyPublishedIds,
    })
    items = fallback.data as FeedRow[] | null
    error = fallback.error
  }

  if (error) {
    console.error('[content-feed] Query error:', error.message, error.details, error.hint)
    return NextResponse.json({ error: 'Failed to fetch content feed' }, { status: 500 })
  }

  const hasMore = (items?.length ?? 0) > limit
  const feedItems = (items ?? []).slice(0, limit)

  // ENG-1821 — read once per page, only when a piece on it was checked. Null (unreadable) counts
  // every recorded violation, the same as the review panel.
  const activeLessonIds = feedItems.some((item) => item.lesson_check)
    ? await loadActiveLessonIds(actor.client, workspaceId)
    : null

  // ENG-1498 — a piece someone only MARKED published must not read like one that went out: Asad's
  // 20 Oct post said "Published" and never reached Instagram. Checked per page (≤ 50 ids) for the
  // pieces whose column says published, so the windowed Published-filter set can't mislabel an
  // old real post. A failed read leaves them `null` — "not checked", never "not posted".
  const pageMarkedPublishedIds = feedItems
    .filter((item) => item.review_status === 'published')
    .map((item) => item.id)
  let pagePostedIds: Set<string> | null = null
  if (pageMarkedPublishedIds.length > 0) {
    const { data: postedRows, error: postedError } = await actor.client
      .from('content_output_posts')
      .select('content_output_id')
      .eq('status', 'completed')
      .in('content_output_id', pageMarkedPublishedIds)
    if (postedError) {
      console.warn('[content-feed] could not check which marked pieces went out:', postedError.message)
    } else {
      pagePostedIds = new Set(
        ((postedRows ?? []) as { content_output_id: string | null }[])
          .map((row) => row.content_output_id)
          .filter((id): id is string => !!id),
      )
    }
  }

  // Mark each item as automation-produced. When source=automation we already have the set; otherwise
  // batch-look up only this page's conversation ids (bounded by `limit`) so the marker is accurate
  // without pulling every automation task for the workspace.
  const convIdOf = (item: { runs: unknown }): string | null => {
    const run = Array.isArray(item.runs) ? item.runs[0] : item.runs
    return (run as { conversation_id?: string | null } | null)?.conversation_id ?? null
  }
  const pageConvIds = automationConvIds
    ? null
    : Array.from(new Set(feedItems.map(convIdOf).filter((c): c is string => !!c)))

  // Creator attribution (ENG-68 R4): resolve the producing run's publisher for every item on
  // this page to a display name + avatar in ONE page-bounded batch — the same Set/Map
  // enrichment shape as the automation marker above, so a 50-item page costs one extra query,
  // never N+1. `publisher_id` is already selected by the runs!inner embed.
  const publisherIdOf = (item: { runs: unknown }): string | null => {
    const run = Array.isArray(item.runs) ? item.runs[0] : item.runs
    return (run as { publisher_id?: string | null } | null)?.publisher_id ?? null
  }
  const creatorById = new Map<string, { id: string; name: string; avatarUrl: string | null }>()
  const pagePublisherIds = Array.from(
    new Set(feedItems.map(publisherIdOf).filter((p): p is string => !!p)),
  )

  // The two enrichment lookups are independent of each other — issue them in parallel to save a
  // PostgREST round-trip per feed request. PostgREST resolves { data, error } rather than
  // rejecting, so Promise.all preserves each lookup's independent graceful degradation.
  const [autoTasksRes, publishersRes] = await Promise.all([
    pageConvIds && pageConvIds.length > 0
      ? actor.client
          .from('agent_tasks')
          .select('conversation_id')
          .eq('workspace_id', workspaceId)
          .eq('trigger_type', 'automation')
          .in('conversation_id', pageConvIds)
      : Promise.resolve(null),
    pagePublisherIds.length > 0
      ? actor.client
          .from('publishers')
          .select('id, display_name, name, avatar_url')
          .in('id', pagePublisherIds)
      : Promise.resolve(null),
  ])

  if (!automationConvIds) {
    automationConvIds = new Set(
      (((autoTasksRes?.data ?? []) as { conversation_id: string | null }[])
        .map((t) => t.conversation_id)
        .filter((c): c is string => !!c)),
    )
  }

  if (publishersRes) {
    const { data: publishers, error: publishersError } = publishersRes
    if (publishersError) {
      // Degrade to creator:null rather than fail the feed — but never silently: a sustained
      // attribution outage is otherwise indistinguishable from "every publisher deleted".
      console.error('[content-feed] Creator attribution lookup failed:', publishersError.message)
    }
    for (const p of (publishers ?? []) as {
      id: string
      display_name: string | null
      name: string | null
      avatar_url: string | null
    }[]) {
      creatorById.set(p.id, {
        id: p.id,
        name: p.display_name || p.name || 'Unknown',
        avatarUrl: p.avatar_url ?? null,
      })
    }
  }

  // ENG-147 — regulated cards need the bound compliance piece so Retract can call /retract.
  // Unregulated feeds skip the join: there is no piece and the button is hidden.
  const pieceByOutputId = new Map<string, { id: string; status: string }>()
  let canRetract = false
  if (regulated && feedItems.length > 0) {
    const outputIds = feedItems.map((item) => item.id)
    const [piecesRes, retractAuth] = await Promise.all([
      actor.client
        .from('compliance_pieces')
        .select('id, content_output_id, status')
        .in('content_output_id', outputIds),
      actorCanRetract(actor.client, workspaceId, user.id),
    ])
    if (piecesRes.error) {
      console.error('[content-feed] compliance piece lookup failed:', piecesRes.error.message)
    }
    for (const piece of (piecesRes.data ?? []) as {
      id: string
      content_output_id: string | null
      status: string
    }[]) {
      if (piece.content_output_id && !pieceByOutputId.has(piece.content_output_id)) {
        pieceByOutputId.set(piece.content_output_id, { id: piece.id, status: piece.status })
      }
    }
    canRetract = retractAuth
  }

  // Build next cursor from last item
  let nextCursor: string | null = null
  if (hasMore && feedItems.length > 0) {
    const lastItem = feedItems[feedItems.length - 1]
    nextCursor = encodeCreatedAtIdCursor({ createdAt: lastItem.created_at, id: lastItem.id })
  }

  // ENG-1256 — the feed is one card per piece. When that piece has older versions, the card
  // lists them. A missing column must not fail the feed.
  const contentLogs = await withFeedVersionPictures(
    actor.client,
    workspaceId,
    await loadContentLogsById(actor.client, workspaceId, feedItems.map((item) => item.id)),
  )

  // ENG-2009 — "Reject & fix it": which cards are being fixed, or came back from a fix. A turn that
  // already ended is settled here, so its card is back in review on this very page.
  const pieceFixes = await loadPieceFixes(actor.client, actor.client, workspaceId, feedItems.map((item) => item.id))
  // ENG-2010 — a slide edit running on a card, or how the last one ended.
  const slideEdits = await loadPieceSlideEdits(actor.client, workspaceId, feedItems.map((item) => item.id))

  // Format response
  const formatted = feedItems.map((item) => {
    const run = Array.isArray(item.runs) ? item.runs[0] : item.runs
    const rawFormatSpec = run?.format_specs
    const rawNews = run?.news
    const formatSpec = Array.isArray(rawFormatSpec) ? rawFormatSpec[0] : rawFormatSpec
    const news = Array.isArray(rawNews) ? rawNews[0] : rawNews

    // Real thumbnail: the actual produced image, in priority order (first carousel slide →
    // completed hero → the source article image). Falls back to null → the card shows a format
    // icon rather than a meaningless colour swatch.
    // SHARED with the image-status poll (ENG-429). The two derived this independently and had
    // already drifted apart, while the poll's own docblock claimed they could not disagree.
    const thumbnailUrl = resolveFeedThumbnailUrl({
      generatedImageUrls: item.generated_image_urls,
      heroImage: item.hero_image,
      content: item.content,
      sourceImageUrl: news?.image_scrape_url ?? null,
    })

    const content = item.content as { title?: string; kind?: string } | null
    const convId = (run as { conversation_id?: string | null } | null)?.conversation_id ?? null
    const publisherId = (run as { publisher_id?: string | null } | null)?.publisher_id ?? null

    return {
      id: item.id,
      runId: item.run_id,
      // ENG-497: workspace feed is unfiltered; the card uses this to mark "from this chat".
      conversationId: convId,
      fromAutomation: !!(convId && automationConvIds?.has(convId)),
      // Unresolvable publisher (deleted account, legacy row) → null; the card falls back to
      // rendering without a name rather than mis-attributing.
      creator: publisherId ? creatorById.get(publisherId) ?? null : null,
      title: formatSpec?.format === 'text'
        ? resolveArticleTextTitle({
            modality: formatSpec.format,
            generatedTitle: generatedContentTitle(item.content),
            protectedTopic: protectedTopicFromRunMetadata(run?.metadata),
            sourceTitle: news?.title ?? null,
          })
        : resolveNonTextPieceTitle({
            reelTitle: madeVideoTitle(item.content),
            sourceTitle: news?.title ?? null,
            carouselCopy: item.carousel_copy,
            protectedTopic: protectedTopicFromRunMetadata(run?.metadata),
            content: item.content,
          }),
      summary: news?.summary ?? '',
      imageUrl: news?.image_scrape_url ?? null,
      thumbnailUrl,
      format: formatSpec?.spec_name ?? 'unknown',
      formatName: formatSpec?.spec_name ?? 'Unknown Format',
      styleSetName: staffViewer ? styleSetNameFromRunMetadata(run?.metadata) : null,
      reviewStatus: (pieceFixes.get(item.id)?.settledNow && item.review_status === 'rejected' ? 'pending_review' : item.review_status) ?? 'draft',
      // The team's fix state, and only for the team (an external reviewer reads this feed too).
      fix: staffViewer ? pieceFixes.get(item.id) ?? null : null,
      slideEdit: slideEdits.get(item.id) ?? null,
      // ENG-552 item 3 — whether this piece is LIVE on a social account, which `review_status`
      // does not say and was never going to. Only resolved when the Published filter is on, so the
      // card falls back to `reviewStatus` on the ordinary feed rather than claiming "not published"
      // from a lookup that never ran. `null` is "we did not check", not "no".
      sociallyPublished:
        item.review_status === 'published'
          ? (pagePostedIds ? pagePostedIds.has(item.id) : null)
          : status === 'published' ? sociallyPublishedIdSet.has(item.id) : null,
      // §15 R20 / KTD15 — a refusing verdict is visible IN THE FEED, not only in chat.
      //
      // An unattended automation run has no conversation to announce into, so chat alone leaves a
      // blocked piece invisible until someone attempts a publish — and makes the week-three
      // block-rate criterion measure a queue nobody works. The feed is the surface the team already
      // scans, so the state rides the card the piece already has.
      guidelineVerdict: (item.guideline_verdict as string | null) ?? null,
      awaitingGuidelineClearance:
        item.guideline_verdict === 'violated' || item.guideline_verdict === 'stale_after_violation',
      // ENG-326 R7 — the requirements flag rides the same card, for the same reason: an unattended
      // automation run has no conversation to announce into. ADVISORY: the piece IS published-ready;
      // the badge asks a human to read it first (KD3). Absent in the pre-migration window, which
      // reads as unflagged everywhere.
      requirementsStatus: item.article_requirements_status ?? null,
      requirementsFlagged: isArticleRequirementsFlagged(item.article_requirements_status),
      // ENG-1821 — a lesson from this client's rejections still broken after the automatic fix.
      // Advisory like the flag above: the piece is delivered, the card says what to read for.
      brokenLessons: brokenLessonsForCard(item.lesson_check, activeLessonIds),
      // ENG-370 R6 — silence means "passed" ONLY where a check was expected.
      //
      // The predicate is computed HERE rather than on the card because two of its three clauses are
      // server facts the card does not hold: the producing run's format, and the row's creation time
      // measured against the instant the check shipped. A card testing a bare NULL verdict would tag
      // ~94% of rows — every legacy piece and every format the check never enters.
      notCheckedYet: guidelineCheckNeverRan({
        formatCategory: formatSpec?.format,
        createdAt: item.created_at,
        guidelineVerdict: item.guideline_verdict,
      }),
      reviewedBy: item.reviewed_by,
      reviewedAt: item.reviewed_at,
      rejectionReason: item.rejection_reason,
      createdAt: item.created_at,
      hasCarousel: !!item.carousel_structure,
      hasAudio: !!item.audio_file,
      hasVideo: !!item.video_url,
      hasImages: !!(item.generated_image_urls && Array.isArray(item.generated_image_urls) && item.generated_image_urls.length > 0),
      // ENG-1073 — the client view labels a carousel "Carousel, N slides" and badges its thumbnail.
      imageCount: Array.isArray(item.generated_image_urls) ? item.generated_image_urls.length : 0,
      heroImage: item.hero_image,
      versionNumber: item.version_number,
      contentLog: contentLogs.get(item.id)?.map(({ fixes: _fixes, ...entry }) => entry),
      // Agent multi-scene video (U5): the review surface links off `kind` + `videoStatus`.
      videoStatus: item.video_status ?? null,
      kind: content?.kind ?? null,
      compliancePieceId: pieceByOutputId.get(item.id)?.id ?? null,
      compliancePieceStatus: pieceByOutputId.get(item.id)?.status ?? null,
    }
  })

  // ENG-1149 — a clip reel's poster lives in `ai_videos`, private since ENG-691: sign the page's
  // thumbnails in one call (after the workspace check above) so the cards are not broken images.
  const signedThumbs = await signContentVideoUrls(actor.client, formatted.map((item, index) => ({
    url: item.thumbnailUrl,
    outputId: item.id,
    makerId: publisherIdOf(feedItems[index]),
  })))
  for (const item of formatted) item.thumbnailUrl = signedOr(signedThumbs, item.thumbnailUrl)

  // ENG-588 — the picture fields only (never feedback or rejection text), and only objects in this
  // page's own runs (and its video carousels' carousel runs, where their slides live), as 1-hour
  // signed links (`A47` / `hero-images`).
  const sourceRuns = await videoCarouselSourceRunIds(actor.client, workspaceId, feedItems.map((item) => videoCarouselOf(item.content)))
  const pictures = await signDisplayLinks(actor.client, formatted.map((item) => ({
    thumbnailUrl: item.thumbnailUrl,
    heroImage: item.heroImage,
    versions: item.contentLog?.map((entry) => ({ imageUrls: entry.imageUrls })),
  })), { runIds: [...feedItems.map((item) => item.run_id), ...sourceRuns] })
  formatted.forEach((item, index) => {
    const signed = pictures[index]
    item.thumbnailUrl = signed.thumbnailUrl
    item.heroImage = signed.heroImage
    item.contentLog = item.contentLog?.map((entry, version) => ({ ...entry, imageUrls: signed.versions?.[version]?.imageUrls ?? entry.imageUrls }))
  })

  return NextResponse.json({
    items: formatted,
    // ENG-2009 — the Reject box offers "Reject & fix it" to the team only.
    canFixWithNote: staffViewer,
    nextCursor,
    hasMore,
    regulated,
    canRetract,
  })
}
