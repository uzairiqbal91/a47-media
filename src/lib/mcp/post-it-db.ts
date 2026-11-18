/**
 * Supabase reads and writes for post_it. Business rules stay in post-it-policy.ts.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { readCaptionRecord } from '@/lib/ads/burn-ad-captions'
import { resolveAutomationTimezone } from '@/lib/automation/manage'
import { PostItSetupError, type ApprovalRecord, type ChannelAccount, type ClaimResult, type DayStats, type PostItStore, type ReadyPost } from '@/lib/mcp/post-it'
import {
  captionFromContent,
  mediaFromOutput,
  postItContentVersion,
  postItOutcomeLine,
  POST_IT_NOT_CONFIRMED,
  scoreFromCheckPayload,
  settleVendorPost,
  zonedDayStartIso,
  type PostItKind,
  type PostItSettle,
} from '@/lib/mcp/post-it-policy'

const MISSING = new Set(['42P01', '42883', 'PGRST202', 'PGRST205', 'PGRST204'])
const WAITING = ['draft', 'pending_review']
const COUNTED = new Set(['queued', 'uploading', 'completed'])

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
    consumedAt: row.consumed_at,
    attemptStatus: row.attempt_status,
    resultText: row.result_text,
    liveUrl: row.live_url,
  }
}

function adCaption(options: unknown): string {
  const record = readCaptionRecord(options)
  if (!record) return ''
  return record.beats.map((beat) => beat.text).join(' ').trim()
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
    if (ids.length === 0) return new Set()
    const { data, error } = await service
      .from(table)
      .select(`${idColumn}, status`)
      .in(idColumn, ids)
      .eq('platform', 'instagram')
    if (error) throw new Error(error.message)
    const busy = new Set<string>()
    for (const row of data ?? []) {
      const item = row as unknown as { status?: string }
      const id = (row as unknown as Record<string, unknown>)[idColumn]
      if (typeof id === 'string' && item.status && COUNTED.has(item.status)) busy.add(id)
    }
    return busy
  }

  async function automationPosts(workspaceId: string, name: string, skip: Set<string>): Promise<ReadyPost[]> {
    const { data: tasks, error: taskError } = await service
      .from('agent_tasks')
      .select('id')
      .eq('workspace_id', workspaceId)
      .eq('trigger_type', 'automation')
      .order('created_at', { ascending: false })
      .limit(40)
    if (taskError) throw new Error(taskError.message)
    const taskIds = (tasks ?? []).map((row) => (row as { id?: string }).id).filter((id): id is string => Boolean(id))

    const runIds = new Set<string>()
    const { data: linked, error: linkedError } = await service
      .from('runs')
      .select('id')
      .eq('client_workspace_id', workspaceId)
      .not('automation_id', 'is', null)
      .limit(40)
    if (linkedError) throw new Error(linkedError.message)
    for (const row of linked ?? []) {
      const id = (row as { id?: string }).id
      if (id) runIds.add(id)
    }
    if (taskIds.length > 0) {
      const { data: stamped, error: stampedError } = await service
        .from('runs')
        .select('id')
        .eq('client_workspace_id', workspaceId)
        .in('metadata->>agent_task_id', taskIds)
        .limit(40)
      if (stampedError) throw new Error(stampedError.message)
      for (const row of stamped ?? []) {
        const id = (row as { id?: string }).id
        if (id) runIds.add(id)
      }
    }
    if (runIds.size === 0) return []
    const { data, error } = await service
      .from('content_outputs')
      .select('id, created_at, content, carousel_copy, generated_image_urls, video_url, hero_image, guideline_verdict')
      .eq('client_workspace_id', workspaceId)
      .eq('is_current', true)
      .in('run_id', [...runIds])
      .in('review_status', WAITING)
      .order('created_at', { ascending: false })
      .limit(20)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as Array<Record<string, unknown>>
    const busy = await instagramBusy(rows.map((row) => String(row.id)), 'content_output_posts', 'content_output_id')
    const posts: ReadyPost[] = []
    for (const row of rows) {
      const id = String(row.id)
      if (skip.has(`content_output:${id}`) || busy.has(id)) continue
      const media = mediaFromOutput({
        generatedImageUrls: row.generated_image_urls,
        videoUrl: row.video_url,
        heroImage: row.hero_image,
      })
      const caption = captionFromContent(row.content, row.carousel_copy)
      posts.push({
        id,
        kind: 'content_output',
        brandName: name,
        caption,
        mediaUrls: media.urls,
        mediaKind: media.kind,
        aiScore: scoreFromCheckPayload(row.guideline_verdict),
        createdAt: typeof row.created_at === 'string' ? row.created_at : new Date(0).toISOString(),
        version: postItContentVersion({ kind: 'content_output', id, caption, mediaUrls: media.urls }),
      })
    }
    return posts
  }

  async function adPosts(workspaceId: string, name: string, skip: Set<string>): Promise<ReadyPost[]> {
    const { data, error } = await service
      .from('ai_video_generations')
      .select('id, created_at, video_url, options')
      .eq('client_workspace_id', workspaceId)
      .eq('status', 'completed')
      .order('created_at', { ascending: false })
      .limit(20)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as Array<Record<string, unknown>>
    const ids = rows.map((row) => String(row.id))
    const busy = await instagramBusy(ids, 'creator_video_social_posts', 'generation_id')
    const scores = new Map<string, number | null>()
    if (ids.length > 0) {
      const { data: checks, error: checkError } = await service
        .from('ad_auto_checks')
        .select('generation_id, result')
        .in('generation_id', ids)
      if (checkError && !missingTable(checkError)) throw new Error(checkError.message)
      for (const row of checks ?? []) {
        const item = row as { generation_id?: string; result?: unknown }
        if (item.generation_id) scores.set(item.generation_id, scoreFromCheckPayload(item.result))
      }
    }
    const posts: ReadyPost[] = []
    for (const row of rows) {
      const id = String(row.id)
      if (skip.has(`ad_video:${id}`) || busy.has(id)) continue
      const caption = adCaption(row.options)
      const mediaUrls = typeof row.video_url === 'string' && row.video_url.trim() ? [row.video_url.trim()] : []
      posts.push({
        id,
        kind: 'ad_video',
        brandName: name,
        caption,
        mediaUrls,
        mediaKind: 'video',
        aiScore: scores.get(id) ?? null,
        createdAt: typeof row.created_at === 'string' ? row.created_at : new Date(0).toISOString(),
        version: postItContentVersion({ kind: 'ad_video', id, caption, mediaUrls }),
      })
    }
    return posts
  }

  async function writeOutcome(id: string, settled: PostItSettle, text: string): Promise<ApprovalRecord> {
    const status: ApprovalRecord['attemptStatus'] = settled.kind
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

  async function loadKind(workspaceId: string, postId: string, kind: PostItKind): Promise<ReadyPost | null> {
    const name = await brandName(workspaceId)
    const posts = kind === 'content_output'
      ? await automationPosts(workspaceId, name, await skippedKeys(workspaceId))
      : await adPosts(workspaceId, name, await skippedKeys(workspaceId))
    return posts.find((post) => post.id === postId) ?? null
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
    async readyPosts(workspaceId) {
      const name = await brandName(workspaceId)
      const skip = await skippedKeys(workspaceId)
      const [drafts, ads] = await Promise.all([
        automationPosts(workspaceId, name, skip),
        adPosts(workspaceId, name, skip),
      ])
      return [...drafts, ...ads].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20)
    },
    async loadPost(workspaceId, postId) {
      return await loadKind(workspaceId, postId, 'content_output') ?? await loadKind(workspaceId, postId, 'ad_video')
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
      const { data, error } = await service
        .from('post_it_approvals')
        .insert({
          publisher_id: input.publisherId,
          workspace_id: input.workspaceId,
          target_kind: input.post.kind,
          target_id: input.post.id,
          content_version: input.post.version,
          account_id: input.accountId,
          handle: input.handle,
          expires_at: input.expiresAt,
        })
        .select('*')
        .single()
      assertTable(error)
      return fromRow(data as ApprovalRow)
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
      if (!settled) return record
      if (settled.kind === 'not_confirmed') return record
      if (settled.kind === record.attemptStatus && (settled.kind !== 'live' || record.liveUrl)) return record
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

async function readVendor(service: SupabaseClient, record: ApprovalRecord): Promise<PostItSettle | null> {
  if (record.targetKind === 'content_output') {
    const { data, error } = await service
      .from('content_output_posts')
      .select('status, url, error_message')
      .eq('content_output_id', record.targetId)
      .eq('platform', 'instagram')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) return null
    const row = data as { status?: string; url?: string | null; error_message?: string | null }
    return settleVendorPost({ submitted: 'accepted', status: row.status, url: row.url, error: row.error_message })
  }
  const { data, error } = await service
    .from('creator_video_social_posts')
    .select('status, url, error_message')
    .eq('generation_id', record.targetId)
    .eq('platform', 'instagram')
    .order('submitted_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  const row = data as { status?: string; url?: string | null; error_message?: string | null }
  return settleVendorPost({ submitted: 'accepted', status: row.status, url: row.url, error: row.error_message })
}
