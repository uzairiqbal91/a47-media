import type { SupabaseClient } from '@supabase/supabase-js'

import type { ClientPostStatus } from '@/components/workspace/client-view/client-status'
import { carouselCoverHeadline } from '@/lib/content/article-title'
import { videoCarouselSourceRunIds } from '@/lib/clip-reel/video-carousel-source'
import { resolveFeedThumbnailUrl } from '@/lib/content/feed-image-status'
import { effectivePicksFromItems } from '@/lib/editorial/plan-store'
import { resolveRoutineTimezone } from '@/lib/editorial/time'
import { signContentVideoUrls, signedOr } from '@/lib/storage/sign-ai-video-urls'
import { signDisplayLinks } from '@/lib/storage/sign-display-links'
import type { DailyPlanItemRow } from '@/types/database'

/**
 * ENG-1073 — the invited client's calendar: what is planned, waiting, scheduled and out, in a window.
 *
 * Two sources, merged:
 *   * the daily plan's EFFECTIVE picks (`effectivePicksFromItems`, the same answer the Today card and
 *     the execution sweep use), placed at their `slot_at`
 *   * social posts (`content_output_posts`) that went out or failed in the window. A post whose piece
 *     already has a plan item only sharpens that item's status; one without becomes its own entry
 *
 * ── What the client never sees ──
 * Every entry is built field by field. Failure reasons, error messages, sources, scores, provider
 * post ids and agent task ids stay on the server: an internal error string is not something to show
 * a client, and a raw row spread is how one ends up on their screen.
 *
 * ── Bounds ──
 * The route caps the window at {@link CLIENT_CALENDAR_MAX_RANGE_DAYS}; each read is capped at
 * {@link CLIENT_CALENDAR_ROW_LIMIT} rows and `truncated` says when a cap was hit.
 */

/** The longest window one request may ask for: a six-week month grid. */
export const CLIENT_CALENDAR_MAX_RANGE_DAYS = 42

/** Per-read row cap. Three pieces a day for six weeks is 126 at the very most; 120 is plenty in practice. */
export const CLIENT_CALENDAR_ROW_LIMIT = 120

/** `.in()` chunk size, so a long id list never becomes an over-long URL. */
const ID_CHUNK = 100

export interface ClientCalendarEntry {
  /** Stable React key: `item:<plan item id>` or `post:<content output id>:<platform>`. */
  key: string
  /** The piece to open in Approvals, or null while it is only planned. */
  contentOutputId: string | null
  /** ISO instant: the slot for a plan item, the last post update for a standalone post. */
  at: string
  status: ClientPostStatus
  title: string
  thumbnailUrl: string | null
  platform: string | null
  /** The live post, once published. */
  postUrl: string | null
}

export interface ClientCalendarPostingTimes {
  timezone: string
  /** `HH:MM`, in the routine's timezone. */
  slotTimes: string[]
  paused: boolean
}

export interface ClientCalendarResponse {
  range: { from: string; to: string }
  postingTimes: ClientCalendarPostingTimes | null
  entries: ClientCalendarEntry[]
  /** True when a read hit {@link CLIENT_CALENDAR_ROW_LIMIT}, so the window may hold more than shown. */
  truncated: boolean
}

// ─── Row shapes (narrow projections of what is selected) ─────────────────────────────────────────

export type CalendarPlanItemRow = Pick<
  DailyPlanItemRow,
  | 'id'
  | 'kind'
  | 'decision'
  | 'swapped_from_item_id'
  | 'position'
  | 'headline'
  | 'slot_at'
  | 'execution_status'
  | 'content_output_id'
  | 'published_at'
  | 'published_url'
> & {
  /** ENG-1234 — the video carousel the slot posted in this carousel's place (`material->>posted_piece`). */
  posted_piece?: string | null
}

export interface CalendarPostRow {
  id: string
  content_output_id: string | null
  platform: string | null
  status: string | null
  url: string | null
  updated_at: string | null
}

