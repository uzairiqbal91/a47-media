/**
 * Supabase reads and writes for post_it. Business rules stay in post-it-policy.ts.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { carouselCanvasMatchesFeedFrame } from '@/lib/content/carousel-render-contract'
import { readCarouselQaFromCarouselCopy } from '@/lib/content/carousel-qa-snapshot'
import { AI_PERSON_LIKENESS_CODE } from '@/lib/content/no-photo-picture-subject'
import { HELD_REASONS } from '@/lib/editorial/types'
import { NAMED_PERSON_PAGE_PORTRAIT, NAMED_PERSON_PORTRAIT, PERSON_NAMED_BY_SHORT_NAME } from '@/lib/content/carousel-subject-requirement'
import { brandImageGenerationId, isMadeVideoKind } from '@/lib/content/agent-media-kinds'
import { adPostCaptions, mirroredAdGenerationId, saveAdPostCaption } from '@/lib/social/ad-post-caption'
import { loadCaptionRules, POST_IT_CAPTION_OLD_VERSION, POST_IT_CAPTION_POSTED, POST_IT_CAPTION_REJECTED, POST_IT_CAPTION_UNAVAILABLE } from '@/lib/mcp/post-it-caption'
import { saveCarouselCaption } from '@/lib/content/save-carousel-caption'
import { withSlideshowCarouselCaption } from '@/lib/clip-reel/slideshow-caption'
import { onContentEdited } from '@/lib/compliance/gate'
import { extractCaption } from '@/lib/social/publish-headless'
import type { ContentOutputDetails } from '@/types/content-output'
import { resolveAutomationTimezone } from '@/lib/automation/manage'
import { PostItSetupError, type ApprovalRecord, type CaptionSave, type ChannelAccount, type ClaimResult, type DayStats, type PostItStore, type ReadyPost, type ReadyQueue } from '@/lib/mcp/post-it'
import {
  isExpiringProviderHost,
  mediaFromOutput,
  postItContentVersion,
  postItRenderKey,
  postItAttemptStatus,
  postItOutcomeChanged,
  postItOutcomeLine,
  providerLinkExpired,
  readyQueueSummary,
  POST_IT_NOT_CONFIRMED,
  POST_IT_READY_SHOW,
  POST_IT_REPLACED,
  scoreFromCheckPayload,
  adCheckReading,
  newerAdCheck,
  type AdCheckReading,
  settleVendorPost,
  zonedDayStartIso,
  type PostItKind,
  type PostItSettle,
} from '@/lib/mcp/post-it-policy'
import { handOffOwnedVideo } from '@/lib/storage/kick-owned-video'
import { reuploadRetryOpen } from '@/lib/storage/reupload-claim'
import { namesForeignObject } from '@/lib/storage/owned-media-url'

const MISSING = new Set(['42P01', '42883', 'PGRST202', 'PGRST205', 'PGRST204'])
const WAITING = ['draft', 'pending_review']
const COUNTED = new Set(['queued', 'uploading', 'completed'])
const PAGE = 200
const ID_CHUNK = 80

type ApprovalRow = {
  id: string
  publisher_id: string
  workspace_id: string
  target_kind: PostItKind
  target_id: string
  content_version: string
  account_id: string
  handle: string
  expires_at: string
  created_at?: string | null
  consumed_at: string | null
  attempt_status: ApprovalRecord['attemptStatus']
  result_text: string | null
  live_url: string | null
}

function missingTable(error: { code?: string } | null): boolean {
  return Boolean(error?.code && MISSING.has(error.code))
}

function assertTable(error: { code?: string; message?: string } | null): void {
  if (!error) return
  if (missingTable(error)) throw new PostItSetupError()
  throw new Error(error.message ?? 'post_it read failed')
}

function claimFromRpc(data: unknown): ClaimResult {
  const payload = data && typeof data === 'object' ? data as Record<string, unknown> : {}
  const outcome = payload.outcome
  if (outcome === 'claimed' || outcome === 'consumed') {
    const record = fromRow(payload.row as ApprovalRow)
    if (outcome === 'claimed') {
      const postedToday = typeof payload.count === 'number' ? payload.count : Number(payload.count ?? 0)
      return { outcome: 'claimed', record, postedToday: Number.isFinite(postedToday) ? postedToday : 0 }
    }
    return { outcome: 'consumed', record }
  }
  if (outcome === 'capped') {
    const count = typeof payload.count === 'number' ? payload.count : Number(payload.count ?? 0)
    const cap = typeof payload.cap === 'number' ? payload.cap : Number(payload.cap ?? 0)
    return { outcome: 'capped', count, cap }
  }
  if (outcome === 'gap' && typeof payload.last_at === 'string') {
    return { outcome: 'gap', lastAt: payload.last_at }
  }
  if (outcome === 'voided') return { outcome: 'voided' }
  return { outcome: 'lost' }
}

function fromRow(row: ApprovalRow): ApprovalRecord {
  return {
    id: row.id,
    publisherId: row.publisher_id,
    workspaceId: row.workspace_id,
    targetKind: row.target_kind,
    targetId: row.target_id,
    contentVersion: row.content_version,
    accountId: row.account_id,
    handle: row.handle,
    expiresAt: row.expires_at,
    createdAt: typeof row.created_at === 'string' ? row.created_at : '',
    consumedAt: row.consumed_at,
    attemptStatus: row.attempt_status,
    resultText: row.result_text,
    liveUrl: row.live_url,
  }
}

type DraftScan = { posts: ReadyPost[]; pending: number; skipped: number; busy: number; blocked?: number }

/**
 * ENG-2226 (Andre, 28 Nov): an ad whose latest automatic check failed claims agree ("50% off" on screen,
 * the full price said) is blocked until a person fixes it. It never shows as ready and post_it refuses it.
 */
