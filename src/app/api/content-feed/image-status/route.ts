import { NextRequest, NextResponse } from 'next/server'
import { signContentVideoUrls, signedOr } from '@/lib/storage/sign-ai-video-urls'
import { signDisplayLinks } from '@/lib/storage/sign-display-links'

import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { IN_FLIGHT_RUN_STATUSES } from '@/lib/content/graphics-queue-status'
import { videoCarouselOf, videoCarouselSourceRunIds } from '@/lib/clip-reel/video-carousel-source'
import {
  deriveFeedRenderState,
  IMAGE_STATUS_MAX_IDS,
  isUuid,
  paintProgressFrom,
  resolveFeedThumbnailUrl,
  type FeedImageStatus,
  type FeedRenderStatus,
} from '@/lib/content/feed-image-status'

export const maxDuration = 15

/**
 * "Have these pieces got their pictures yet?" — and nothing else (ENG-429).
 *
 * A carousel's images are written LONG after its run is terminal: measured on prod 2026-08-28,
 * `content_outputs.8cbfa17d…` was INSERTed at 04:14:17, its run went `completed` at 04:14:18, and
 * the selected render variant carrying all thirteen images landed at 04:18:07 — 3m49s later, as an
 * UPDATE. Realtime subscribes to INSERT only (deliberately, to dodge an UPDATE firehose) and the
 * active-run poll stops tracking a run the moment it finishes, so nothing observed that write and
 * the card stayed blank until a hard reload.
 *
 * ── Why a dedicated route rather than re-polling `/api/content-feed` ──
 * The first attempt at this fix drove `bumpFeedRefresh()` on an interval, and review found four
 * separate problems that all came from reusing the general refresh:
 *
 *   - `bumpFeedRefresh` is NOT a private signal. `ChatPanel` treats every `feedRefreshKey` change
 *     as "a piece landed" and settles the oldest running tool part as done — so a 5s heartbeat
 *     would mark a live `generate_video` complete while it was still working.
 *   - The feed list merges a fresh PAGE 1 over a paginated tail and cannot shrink it, so a pending
 *     carousel the operator had scrolled past could never be updated no matter how many refetches
 *     landed. The fix silently did not work for the scroll-back case.
 *   - Each refetch is a heavy multi-join over runs/news/format_specs/publishers, to answer one
 *     boolean.
 *   - Bumps on a fixed interval superseded their own in-flight requests via `fetchGeneration`, so a
 *     slow feed query could poll for minutes and never apply a single response.
 *
 * Asking the narrow question directly removes all four: this is one indexed select, the answer is
 * applied to items by id wherever they sit in the list, and the caller awaits it before scheduling
 * the next poll.
 *
 * Readiness is decided by `generated_image_urls` alone — the same column the feed route derives
 * `hasImages` from — so the two surfaces cannot disagree about what "has pictures" means. The
 * thumbnail it returns follows the feed's own priority order, which is a separate question.
 */
interface ImageStatusRow {
  id: string
  /** ENG-535: a clip reel's poster lives on `content`, not in any image column. */
  content: unknown
  generated_image_urls: unknown
  hero_image: unknown
  review_status: unknown
  rejection_reason: unknown
  reviewed_at: unknown
  reviewed_by: unknown
  carousel_structure: unknown
  run_id: unknown
  created_at: unknown
}

/** The variant columns this route reads. Deliberately narrow — `image_urls` can be large. */
interface RenderVariantRow {
  content_output_id: unknown
  status: unknown
  image_urls: unknown
  is_selected: unknown
  /** ENG-848 — `render_metadata.paint_progress`, the slides finished while still rendering. */
  paint_progress?: unknown
}

function declaredSlideCount(carouselStructure: unknown): number | null {
  const total = (carouselStructure as { total_slides?: unknown } | null)?.total_slides
  return typeof total === 'number' && Number.isFinite(total) && total > 0 ? total : null
}