export interface CalendarOutputRow {
  id: string
  review_status: string | null
  generated_image_urls: unknown
  hero_image: unknown
  carousel_copy: unknown
  content_kind?: string | null
  content_thumbnail_url?: string | null
  /** ENG-588 — only pictures in these pieces' own runs are signed. */
  run_id?: string | null
  /** ENG-588 — a video carousel's carousel, whose run holds its slides. */
  video_carousel_of?: string | null
}

const PLAN_ITEM_COLUMNS =
  'id, kind, decision, swapped_from_item_id, position, headline, slot_at, execution_status, content_output_id, published_at, published_url, posted_piece:material->>posted_piece'
const POST_COLUMNS = 'id, content_output_id, platform, status, url, updated_at, content_outputs!inner(client_workspace_id)'
// `content->>…` reads the two keys a clip reel's poster needs without pulling the whole `content` body.
const OUTPUT_COLUMNS =
  'id, run_id, review_status, generated_image_urls, hero_image, carousel_copy, content_kind:content->>kind, content_thumbnail_url:content->>thumbnail_url, video_carousel_of:content->>video_carousel_of'

// ─── Status mapping ──────────────────────────────────────────────────────────────────────────────

const NOT_MADE_YET = new Set(['pending', 'queued', 'making'])
const ON_ITS_WAY = new Set(['made', 'scheduled', 'publishing'])
const WAITING_REVIEW = new Set(['pending_review', 'draft'])

export interface ClientStatusInput {
  /** `daily_plan_items.execution_status`, or null for a post with no plan item. */
  executionStatus: string | null
  contentOutputId: string | null
  /** `content_outputs.review_status`, or null when the piece was not found. */
  reviewStatus: string | null
  /** The piece's post outcome on this calendar: `completed` if any post went out, else the latest. */
  postStatus: string | null
}

/**
 * The one status a client sees, first match wins:
 *
 *   1. published — the plan item says `published`, a post `completed`, or the piece is `published`
 *   2. failed    — the plan item says `failed`, or the latest post `failed`
 *   3. planned   — nothing made yet: no piece, or the item is `pending` / `queued` / `making`
 *   4. changes   — the client asked for changes (`rejected`)
 *   5. awaiting  — the piece waits on review (`pending_review` / `draft`), or the item is `held`
 *   6. scheduled — approved, or the item is `made` / `scheduled` / `publishing`
 *   7. awaiting  — anything else: a piece of unknown state is one to look at, never one shown as going out
 */
export function clientStatusFor(input: ClientStatusInput): ClientPostStatus {
  const exec = input.executionStatus
  if (exec === 'published' || input.postStatus === 'completed' || input.reviewStatus === 'published') {
    return 'published'
  }
  if (exec === 'failed' || input.postStatus === 'failed') return 'failed'
  if (!input.contentOutputId || (exec !== null && NOT_MADE_YET.has(exec))) return 'planned'
  if (input.reviewStatus === 'rejected') return 'changes'
  if ((input.reviewStatus !== null && WAITING_REVIEW.has(input.reviewStatus)) || exec === 'held') return 'awaiting'
  if (input.reviewStatus === 'approved' || (exec !== null && ON_ITS_WAY.has(exec))) return 'scheduled'
  return 'awaiting'
}

// ─── The pure merge ──────────────────────────────────────────────────────────────────────────────

export interface BuildCalendarEntriesInput {
  items: readonly CalendarPlanItemRow[]
  posts: readonly CalendarPostRow[]
  outputs: ReadonlyMap<string, CalendarOutputRow>
  /** Pieces that belong to a plan item OUTSIDE the window: their posts are that item's, not new entries. */
  plannedElsewhere?: ReadonlySet<string>
  /** Shown on a plan item whose piece has no post yet (the routine's first platform). */
  defaultPlatform?: string | null
}

/**
 * PURE. Plan items (already reduced to effective picks, `cancelled` dropped by the caller or here) plus
 * posts → sorted calendar entries. Posts are deduped per (piece, platform): a `completed` post beats a
 * `failed` one, and otherwise the latest wins.
 */