export function claimsBlockedResult(result: unknown): boolean {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return false
  const failed = (result as { failed?: unknown }).failed
  return Array.isArray(failed) && failed.includes('claims')
}

/** ENG-2231 / ENG-2385 — which of the preview's person lines a piece's slide checks ask for. ENG-2509 — and words hard to read. */
export function postItPersonChecks(codes: readonly string[] | undefined): Pick<ReadyPost, 'personLikeness' | 'personPortrait' | 'personShortName' | 'personPagePortrait' | 'wordsHardToRead'> {
  return {
    ...(codes?.includes(HELD_REASONS.coverWordsHardToRead) || codes?.includes(HELD_REASONS.slideWordsHardToRead) ? { wordsHardToRead: true as const } : {}),
    ...(codes?.includes(AI_PERSON_LIKENESS_CODE) ? { personLikeness: true as const } : {}),
    ...(codes?.includes(NAMED_PERSON_PORTRAIT) ? { personPortrait: true as const } : {}),
    ...(codes?.includes(PERSON_NAMED_BY_SHORT_NAME) ? { personShortName: true as const } : {}),
    ...(codes?.includes(NAMED_PERSON_PAGE_PORTRAIT) ? { personPagePortrait: true as const } : {}),
  }
}

/** ENG-2466 — the AI score and check line an ad video shows, from its newest stored check. */
function adScore(reading: AdCheckReading | undefined): Pick<ReadyPost, 'aiScore' | 'aiCheckNote'> {
  if (!reading) return { aiScore: null }
  return { aiScore: reading.score, ...(reading.note ? { aiCheckNote: reading.note } : {}) }
}

/**
 * ENG-2466 — each ad's newest check, and (ENG-2226) the ads held for claims that disagree.
 * The result sits under `data` in both stores, so the old top-level read always found nothing:
 * - `ad_auto_checks`: one row per ORIGINAL ad. Every run is kept in `results`, each naming the file it read
 *   (`generationId`: the ad, or a remake on the row's `current_generation_id`), so each file gets its own
 *   check, and the claims hold is each file's own latest automatic run (a remake no longer decides it for the
 *   original, and a remake that failed claims is held too).
 * - `check_ad_quotes`: a person's check_ad run (`clip_id` is the ad's id; a `#reel` key is a Reel check, not
 *   this). It only advises, so a failed read of it is logged and is no check. A failed `ad_auto_checks` read
 *   still throws: the claims hold cannot be skipped.
 */
async function adChecks(service: SupabaseClient, ids: string[]): Promise<{ readings: Map<string, AdCheckReading>; blockedIds: Set<string> }> {
  const readings = new Map<string, AdCheckReading>()
  const latestAuto = new Map<string, { at: number; blocked: boolean }>()
  const keep = (id: string, reading: AdCheckReading | null) => {
    const newer = newerAdCheck(readings.get(id), reading)
    if (newer) readings.set(id, newer)
  }
  const wanted = new Set(ids)
  for (let index = 0; index < ids.length; index += ID_CHUNK) {
    const chunk = ids.slice(index, index + ID_CHUNK)
    const [originals, remade, manual] = await Promise.all([
      service.from('ad_auto_checks').select('generation_id, current_generation_id, result, results').in('generation_id', chunk),
      service.from('ad_auto_checks').select('generation_id, current_generation_id, result, results').in('current_generation_id', chunk),
      service.from('check_ad_quotes').select('clip_id, clip_path, result_text, created_at')
        .in('clip_id', chunk).eq('clip_kind', 'media').eq('state', 'done'),
    ])
    for (const read of [originals, remade]) {
      if (read.error && !missingTable(read.error)) throw new Error(read.error.message)
    }
    if (manual.error && !missingTable(manual.error)) console.error('[post-it] check_ad results read failed', manual.error.message)
    for (const row of [...(originals.data ?? []), ...(remade.data ?? [])]) {
      const item = row as { generation_id?: string; result?: unknown; results?: unknown }
      if (!item.generation_id) continue
      // Oldest first, the row's latest result last, so a later run wins a tie.
      const runs = [...(Array.isArray(item.results) ? item.results : []), item.result]
      for (const run of runs) {
        const stored = run as { generationId?: unknown; checkedAt?: unknown } | null
        if (!stored || typeof stored !== 'object') continue
        const file = typeof stored.generationId === 'string' ? stored.generationId : item.generation_id
        if (!wanted.has(file)) continue
        const reading = adCheckReading(stored, stored.checkedAt)
        keep(file, reading)
        const at = reading?.checkedAt ?? 0
        const before = latestAuto.get(file)
        if (!before || at >= before.at) latestAuto.set(file, { at, blocked: claimsBlockedResult(stored) })
      }
    }
    if (!manual.error) {
      for (const row of manual.data ?? []) {
        const item = row as { clip_id?: string; clip_path?: unknown; result_text?: unknown; created_at?: unknown }
        if (!item.clip_id || !wanted.has(item.clip_id)) continue
        if (typeof item.clip_path === 'string' && item.clip_path.endsWith('#reel')) continue
        keep(item.clip_id, adCheckReading(item.result_text, item.created_at))
      }
    }
  }
  const blockedIds = new Set([...latestAuto].filter(([, latest]) => latest.blocked).map(([id]) => id))
  return { readings, blockedIds }
}