export async function GET(req: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { searchParams } = new URL(req.url)
  const workspaceId = searchParams.get('workspace_id')
  const ids = (searchParams.get('ids') ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)

  if (!workspaceId) {
    return NextResponse.json({ error: 'workspace_id is required' }, { status: 400 })
  }
  // Validated for the same reason the ids are: it reaches `resolveWorkspaceActor`'s `.eq('id', …)`,
  // where a non-UUID raises 22P02, is not PGRST116, and surfaces as an opaque 500 rather than the
  // 400 it is (review round 5, finding 4).
  if (!isUuid(workspaceId)) {
    return NextResponse.json({ error: 'workspace_id must be a UUID' }, { status: 400 })
  }
  // Reject a malformed id rather than letting it poison the batch. `.in('id', …)` is a single
  // query: one non-UUID makes Postgres refuse ALL of them (22P02), the client sees a 500 and
  // silently reschedules, and every carousel in that batch stays blank until its budget runs out —
  // the symptom this route exists to remove, arriving with no signal at all.
  // VALIDATE BEFORE CAPPING. Slicing first meant a malformed id past the cap was silently dropped
  // instead of rejected, so the 400 this route advertises was not actually guaranteed for the whole
  // input (review round 6, finding 5).
  const malformed = ids.filter((id) => !isUuid(id))
  if (malformed.length > 0) {
    return NextResponse.json({ error: 'ids must be UUIDs' }, { status: 400 })
  }
  /**
   * REFUSED, not truncated (review round 8, finding 3).
   *
   * Silence used to mean "not ready yet" and truncation merely starved the surplus over ten
   * minutes. Round 7 made silence mean "this row does not exist", so the client retires an
   * unmentioned id on the FIRST poll — which turns any drift between the two caps from a slow
   * starvation into an immediate, permanent blanking of every piece past the fiftieth. The shared
   * constant stops the two VALUES drifting; it cannot stop one of the two slices being deleted, and
   * it says nothing at all about a second caller. So the over-ask is an error now.
   */
  if (ids.length > IMAGE_STATUS_MAX_IDS) {
    return NextResponse.json(
      { error: `ids must number at most ${IMAGE_STATUS_MAX_IDS}` },
      { status: 400 },
    )
  }

  // The same authorization boundary the feed itself uses: the query below runs on the actor's
  // service-role client, so this call IS the check, not a formality.
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  // BELOW the actor check. Answering `200 {"ready":{}}` for a workspace the caller has no rights on
  // carried no data, but it made the status code itself a differentiator — 200 for a stranger's
  // workspace, 403 for the same request with one id — and contradicted this route's own claim that
  // the call above IS the check rather than a formality (review round 8, finding 7).
  if (ids.length === 0) return NextResponse.json({ ready: {} })

  const { data, error } = await actor.client
    .from('content_outputs')
    // `review_status` and friends come back too, because the SAME write that lands the images
    // resets them: `select_content_render_variant` sets `review_status='draft'` and nulls
    // `reviewed_at`/`reviewed_by`/`rejection_reason`. An operator can reject a carousel while its
    // render is still pending — reject is not QA-gated, only approve is — so patching the picture
    // alone would show a fresh image under a stale "Rejected" badge, which reads as more current
    // than it is (review round 3, finding 2).
    // `carousel_structure` rides along for its `total_slides` alone, so a rendering card can say
    // "3 of 5" instead of showing an unquantified spinner. It is a small jsonb of counts and ids,
    // not the copy — the large payload on this table is `content`, which is not selected here.
    .select('id, content, generated_image_urls, hero_image, review_status, rejection_reason, reviewed_at, reviewed_by, carousel_structure, run_id, created_at')
    // Scoped to the workspace as well as the ids: an id from another workspace must not be
    // answerable here, or this becomes a cheap probe for whether someone else's piece exists.
    .eq('client_workspace_id', workspaceId)
    // The SAME row set the feed route serves (`content-feed/route.ts`), not merely the same column.
    // A regenerated carousel supersedes its row, and the superseded one lingers in the feed's
    // paginated tail — which the page-1 merge structurally cannot shrink. Without this the poll
    // happily answered about that dead row and patched its pictures and review state onto a card
    // the feed itself would no longer serve (review round 9, finding 6).
    .eq('is_current', true)
    .in('id', ids)

  if (error) {
    // LOGGED. The client ignores a non-ok response and has already charged the attempt, so an
    // unlogged failure here is up to 90 silent 500s per card with no server trace and no operator
    // signal — "arriving with no signal at all", which is the thing this route's own docblock says
    // it exists to prevent (review round 4, finding 2). The sibling feed route logs its query error
    // for the same reason.
    console.error('[content-feed/image-status] query failed:', error.message)
    return NextResponse.json({ error: 'Failed to read image status' }, { status: 500 })
  }

  /**
   * The RECORDED render state, beside the readiness answer — ENG-475.
   *
   * Readiness above answers "can the card draw a picture yet". This answers "and if not, is anything
   * still working on it" — the question the feed used to guess at with a wall clock, which cannot
   * distinguish a slow render from a dead one.
   *
   * Answered on the SAME rows the readiness query already authorized, by content_output_id. No
   * second authorization is needed and none is implied: `visibleIds` is what the workspace-scoped,
   * `is_current` query above returned, so an id the caller may not see is not in this query either.
   *
   * A failure here is NOT fatal. The state is an improvement on the old guess, not a precondition
   * for it — degrading to `{}` leaves every card exactly where it is today rather than blanking a
   * feed because one auxiliary select failed. That is also what makes this safe to ship before the
   * hand-run migration reaches every environment: an absent table logs and yields no states.
   */
  const visibleRows = (data ?? []) as ImageStatusRow[]
  const visibleIds = visibleRows.map((row) => row.id)
  const variantsByOutput = new Map<string, RenderVariantRow[]>()
  /**
   * Run status, for the window BEFORE any variant exists.
   *
   * A carousel's row is written first and its render starts afterwards, so a brand-new carousel has
   * no variant rows at all — and that is precisely when the operator is staring at the card asking
   * whether anything is happening. Variants cannot answer for that window; the run can.
   */
  const runInFlightByOutput = new Map<string, boolean>()
  if (visibleIds.length > 0) {
    const runIds = Array.from(
      new Set(
        visibleRows
          .map((row) => (typeof row.run_id === 'string' ? row.run_id : null))
          .filter((id): id is string => Boolean(id)),
      ),
    )
    const [variantResult, runResult] = await Promise.all([
      actor.client
        .from('content_render_variants')
        .select('content_output_id, status, image_urls, is_selected, paint_progress:render_metadata->paint_progress')
        .in('content_output_id', visibleIds),
      runIds.length > 0
        ? actor.client.from('runs').select('id, status').in('id', runIds)
        : Promise.resolve({ data: [], error: null }),
    ])
    if (variantResult.error) {
      console.error('[content-feed/image-status] render variant query failed:', variantResult.error.message)
    }
    if (runResult.error) {
      console.error('[content-feed/image-status] run status query failed:', runResult.error.message)
    }
    for (const row of (variantResult.data ?? []) as RenderVariantRow[]) {
      const key = String(row.content_output_id)
      variantsByOutput.set(key, [...(variantsByOutput.get(key) ?? []), row])
    }
    const inFlightRunIds = new Set(
      ((runResult.data ?? []) as Array<{ id: unknown; status: unknown }>)
        .filter((run) => typeof run.status === 'string' && IN_FLIGHT_RUN_STATUSES.has(run.status))
        .map((run) => String(run.id)),
    )
    for (const row of visibleRows) {
      runInFlightByOutput.set(
        row.id,
        typeof row.run_id === 'string' && inFlightRunIds.has(row.run_id),
      )
    }
  }

  /**
   * The THUMBNAIL, not a boolean — review round 2, finding 1.
   *
   * The first version answered `ready: true/false` and the client patched `hasImages`. That field
   * is written by the feed route and read by NOTHING that draws: the card's picture comes solely
   * from `thumbnailUrl` (`ContentFeedItem.tsx:398` and `:462`). So the poll fired, the answer
   * arrived, state updated — and the card still showed the grey placeholder, which is the entire
   * symptom this work exists to remove. Worse, the id then left the pending set, the watcher tore
   * down, and nothing would ever look again short of the hard reload being eliminated.
   *
   * Returning the first URL costs nothing: `generated_image_urls` is already selected, and it is
   * the same value `thumbnailUrl` falls back to in the feed route.
   */
  const ready: Record<string, FeedImageStatus | null> = {}
  const render: Record<string, FeedRenderStatus> = {}
  for (const row of visibleRows) {
    const urls = Array.isArray(row.generated_image_urls) ? row.generated_image_urls : []

    const createdAtMs =
      typeof row.created_at === 'string' ? Date.parse(row.created_at) : Number.NaN
    render[row.id] = deriveFeedRenderState(
      (variantsByOutput.get(row.id) ?? []).map((variant) => ({
        status: typeof variant.status === 'string' ? variant.status : '',
        imageCount: Array.isArray(variant.image_urls) ? variant.image_urls.length : 0,
        isSelected: variant.is_selected === true,
        paintedCount: paintProgressFrom(variant.paint_progress)?.done ?? 0,
      })),
      declaredSlideCount(row.carousel_structure),
      {
        inFlight: runInFlightByOutput.get(row.id) ?? false,
        // Age measured on the SERVER, from the server's own row timestamp — a skewed browser clock
        // must not be able to bring a failure verdict forward.
        rowAgeMs: Number.isNaN(createdAtMs) ? null : Date.now() - createdAtMs,
      },
      urls.length,
    )

    /**
     * READY is `generated_image_urls.length > 0` — exactly what the feed route derives `hasImages`
     * from, and nothing else (review round 5, finding 2).
     *
     * The first version let a hero image answer "ready" too. But the client sets
     * `hasImages: true` on that answer, which drops the card out of the pending set, while the next
     * full feed refetch recomputes `hasImages` from the slides alone and flips it back to false —
     * the card oscillates, the watcher has already torn down, and the slides still need a reload.
     */
    const slidesReady = urls.length > 0
    /**
     * READINESS AND THE THUMBNAIL ARE SEPARATE QUESTIONS (review round 7, finding 3).
     *
     * They used to be one: an entry existed only if a thumbnail could be derived. So a row whose
     * slides had genuinely landed but from which no URL string could be read — a position-aligned
     * array with a withheld first slide, an element written as an object by a path other than
     * `select_content_render_variant` — answered "not ready", and the client polled its entire
     * budget out on a question already settled, while the feed route reported `hasImages: true` for
     * the very same row. `thumbnailUrl` is now nullable and the CLIENT stops watching on the entry
     * itself, so the two sides agree about readiness even when they cannot agree on a picture.
     */
    ready[row.id] = slidesReady
      ? {
          // The shared chain, so a poll and a reload cannot paint different pictures on one card.
          // `sourceImageUrl` is deliberately absent: that arm needs the `news` join the feed route
          // has and this one does not, and it is unreachable whenever a slide exists anyway.
          thumbnailUrl: resolveFeedThumbnailUrl({
            generatedImageUrls: row.generated_image_urls,
            heroImage: row.hero_image,
            content: row.content,
          }),
          reviewStatus: typeof row.review_status === 'string' ? row.review_status : 'draft',
          rejectionReason: typeof row.rejection_reason === 'string' ? row.rejection_reason : null,
          reviewedAt: typeof row.reviewed_at === 'string' ? row.reviewed_at : null,
          reviewedBy: typeof row.reviewed_by === 'string' ? row.reviewed_by : null,
        }
      : null
  }
  // `render` is keyed by the same visible ids as `ready`. An id absent from BOTH still means "this
  // row does not exist", which is the signal the client retires on — adding a second map must not
  // give an absent id a new meaning.
  // ENG-1149 — the same signing as the feed route, so a poll never swaps a signed poster for a
  // dead `/object/public/` one (`ai_videos` is private since ENG-691).
  const entries = Object.values(ready).filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
  const signedThumbs = await signContentVideoUrls(actor.client, visibleRows.map((row) => ({
    url: ready[row.id]?.thumbnailUrl,
    outputId: row.id,
    runId: typeof row.run_id === 'string' ? row.run_id : null,
  })))
  for (const entry of entries) entry.thumbnailUrl = signedOr(signedThumbs, entry.thumbnailUrl)
  // ENG-588 — and a slide or hero thumbnail of these rows' runs (a video carousel's slides sit in its
  // carousel's run); the browser keeps one link per picture (keepSignedLinks), so the poll does not
  // re-download it.
  const sourceRuns = await videoCarouselSourceRunIds(actor.client, workspaceId, visibleRows.map((row) => videoCarouselOf(row.content)))
  const thumbs = await signDisplayLinks(actor.client, entries.map((entry) => ({ thumbnailUrl: entry.thumbnailUrl })), {
    runIds: [...visibleRows.map((row) => (typeof row.run_id === 'string' ? row.run_id : null)), ...sourceRuns],
  })
  entries.forEach((entry, index) => { entry.thumbnailUrl = thumbs[index].thumbnailUrl })
  return NextResponse.json({ ready, render })
}