export function buildCalendarEntries(input: BuildCalendarEntriesInput): ClientCalendarEntry[] {
  const postsByPiece = new Map<string, Map<string, CalendarPostRow>>()
  for (const post of input.posts) {
    if (!post.content_output_id) continue
    if (post.status !== 'completed' && post.status !== 'failed') continue
    const platform = post.platform ?? ''
    const byPlatform = postsByPiece.get(post.content_output_id) ?? new Map<string, CalendarPostRow>()
    const current = byPlatform.get(platform)
    if (!current || preferPost(post, current)) byPlatform.set(platform, post)
    postsByPiece.set(post.content_output_id, byPlatform)
  }

  const entries: ClientCalendarEntry[] = []
  const covered = new Set<string>()

  for (const item of input.items) {
    if (item.execution_status === 'cancelled' || !item.slot_at) continue
    const outputId = item.content_output_id
    const output = outputId ? input.outputs.get(outputId) ?? null : null
    // ENG-1234 — the piece the slot posted: its video carousel, when that replaced the carousel.
    const postedId = item.posted_piece || outputId
    const piecePosts = postedId ? [...(postsByPiece.get(postedId)?.values() ?? [])] : []
    if (outputId) covered.add(outputId)
    if (postedId) covered.add(postedId)

    const completed = piecePosts.find((post) => post.status === 'completed') ?? null
    const latest = latestPost(piecePosts)
    const status = clientStatusFor({
      executionStatus: item.execution_status,
      contentOutputId: outputId,
      reviewStatus: output?.review_status ?? null,
      postStatus: completed ? 'completed' : latest?.status ?? null,
    })
    const shownPost = completed ?? latest
    entries.push({
      key: `item:${item.id}`,
      contentOutputId: outputId,
      at: item.slot_at,
      status,
      title: nonEmpty(item.headline) ?? outputTitle(output),
      thumbnailUrl: outputThumbnail(output),
      platform: shownPost?.platform ?? input.defaultPlatform ?? null,
      postUrl: status === 'published' ? nonEmpty(completed?.url) ?? nonEmpty(item.published_url) : null,
    })
  }

  for (const [outputId, byPlatform] of postsByPiece) {
    if (covered.has(outputId) || input.plannedElsewhere?.has(outputId)) continue
    const output = input.outputs.get(outputId) ?? null
    for (const post of byPlatform.values()) {
      if (!post.updated_at) continue
      const published = post.status === 'completed'
      entries.push({
        key: `post:${outputId}:${post.platform ?? ''}`,
        contentOutputId: outputId,
        at: post.updated_at,
        status: published ? 'published' : 'failed',
        title: outputTitle(output),
        thumbnailUrl: outputThumbnail(output),
        platform: post.platform ?? null,
        postUrl: published ? nonEmpty(post.url) : null,
      })
    }
  }

  return entries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.key.localeCompare(b.key))
}

function preferPost(candidate: CalendarPostRow, current: CalendarPostRow): boolean {
  if (candidate.status !== current.status) return candidate.status === 'completed'
  return (Date.parse(candidate.updated_at ?? '') || 0) > (Date.parse(current.updated_at ?? '') || 0)
}

function latestPost(posts: readonly CalendarPostRow[]): CalendarPostRow | null {
  let latest: CalendarPostRow | null = null
  for (const post of posts) {
    if (!latest || (Date.parse(post.updated_at ?? '') || 0) > (Date.parse(latest.updated_at ?? '') || 0)) latest = post
  }
  return latest
}

function nonEmpty(value: string | null | undefined): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/** A piece with no plan headline: the carousel's cover line, else a plain "Post". */
function outputTitle(output: CalendarOutputRow | null): string {
  return (output && carouselCoverHeadline(output.carousel_copy)) ?? 'Post'
}

function outputThumbnail(output: CalendarOutputRow | null): string | null {
  if (!output) return null
  return resolveFeedThumbnailUrl({
    generatedImageUrls: output.generated_image_urls,
    heroImage: output.hero_image,
    content: { kind: output.content_kind ?? null, thumbnail_url: output.content_thumbnail_url ?? null },
  })
}