export function createPostItStore(service: SupabaseClient): PostItStore {
  async function brandName(workspaceId: string): Promise<string> {
    const { data, error } = await service.from('client_workspaces').select('name').eq('id', workspaceId).maybeSingle()
    if (error) throw new Error(error.message)
    const name = (data as { name?: string } | null)?.name?.trim()
    return name || 'This brand'
  }

  async function skippedKeys(workspaceId: string): Promise<Set<string>> {
    const { data, error } = await service
      .from('post_it_skips')
      .select('target_kind, target_id')
      .eq('workspace_id', workspaceId)
    assertTable(error)
    const keys = new Set<string>()
    for (const row of data ?? []) {
      const item = row as { target_kind?: string; target_id?: string }
      if (item.target_kind && item.target_id) keys.add(`${item.target_kind}:${item.target_id}`)
    }
    return keys
  }

  async function instagramBusy(ids: string[], table: 'content_output_posts' | 'creator_video_social_posts', idColumn: string): Promise<Set<string>> {
    const busy = new Set<string>()
    for (let index = 0; index < ids.length; index += ID_CHUNK) {
      const chunk = ids.slice(index, index + ID_CHUNK)
      const { data, error } = await service
        .from(table)
        .select(`${idColumn}, status`)
        .in(idColumn, chunk)
        .eq('platform', 'instagram')
      if (error) throw new Error(error.message)
      for (const row of data ?? []) {
        const item = row as unknown as { status?: string }
        const id = (row as unknown as Record<string, unknown>)[idColumn]
        if (typeof id === 'string' && item.status && COUNTED.has(item.status)) busy.add(id)
      }
    }
    return busy
  }

  async function collectIds(
    page: (from: number, to: number) => PromiseLike<{ data: { id?: string }[] | null; error: { message?: string } | null }>,
  ): Promise<string[]> {
    const ids: string[] = []
    let from = 0
    for (;;) {
      const { data, error } = await page(from, from + PAGE - 1)
      if (error) throw new Error(error.message)
      const rows = data ?? []
      for (const row of rows) if (row.id) ids.push(row.id)
      if (rows.length < PAGE) return ids
      from += PAGE
    }
  }

  async function automationRunIds(workspaceId: string): Promise<string[]> {
    const taskIds = await collectIds((from, to) => service
      .from('agent_tasks')
      .select('id')
      .eq('workspace_id', workspaceId)
      .eq('trigger_type', 'automation')
      .order('created_at', { ascending: false })
      .range(from, to))
    const linked = await collectIds((from, to) => service
      .from('runs')
      .select('id')
      .eq('client_workspace_id', workspaceId)
      .not('automation_id', 'is', null)
      .order('created_at', { ascending: false })
      .range(from, to))
    const runIds = new Set<string>(linked)
    for (let index = 0; index < taskIds.length; index += 40) {
      const chunk = taskIds.slice(index, index + 40)
      const stamped = await collectIds((from, to) => service
        .from('runs')
        .select('id')
        .eq('client_workspace_id', workspaceId)
        .in('metadata->>agent_task_id', chunk)
        .order('created_at', { ascending: false })
        .range(from, to))
      for (const id of stamped) runIds.add(id)
    }
    return [...runIds]
  }

  async function outputRows(workspaceId: string, runIds: string[]): Promise<Array<Record<string, unknown>>> {
    const rows: Array<Record<string, unknown>> = []
    for (let index = 0; index < runIds.length; index += 30) {
      const chunk = runIds.slice(index, index + 30)
      let from = 0
      for (;;) {
        const { data, error } = await service
          .from('content_outputs')
          .select('id, created_at, review_status, content, carousel_copy, generated_image_urls, video_url, hero_image, guideline_verdict')
          .eq('client_workspace_id', workspaceId)
          .eq('is_current', true)
          .in('run_id', chunk)
          .in('review_status', WAITING)
          .order('created_at', { ascending: false })
          .range(from, from + PAGE - 1)
        if (error) throw new Error(error.message)
        const page = (data ?? []) as Array<Record<string, unknown>>
        rows.push(...page)
        if (page.length < PAGE) break
        from += PAGE
      }
    }
    return rows
  }

  async function renderKeysFor(outputIds: string[]): Promise<Map<string, string>> {
    const grouped = new Map<string, Array<{ id: string; status: string }>>()
    for (let index = 0; index < outputIds.length; index += ID_CHUNK) {
      const chunk = outputIds.slice(index, index + ID_CHUNK)
      const { data, error } = await service
        .from('content_render_variants')
        .select('id, content_output_id, status')
        .in('content_output_id', chunk)
      if (error) throw new Error(error.message)
      for (const row of data ?? []) {
        const item = row as { id?: unknown; content_output_id?: unknown; status?: unknown }
        if (typeof item.id !== 'string' || typeof item.content_output_id !== 'string') continue
        const list = grouped.get(item.content_output_id) ?? []
        list.push({ id: item.id, status: typeof item.status === 'string' ? item.status : '' })
        grouped.set(item.content_output_id, list)
      }
    }
    return new Map([...grouped].map(([id, variants]) => [id, postItRenderKey(variants)]))
  }

  async function feedFramesFor(outputIds: string[]): Promise<Map<string, boolean>> {
    const frames = new Map<string, boolean>()
    for (let index = 0; index < outputIds.length; index += ID_CHUNK) {
      const chunk = outputIds.slice(index, index + ID_CHUNK)
      const { data, error } = await service
        .from('content_render_variants')
        .select('content_output_id, is_selected, render_metadata, created_at')
        .eq('is_selected', true)
        .in('content_output_id', chunk)
      if (error) throw new Error(error.message)
      const newest = new Map<string, string>()
      for (const row of data ?? []) {
        const item = row as {
          content_output_id?: unknown
          render_metadata?: unknown
          created_at?: unknown
        }
        if (typeof item.content_output_id !== 'string') continue
        const createdAt = typeof item.created_at === 'string' ? item.created_at : ''
        const seen = newest.get(item.content_output_id)
        if (seen !== undefined && seen > createdAt) continue
        newest.set(item.content_output_id, createdAt)
        const meta = item.render_metadata && typeof item.render_metadata === 'object'
          ? item.render_metadata as { width?: unknown; height?: unknown }
          : null
        const width = typeof meta?.width === 'number' ? meta.width : Number.NaN
        const height = typeof meta?.height === 'number' ? meta.height : Number.NaN
        frames.set(
          item.content_output_id,
          Number.isInteger(width) && Number.isInteger(height) && carouselCanvasMatchesFeedFrame(width, height),
        )
      }
    }
    return frames
  }

  async function automationPosts(workspaceId: string, name: string, skip: Set<string>): Promise<DraftScan> {
    const runIds = await automationRunIds(workspaceId)
    if (runIds.length === 0) return { posts: [], pending: 0, skipped: 0, busy: 0 }
    const rows = await outputRows(workspaceId, runIds)
    const busyIds = await instagramBusy(rows.map((row) => String(row.id)), 'content_output_posts', 'content_output_id')
    const outputIds = rows.map((row) => String(row.id))
    const renderKeys = await renderKeysFor(outputIds)
    const feedFrames = await feedFramesFor(outputIds)
    const mirrored = await mirroredCaptions(rows)
    const posts: ReadyPost[] = []
    let pending = 0
    let skipped = 0
    let busy = 0
    for (const row of rows) {
      if (row.review_status === 'pending_review') pending += 1
      const id = String(row.id)
      if (skip.has(`content_output:${id}`)) {
        skipped += 1
        continue
      }
      if (busyIds.has(id)) {
        busy += 1
        continue
      }
      const media = mediaFromOutput({
        generatedImageUrls: row.generated_image_urls,
        videoUrl: row.video_url,
        heroImage: row.hero_image,
      })
      const source = mirroredAdGenerationId(row.content)
      // ENG-2213 review — read the caption exactly as publishContentOutputHeadless will post it
      // (content.text first, creator credits included; a headline-only slideshow gets its carousel's).
      // A piece that mirrors an ad posts with that ad's caption instead.
      const caption = source
        ? (mirrored.get(source) ?? '')
        : extractCaption(await withSlideshowCarouselCaption(service, {
          content: row.content,
          carousel_copy: row.carousel_copy,
          client_workspace_id: workspaceId,
        } as ContentOutputDetails & { client_workspace_id: string }))
      const renderKey = renderKeys.get(id) ?? ''
      posts.push({
        id,
        kind: 'content_output',
        brandName: name,
        caption,
        mediaUrls: media.urls,
        mediaKind: media.kind,
        aiScore: scoreFromCheckPayload(row.guideline_verdict),
        createdAt: typeof row.created_at === 'string' ? row.created_at : new Date(0).toISOString(),
        renderKey,
        ...(source ? { captionFromAd: true } : {}),
        ...(feedFrames.get(id) === true ? { picturesAlreadyFeedFrame: true } : {}),
        // ENG-2231 / ENG-2385 — an AI likeness of a real person, or a portrait on an event slide: the preview says so before anyone says yes.
        ...postItPersonChecks(readCarouselQaFromCarouselCopy(row.carousel_copy)?.reasonCodes),
        version: postItContentVersion({
          kind: 'content_output',
          id,
          caption,
          mediaUrls: media.urls,
          renderKey,
        }),
      })
    }
    return { posts, pending, skipped, busy }
  }

  /**
   * ENG-2202 — a chat picture filed under the brand waits here as its piece (brand-image-piece.ts),
   * until it is posted, with the caption saved on it (or none). Posted like any piece, by the publisher.
   */
  async function brandImagePosts(workspaceId: string, name: string, skip: Set<string>): Promise<DraftScan> {
    const rows: Array<Record<string, unknown>> = []
    let from = 0
    for (;;) {
      const { data, error } = await service
        .from('content_outputs')
        .select('id, created_at, review_status, content, generated_image_urls, guideline_verdict')
        .eq('client_workspace_id', workspaceId)
        .eq('is_current', true)
        .eq('content->>kind', 'agent_media')
        .eq('content->>source_table', 'ai_image_generations')
        .in('review_status', WAITING)
        .order('created_at', { ascending: false })
        .range(from, from + PAGE - 1)
      if (error) throw new Error(error.message)
      const page = (data ?? []) as Array<Record<string, unknown>>
      rows.push(...page)
      if (page.length < PAGE) break
      from += PAGE
    }
    const busyIds = await instagramBusy(rows.map((row) => String(row.id)), 'content_output_posts', 'content_output_id')
    const posts: ReadyPost[] = []
    let skipped = 0
    let busy = 0
    for (const row of rows) {
      const id = String(row.id)
      if (!brandImageGenerationId(row.content)) continue
      if (skip.has(`content_output:${id}`)) {
        skipped += 1
        continue
      }
      if (busyIds.has(id)) {
        busy += 1
        continue
      }
      const media = mediaFromOutput({ generatedImageUrls: row.generated_image_urls })
      // The words publishContentOutputHeadless posts for this piece: its saved caption (content.text).
      const caption = extractCaption({ content: row.content } as ContentOutputDetails)
      posts.push({
        id,
        kind: 'content_output',
        brandName: name,
        caption,
        mediaUrls: media.urls,
        mediaKind: 'image',
        aiScore: scoreFromCheckPayload(row.guideline_verdict),
        createdAt: typeof row.created_at === 'string' ? row.created_at : new Date(0).toISOString(),
        renderKey: '',
        version: postItContentVersion({ kind: 'content_output', id, caption, mediaUrls: media.urls, renderKey: '' }),
      })
    }
    return { posts, pending: 0, skipped, busy }
  }

  /** Automation drafts and (ENG-2202) brand pictures: both are pieces, posted the same way. */
  async function piecePosts(workspaceId: string, name: string, skip: Set<string>): Promise<DraftScan> {
    const [drafts, pictures] = await Promise.all([
      automationPosts(workspaceId, name, skip),
      brandImagePosts(workspaceId, name, skip),
    ])
    const seen = new Set(drafts.posts.map((post) => post.id))
    return {
      posts: [...drafts.posts, ...pictures.posts.filter((post) => !seen.has(post.id))],
      pending: drafts.pending,
      skipped: drafts.skipped + pictures.skipped,
      busy: drafts.busy + pictures.busy,
    }
  }

  async function adPosts(workspaceId: string, name: string, skip: Set<string>): Promise<DraftScan> {
    const rows: Array<Record<string, unknown>> = []
    let from = 0
    for (;;) {
      const { data, error } = await service
        .from('ai_video_generations')
        .select('id, publisher_id, created_at, video_url, provider_video_url, options, reupload_status, completed_at')
        .eq('client_workspace_id', workspaceId)
        .eq('status', 'completed')
        .order('created_at', { ascending: false })
        .range(from, from + PAGE - 1)
      if (error) throw new Error(error.message)
      const page = (data ?? []) as Array<Record<string, unknown>>
      rows.push(...page)
      if (page.length < PAGE) break
      from += PAGE
    }
    const ids = rows.map((row) => String(row.id))
    const busy = await instagramBusy(ids, 'creator_video_social_posts', 'generation_id')
    const { readings, blockedIds } = await adChecks(service, ids)
    const captions = await adPostCaptions(service, rows.map((row) => ({ id: String(row.id), options: row.options })))
    const posts: ReadyPost[] = []
    let skipped = 0
    let held = 0
    let blocked = 0
    for (const row of rows) {
      const id = String(row.id)
      if (skip.has(`ad_video:${id}`)) {
        skipped += 1
        continue
      }
      if (blockedIds.has(id)) {
        blocked += 1
        continue
      }
      if (busy.has(id)) {
        held += 1
        continue
      }
      const providerUrl = typeof row.provider_video_url === 'string' ? row.provider_video_url.trim() : ''
      const videoUrl = typeof row.video_url === 'string' ? row.video_url.trim() : ''
      const source = videoUrl || providerUrl
      const completedAt = typeof row.completed_at === 'string' ? row.completed_at : null
      if (
        row.reupload_status === 'pending'
        && source
        && isExpiringProviderHost(source)
        && !providerLinkExpired(source)
        && reuploadRetryOpen(completedAt)
      ) {
        void handOffOwnedVideo(id)
      }
      // ENG-2367: the row's address is its maker's to edit; a file of somebody else is never posted.
      const foreign = typeof row.publisher_id === 'string' && namesForeignObject(source, row.publisher_id)
      const mediaUrls = source && !foreign ? [source] : []
      const caption = captions.get(id) ?? ''
      posts.push({
        id,
        kind: 'ad_video',
        brandName: name,
        caption,
        mediaUrls,
        mediaKind: 'video',
        ...adScore(readings.get(id)),
        createdAt: typeof row.created_at === 'string' ? row.created_at : new Date(0).toISOString(),
        version: postItContentVersion({ kind: 'ad_video', id, caption, mediaUrls }),
      })
    }
    return { posts, pending: 0, skipped, busy: held, blocked }
  }

  async function writeOutcome(id: string, settled: PostItSettle, text: string): Promise<ApprovalRecord> {
    const status = postItAttemptStatus(settled)
    const { data, error } = await service
      .from('post_it_approvals')
      .update({
        attempt_status: status,
        result_text: text,
        live_url: settled.kind === 'live' ? settled.url : null,
      })
      .eq('id', id)
      .select('*')
      .single()
    assertTable(error)
    return fromRow(data as ApprovalRow)
  }

  /** ENG-2213 — a Mission Control piece that mirrors an ad video posts with that video's caption. */
  async function mirroredCaptions(rows: Array<Record<string, unknown>>): Promise<Map<string, string>> {
    const ids = [...new Set(rows.map((row) => mirroredAdGenerationId(row.content)).filter((id): id is string => Boolean(id)))]
    if (ids.length === 0) return new Map()
    const videos: Array<{ id: string; options: unknown }> = []
    for (let index = 0; index < ids.length; index += ID_CHUNK) {
      const { data, error } = await service
        .from('ai_video_generations')
        .select('id, options')
        .in('id', ids.slice(index, index + ID_CHUNK))
      if (error) throw new Error(error.message)
      for (const row of data ?? []) videos.push(row as { id: string; options: unknown })
    }
    return adPostCaptions(service, videos)
  }

  /**
   * ENG-2213 — where a caption from the chat is saved, so every post box opens with it. A piece that
   * mirrors an ad saves on that ad's post draft. A made video saves on `content.text`, the field
   * Mission Control and the publisher read. A carousel or single graphic saves on `carousel_copy.caption`
   * through `saveCarouselCaption` (ENG-2325), the same save as Mission Control's caption editor.
   */
  async function saveOutputCaption(workspaceId: string, post: ReadyPost, caption: string, actorUserId: string): Promise<CaptionSave> {
    const { data, error } = await service
      .from('content_outputs')
      .select('id, content, carousel_copy')
      .eq('id', post.id)
      .eq('client_workspace_id', workspaceId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) return 'unsupported'
    const row = data as { content?: unknown; carousel_copy?: unknown }
    const source = mirroredAdGenerationId(row.content)
    if (source) return (await saveAdPostCaption(service, source, caption, workspaceId)) ? 'saved' : 'unsupported'
    const content = row.content && typeof row.content === 'object' ? row.content as Record<string, unknown> : null
    // ENG-2202: a brand picture's caption is its piece's content.text too.
    if (!content || !(isMadeVideoKind(content.kind) || brandImageGenerationId(content))) {
      if (!row.carousel_copy || typeof row.carousel_copy !== 'object') return 'unsupported'
      const saved = await saveCarouselCaption(service, { workspaceId, contentOutputId: post.id, caption, expected: post.caption, actorUserId })
      switch (saved.status) {
        case 'saved':
        case 'unchanged':
          return 'saved'
        case 'stale':
          return 'changed'
        case 'refused':
          return { notSaved: `${saved.message} Nothing was saved or posted.` }
        case 'locked':
          return { notSaved: saved.reason === 'rejected' ? POST_IT_CAPTION_REJECTED : POST_IT_CAPTION_POSTED }
        case 'not_current':
          return { notSaved: POST_IT_CAPTION_OLD_VERSION }
        case 'unavailable':
          return { notSaved: POST_IT_CAPTION_UNAVAILABLE }
        case 'unsupported':
        case 'not_found':
          return 'unsupported'
      }
    }
    const readText = typeof content.text === 'string' ? content.text : null
    const next = { ...content, text: caption, ...(typeof content.caption === 'string' ? { caption } : {}) }
    let write = service.from('content_outputs').update({ content: next }).eq('id', post.id).eq('content->>kind', String(content.kind))
    // Only over the words that were read: a change in between is not overwritten.
    write = readText !== null ? write.eq('content->>text', readText) : write.is('content->>text', null)
    const { data: written, error: writeError } = await write.select('id')
    if (writeError) throw new Error(writeError.message)
    if ((written ?? []).length === 0) return 'unsupported'
    try {
      await onContentEdited(service, post.id, actorUserId)
    } catch (editError) {
      console.error('[post-it] compliance edit hook failed', editError instanceof Error ? editError.message : 'unknown')
    }
    return 'saved'
  }

  async function loadKind(workspaceId: string, postId: string, kind: PostItKind): Promise<ReadyPost | null> {
    const name = await brandName(workspaceId)
    const posts = kind === 'content_output'
      ? await piecePosts(workspaceId, name, await skippedKeys(workspaceId))
      : await adPosts(workspaceId, name, await skippedKeys(workspaceId))
    return posts.posts.find((post) => post.id === postId) ?? null
  }

  async function pendingReviewCount(workspaceId: string): Promise<number> {
    const { count, error } = await service
      .from('content_outputs')
      .select('id', { count: 'exact', head: true })
      .eq('client_workspace_id', workspaceId)
      .eq('is_current', true)
      .eq('review_status', 'pending_review')
    if (error) throw new Error(error.message)
    return count ?? 0
  }

  async function recallOutput(workspaceId: string, id: string): Promise<ReadyPost | null> {
    const { data, error } = await service
      .from('content_outputs')
      .select('id, created_at, content, carousel_copy, generated_image_urls, video_url, hero_image, guideline_verdict')
      .eq('id', id)
      .eq('client_workspace_id', workspaceId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) return null
    const row = data as Record<string, unknown>
    const name = await brandName(workspaceId)
    const media = mediaFromOutput({
      generatedImageUrls: row.generated_image_urls,
      videoUrl: row.video_url,
      heroImage: row.hero_image,
    })
    const source = mirroredAdGenerationId(row.content)
    const caption = source
      ? ((await adPostCaptions(service, [{ id: source, options: null }])).get(source) ?? '')
      : extractCaption(await withSlideshowCarouselCaption(service, {
        content: row.content,
        carousel_copy: row.carousel_copy,
        client_workspace_id: workspaceId,
      } as ContentOutputDetails & { client_workspace_id: string }))
    return {
      id,
      kind: 'content_output',
      brandName: name,
      caption,
      mediaUrls: media.urls,
      mediaKind: media.kind,
      aiScore: scoreFromCheckPayload(row.guideline_verdict),
      createdAt: typeof row.created_at === 'string' ? row.created_at : new Date(0).toISOString(),
      ...(source ? { captionFromAd: true as const } : {}),
      version: postItContentVersion({ kind: 'content_output', id, caption, mediaUrls: media.urls }),
    }
  }

  async function recallAd(workspaceId: string, id: string): Promise<ReadyPost | null> {
    const { data, error } = await service
      .from('ai_video_generations')
      .select('id, created_at, video_url, provider_video_url, options')
      .eq('id', id)
      .eq('client_workspace_id', workspaceId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) return null
    const row = data as Record<string, unknown>
    const name = await brandName(workspaceId)
    const providerUrl = typeof row.provider_video_url === 'string' ? row.provider_video_url.trim() : ''
    const videoUrl = typeof row.video_url === 'string' ? row.video_url.trim() : ''
    const source = videoUrl || providerUrl
    const captions = await adPostCaptions(service, [{ id, options: row.options }])
    const { readings } = await adChecks(service, [id])
    const caption = captions.get(id) ?? ''
    const mediaUrls = source ? [source] : []
    return {
      id,
      kind: 'ad_video',
      brandName: name,
      caption,
      mediaUrls,
      mediaKind: 'video',
      ...adScore(readings.get(id)),
      createdAt: typeof row.created_at === 'string' ? row.created_at : new Date(0).toISOString(),
      version: postItContentVersion({ kind: 'ad_video', id, caption, mediaUrls }),
    }
  }

  return {
    async channels(workspaceId) {
      const { data, error } = await service
        .from('social_connections')
        .select('platform, connected, platform_username, postforme_account_id')
        .eq('client_workspace_id', workspaceId)
      if (error) throw new Error(error.message)
      return (data ?? []).map((row) => {
        const item = row as { platform?: string; connected?: boolean; platform_username?: string | null; postforme_account_id?: string | null }
        return {
          platform: item.platform ?? '',
          handle: item.platform_username ?? null,
          connected: item.connected === true,
          accountId: item.postforme_account_id ?? null,
        } satisfies ChannelAccount
      }).filter((row) => row.platform)
    },
    async readyPosts(workspaceId): Promise<ReadyQueue> {
      const name = await brandName(workspaceId)
      const skip = await skippedKeys(workspaceId)
      const [drafts, ads, pendingReview] = await Promise.all([
        piecePosts(workspaceId, name, skip),
        adPosts(workspaceId, name, skip),
        pendingReviewCount(workspaceId),
      ])
      const qualifying = [...drafts.posts, ...ads.posts].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      const posts = qualifying.slice(0, POST_IT_READY_SHOW)
      return {
        posts,
        line: readyQueueSummary({
          shown: posts.length,
          pendingReview,
          automationPending: drafts.pending,
          skipped: drafts.skipped + ads.skipped,
          busy: drafts.busy + ads.busy,
          blocked: ads.blocked ?? 0,
          qualifying: qualifying.length,
        }),
      }
    },
    async captionRules(workspaceId) {
      return loadCaptionRules(service, workspaceId)
    },
    async saveCaption(workspaceId, post, caption, actorUserId) {
      if (post.kind === 'ad_video') return (await saveAdPostCaption(service, post.id, caption, workspaceId)) ? 'saved' : 'unsupported'
      return saveOutputCaption(workspaceId, post, caption, actorUserId)
    },
    async loadPost(workspaceId, postId) {
      return await loadKind(workspaceId, postId, 'content_output') ?? await loadKind(workspaceId, postId, 'ad_video')
    },
    async recallPost(record) {
      if (record.targetKind === 'content_output') return recallOutput(record.workspaceId, record.targetId)
      if (record.targetKind === 'ad_video') return recallAd(record.workspaceId, record.targetId)
      const _exhaustive: never = record.targetKind
      return _exhaustive
    },
    async dayStats(workspaceId, accountId, now) {
      const zone = await resolveAutomationTimezone(service, workspaceId, undefined)
      const start = zonedDayStartIso(now, zone.timezone)
      const { data, error } = await service.rpc('post_it_account_stats', {
        p_workspace_id: workspaceId,
        p_account_id: accountId,
        p_day_start: start,
      })
      assertTable(error)
      const payload = data as { count?: unknown; last_at?: unknown } | null
      const count = typeof payload?.count === 'number' ? payload.count : Number(payload?.count ?? 0)
      const stats: DayStats = {
        count: Number.isFinite(count) ? count : 0,
        lastAt: typeof payload?.last_at === 'string' ? payload.last_at : null,
      }
      return stats
    },
    async instagram(workspaceId) {
      const rows = (await this.channels(workspaceId)).filter((row) => row.platform === 'instagram' && row.connected && row.accountId)
      if (rows.length === 0) return 'missing'
      if (rows.length > 1) return 'many'
      const row = rows[0]
      if (!row?.accountId) return 'missing'
      return { accountId: row.accountId, handle: row.handle?.trim() || 'instagram' }
    },
    async createApproval(input) {
      const { data, error } = await service.rpc('create_post_it_approval', {
        p_publisher_id: input.publisherId,
        p_workspace_id: input.workspaceId,
        p_target_kind: input.post.kind,
        p_target_id: input.post.id,
        p_content_version: input.post.version,
        p_account_id: input.accountId,
        p_handle: input.handle,
        p_expires_at: input.expiresAt,
        p_replaced: POST_IT_REPLACED,
      })
      assertTable(error)
      if (!data || typeof data !== 'object') throw new Error('post_it approval was not saved')
      return fromRow(data as ApprovalRow)
    },
    async latestUnvoidedApproval(input) {
      const { data, error } = await service
        .from('post_it_approvals')
        .select('*')
        .eq('publisher_id', input.publisherId)
        .eq('workspace_id', input.workspaceId)
        .eq('target_kind', input.targetKind)
        .eq('target_id', input.targetId)
        .eq('content_version', input.contentVersion)
        .eq('account_id', input.accountId)
        .eq('platform', 'instagram')
        .or('attempt_status.is.null,attempt_status.neq.voided')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      assertTable(error)
      return data ? fromRow(data as ApprovalRow) : null
    },
    async textPreviewAgeMs(id) {
      const { data, error } = await service.rpc('post_it_text_preview_age_ms', { p_approval_id: id })
      assertTable(error)
      const age = typeof data === 'number' ? data : typeof data === 'string' ? Number(data) : Number.NaN
      return Number.isFinite(age) ? age : null
    },
    async readApproval(id) {
      const { data, error } = await service.from('post_it_approvals').select('*').eq('id', id).maybeSingle()
      assertTable(error)
      return data ? fromRow(data as ApprovalRow) : null
    },
    async claimApproval(id, expected, limits) {
      const zone = await resolveAutomationTimezone(service, expected.workspaceId, undefined)
      const dayStart = zonedDayStartIso(new Date(expected.now), zone.timezone)
      const { data, error } = await service.rpc('claim_post_it_approval', {
        p_approval_id: id,
        p_publisher_id: expected.publisherId,
        p_workspace_id: expected.workspaceId,
        p_target_kind: expected.targetKind,
        p_target_id: expected.targetId,
        p_content_version: expected.contentVersion,
        p_account_id: expected.accountId,
        p_now: new Date(expected.now).toISOString(),
        p_day_start: dayStart,
        p_cap: limits.cap,
        p_gap_ms: limits.gapMs,
        p_not_confirmed: POST_IT_NOT_CONFIRMED,
      })
      assertTable(error)
      return claimFromRpc(data)
    },
    async releaseApproval(id, text) {
      const { data, error } = await service
        .from('post_it_approvals')
        .update({
          consumed_at: null,
          attempt_status: 'failed',
          result_text: text,
          live_url: null,
        })
        .eq('id', id)
        .eq('attempt_status', 'not_confirmed')
        .not('consumed_at', 'is', null)
        .select('id')
      assertTable(error)
      return Array.isArray(data) && data.length > 0
    },
    saveOutcome: writeOutcome,
    async latestForPost(workspaceId, postId, publisherId) {
      const { data, error } = await service
        .from('post_it_approvals')
        .select('*')
        .eq('workspace_id', workspaceId)
        .eq('target_id', postId)
        .eq('publisher_id', publisherId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      assertTable(error)
      return data ? fromRow(data as ApprovalRow) : null
    },
    async refresh(record) {
      const settled = await readVendor(service, record)
      if (!settled || !postItOutcomeChanged(record, settled)) return record
      return writeOutcome(record.id, settled, postItOutcomeLine(settled))
    },
    async skip(input) {
      const { error } = await service.from('post_it_skips').upsert({
        workspace_id: input.workspaceId,
        target_kind: input.post.kind,
        target_id: input.post.id,
        reason: input.reason,
        skipped_by: input.publisherId,
      }, { onConflict: 'workspace_id,target_kind,target_id' })
      assertTable(error)
    },
  }
}

function providerId(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0
}

async function readVendor(service: SupabaseClient, record: ApprovalRecord): Promise<PostItSettle | null> {
  if (record.targetKind === 'content_output') {
    const { data, error } = await service
      .from('content_output_posts')
      .select('status, url, error_message, external_id')
      .eq('content_output_id', record.targetId)
      .eq('platform', 'instagram')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) return null
    const row = data as { status?: string; url?: string | null; error_message?: string | null; external_id?: string | null }
    return settleVendorPost({
      submitted: 'accepted',
      status: row.status,
      url: row.url,
      error: row.error_message,
      handedOver: providerId(row.external_id),
    })
  }
  const { data, error } = await service
    .from('creator_video_social_posts')
    .select('status, url, error_message, provider_post_id')
    .eq('generation_id', record.targetId)
    .eq('platform', 'instagram')
    .order('submitted_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  const row = data as { status?: string; url?: string | null; error_message?: string | null; provider_post_id?: string | null }
  return settleVendorPost({
    submitted: 'accepted',
    status: row.status,
    url: row.url,
    error: row.error_message,
    handedOver: providerId(row.provider_post_id),
  })
}