/** `13:00:00` → `13:00`. Anything unreadable is dropped rather than shown. */
export function formatSlotTime(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim())
  if (!match) return null
  const hours = Number(match[1])
  if (hours > 23) return null
  return `${String(hours).padStart(2, '0')}:${match[2]}`
}

// ─── The loader ──────────────────────────────────────────────────────────────────────────────────

/** A table that is not there yet (migration not applied) reads as empty, not as a 500. */
function isMissingTable(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205'
}

function chunk<T>(values: readonly T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < values.length; i += size) chunks.push(values.slice(i, i + size))
  return chunks
}

/**
 * Read and merge one window of a workspace's calendar. `client` is the service client handed out by
 * `resolveWorkspaceActor`, so EVERY read here carries the workspace filter itself.
 *
 * Throws on a store failure (the route answers 500). A missing plan or routine table degrades to empty.
 */
export async function loadClientCalendar(
  client: SupabaseClient,
  workspaceId: string,
  fromIso: string,
  toIso: string,
): Promise<ClientCalendarResponse> {
  const [itemsRead, postsRead, routineRead] = await Promise.all([
    client
      .from('daily_plan_items')
      .select(PLAN_ITEM_COLUMNS)
      .eq('client_workspace_id', workspaceId)
      .in('kind', ['pick', 'backup'])
      .gte('slot_at', fromIso)
      .lt('slot_at', toIso)
      .order('slot_at', { ascending: true })
      .limit(CLIENT_CALENDAR_ROW_LIMIT),
    client
      .from('content_output_posts')
      .select(POST_COLUMNS)
      .eq('content_outputs.client_workspace_id', workspaceId)
      .in('status', ['completed', 'failed'])
      .gte('updated_at', fromIso)
      .lt('updated_at', toIso)
      .order('updated_at', { ascending: false })
      .limit(CLIENT_CALENDAR_ROW_LIMIT),
    client
      .from('editorial_routines')
      .select('timezone, slot_times, paused_at, status, platforms')
      .eq('client_workspace_id', workspaceId)
      .maybeSingle(),
  ])

  if (itemsRead.error && !isMissingTable(itemsRead.error)) {
    throw new Error(`daily_plan_items read failed: ${itemsRead.error.message}`)
  }
  if (postsRead.error) throw new Error(`content_output_posts read failed: ${postsRead.error.message}`)
  if (routineRead.error && !isMissingTable(routineRead.error)) {
    throw new Error(`editorial_routines read failed: ${routineRead.error.message}`)
  }

  const rawItems = (itemsRead.error ? [] : (itemsRead.data ?? [])) as CalendarPlanItemRow[]
  const posts = (postsRead.data ?? []) as unknown as CalendarPostRow[]
  // The shared helper is typed on the full row but reads only `kind`, `decision`,
  // `swapped_from_item_id` and `position`, all of which are selected.
  const items = (effectivePicksFromItems(rawItems as unknown as DailyPlanItemRow[]) as unknown as CalendarPlanItemRow[])
    .filter((item) => item.execution_status !== 'cancelled')

  const itemOutputIds = new Set(items.flatMap((item) => [item.content_output_id, item.posted_piece ?? null]).filter((id): id is string => !!id))
  const orphanPostIds = [
    ...new Set(
      posts
        .map((post) => post.content_output_id)
        .filter((id): id is string => !!id && !itemOutputIds.has(id)),
    ),
  ]

  const [outputs, plannedElsewhere] = await Promise.all([
    readOutputs(client, workspaceId, [...new Set([...itemOutputIds, ...orphanPostIds])]),
    readPlannedElsewhere(client, workspaceId, orphanPostIds),
  ])

  const routine = routineRead.error ? null : (routineRead.data as RoutineProjection | null)
  const defaultPlatform = Array.isArray(routine?.platforms) ? routine.platforms[0] ?? null : null

  // ENG-588 — thumbnails go out signed for an hour (`A47` / `hero-images`, and ENG-1149's `ai_videos`
  // poster of a clip reel), after the route's workspace check. Nothing signed is stored.
  const entries = buildCalendarEntries({ items, posts, outputs, plannedElsewhere, defaultPlatform })
  const signedPosters = await signContentVideoUrls(client, [...outputs.values()].map((output) => ({
    url: outputThumbnail(output),
    outputId: output.id,
    runId: output.run_id,
  })))
  for (const entry of entries) entry.thumbnailUrl = signedOr(signedPosters, entry.thumbnailUrl)

  return {
    range: { from: fromIso, to: toIso },
    postingTimes: postingTimesFrom(routine),
    entries: await signDisplayLinks(client, entries, {
      runIds: [
        ...[...outputs.values()].map((output) => output.run_id),
        // A video carousel's slides sit in its carousel's run.
        ...await videoCarouselSourceRunIds(client, workspaceId, [...outputs.values()].map((output) => output.video_carousel_of)),
      ],
    }),
    truncated: rawItems.length >= CLIENT_CALENDAR_ROW_LIMIT || posts.length >= CLIENT_CALENDAR_ROW_LIMIT,
  }
}

interface RoutineProjection {
  timezone: string | null
  slot_times: string[] | null
  paused_at: string | null
  status: string | null
  platforms: string[] | null
}

function postingTimesFrom(routine: RoutineProjection | null): ClientCalendarPostingTimes | null {
  if (!routine || routine.status === 'archived') return null
  const slotTimes = (Array.isArray(routine.slot_times) ? routine.slot_times : [])
    .map(formatSlotTime)
    .filter((time): time is string => time !== null)
    .sort()
  return {
    timezone: resolveRoutineTimezone({ timezone: routine.timezone }).timezone,
    slotTimes,
    paused: routine.paused_at !== null || routine.status === 'paused',
  }
}

async function readOutputs(
  client: SupabaseClient,
  workspaceId: string,
  ids: readonly string[],
): Promise<Map<string, CalendarOutputRow>> {
  const outputs = new Map<string, CalendarOutputRow>()
  for (const ids100 of chunk(ids, ID_CHUNK)) {
    const { data, error } = await client
      .from('content_outputs')
      .select(OUTPUT_COLUMNS)
      .in('id', ids100)
      .eq('client_workspace_id', workspaceId)
    if (error) throw new Error(`content_outputs read failed: ${error.message}`)
    for (const row of (data ?? []) as unknown as CalendarOutputRow[]) outputs.set(row.id, row)
  }
  return outputs
}

/**
 * Pieces among `ids` that a plan item OUTSIDE the window owns. A Sunday-night slot whose post settled on
 * Monday is last week's entry; without this it would show twice, once in each week.
 */
async function readPlannedElsewhere(
  client: SupabaseClient,
  workspaceId: string,
  ids: readonly string[],
): Promise<Set<string>> {
  const planned = new Set<string>()
  for (const ids100 of chunk(ids, ID_CHUNK)) {
    const { data, error } = await client
      .from('daily_plan_items')
      .select('content_output_id')
      .eq('client_workspace_id', workspaceId)
      .in('content_output_id', ids100)
      .limit(ID_CHUNK * 2)
    if (error) {
      if (isMissingTable(error)) return planned
      throw new Error(`daily_plan_items read failed: ${error.message}`)
    }
    for (const row of (data ?? []) as { content_output_id: string | null }[]) {
      if (row.content_output_id) planned.add(row.content_output_id)
    }
    // ENG-1234 — a video carousel an item outside the window posted in its carousel's place.
    const { data: replaced, error: replacedError } = await client
      .from('daily_plan_items')
      .select('posted_piece:material->>posted_piece')
      .eq('client_workspace_id', workspaceId)
      .in('material->>posted_piece', ids100)
      .limit(ID_CHUNK * 2)
    if (replacedError && !isMissingTable(replacedError)) throw new Error(`daily_plan_items read failed: ${replacedError.message}`)
    for (const row of (replaced ?? []) as { posted_piece: string | null }[]) {
      if (row.posted_piece) planned.add(row.posted_piece)
    }
  }
  return planned
}
