import type { SupabaseClient } from '@supabase/supabase-js'
import { attachCreatorVideoProviderId, creatorSocialPostUrl, settleCreatorVideoSocialPost } from './creator-video-social'
import { matchesAuthPattern, notifyPublisher, sanitizeErrorForUser, type SocialPlatform } from './post-helpers'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

const TABLE = 'creator_video_social_posts'
const SELECT = 'generation_id,publisher_id,platform,attempt_id,provider_post_id,status,url,submitted_at,updated_at,payload'
const PREFIX = 'creator-video:'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const LOOKUP_AFTER_MS = 120_000
const ABSENT_AFTER_MS = 30 * 60_000
const OBSERVATION_WINDOW_MS = 24 * 60 * 60_000
const NAMES: Record<string, string> = { youtube: 'YouTube Shorts', instagram: 'Instagram Reels', tiktok: 'TikTok' }
type RecordValue = Record<string, unknown>
interface PostRow {
  generation_id: string; publisher_id: string; platform: SocialPlatform; attempt_id: string
  provider_post_id: string | null; status: string; url: string | null; submitted_at: string; updated_at: string
  payload: { accountId?: string; workspaceId?: string; posterId?: string }
}
export interface CreatorSocialReconcileSummary { scanned: number; completed: number; failed: number; adopted: number; errors: number }
const empty = (): CreatorSocialReconcileSummary => ({ scanned: 0, completed: 0, failed: 0, adopted: 0, errors: 0 })
const record = (value: unknown): RecordValue => value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {}
const string = (value: unknown): string | null => typeof value === 'string' && value ? value : null

export function creatorVideoSocialPermalink(value: unknown, platform: string): string | null {
  return creatorSocialPostUrl(platform, value)
}

function platformOf(data: RecordValue): string | null {
  return string(data.platform) ?? string(record(data.social_account).platform)
}
function accountOf(data: RecordValue): string | null {
  return string(data.social_account_id) ?? string(record(data.social_account).id)
}
function resultOf(data: RecordValue, row: PostRow): RecordValue | null {
  if (Array.isArray(data.results)) {
    const matching = data.results.map(record).find(result => (!platformOf(result) || platformOf(result) === row.platform) && accountOf(result) === row.payload.accountId)
    return matching ?? null
  }
  return data
}
function permalinkOf(data: RecordValue, platform: string): string | null {
  for (const candidate of [data.url, record(data.platform_data).url, record(data.details).url, record(data.result).url]) {
    const url = creatorVideoSocialPermalink(candidate, platform)
    if (url) return url
  }
  return null
}

async function finish(service: SupabaseClient, row: PostRow, data: RecordValue, providerPostId: string | null, signal?: AbortSignal): Promise<'completed' | 'failed' | null> {
  const result = resultOf(data, row)
  if (!result) return null
  if (platformOf(result) && platformOf(result) !== row.platform) return null
  if (accountOf(result) && accountOf(result) !== row.payload.accountId) return null
  // The parent post's `processed` status means all accounts finished, including failures.
  // Only an account RESULT's explicit success boolean confirms whether the video went live.
  const completed = result.success === true
  const failed = result.success === false
  if (!completed && !failed) return null
  const url = permalinkOf(result, row.platform)
  // A redelivery may carry the permalink that the first result omitted. Preserve a known URL.
  if (row.status === 'completed') {
    if (completed && url && !row.url) await service.from(TABLE).update({ url }).eq('attempt_id', row.attempt_id).eq('status', 'completed').is('url', null).abortSignal(signal ?? AbortSignal.timeout(5000))
    return null
  }
  const rawError = string(result.error) ?? string(record(result.error).message) ?? string(record(result.error).error) ?? 'The platform could not publish this video.'
  const errorMessage = sanitizeErrorForUser(rawError, row.platform)
  const status = completed ? 'completed' : 'failed'
  const changed = await settleCreatorVideoSocialPost(service, {
    signal, attemptId: row.attempt_id, platform: row.platform, providerPostId: providerPostId ?? undefined, status,
    url: completed ? url : undefined, errorMessage: completed ? undefined : errorMessage,
  })
  if (!changed) return null
  if (failed && matchesAuthPattern(row.platform, rawError) && row.payload.accountId) {
    // The operator may have connected a different account since this attempt began.
    // ENG-2116: a brand ad's account is the brand's own; a person's video uses their own account.
    const update = service.from('social_connections').update({ connected: false, connected_at: null })
    const scoped = row.payload.workspaceId
      ? update.eq('client_workspace_id', row.payload.workspaceId)
      : update.eq('publisher_id', row.publisher_id).is('client_workspace_id', null)
    await scoped.eq('platform', row.platform)
      .eq('postforme_account_id', row.payload.accountId).abortSignal(signal ?? AbortSignal.timeout(5000))
  }
  // ENG-2116: a brand ad tells the person who posted it, and points at the brand's Ads page.
  const brandAd = Boolean(row.payload.workspaceId)
  await notifyPublisher(service, {
    signal, publisherId: (brandAd && row.payload.posterId) || row.publisher_id,
    title: completed ? `${NAMES[row.platform]} ${brandAd ? 'ad' : 'video'} published` : `${NAMES[row.platform]} posting failed`,
    message: completed
      ? brandAd ? 'Your ad is live. Open the brand\'s Ads page to see where it posted.' : 'Your video is live. Open your library to view the post.'
      : errorMessage,
    previewData: { generationId: row.generation_id, ...(url ? { url } : {}) },
  })
  return status
}

/** Call only AFTER the existing webhook has verified its signature/shared secret. */
export async function handleCreatorVideoSocialWebhook(service: SupabaseClient, data: RecordValue, eventType?: string): Promise<boolean> {
  const externalId = string(data.external_id)
  const creatorEvent = Boolean(externalId?.startsWith(PREFIX))
  const attemptId = creatorEvent ? externalId!.slice(PREFIX.length) : null
  if (attemptId && !UUID.test(attemptId)) return true
  const providerPostId = string(data.social_post_id) ?? string(data.post_id) ?? (eventType === 'social.post.updated' ? string(data.id) : null)
  if (!attemptId && !providerPostId) return false
  let query = service.from(TABLE).select(SELECT)
  query = attemptId ? query.eq('attempt_id', attemptId) : query.eq('provider_post_id', providerPostId!)
  const { data: value, error } = await query.maybeSingle()
  // No migration yet must not disrupt existing newsroom webhooks.
  if (error) {
    if (error.code !== '42P01' && error.code !== 'PGRST205') console.error('[creator-social] webhook lookup failed:', error.code)
    return creatorEvent
  }
  if (!value) return creatorEvent
  const row = value as PostRow
  if (!UUID.test(row.attempt_id ?? '') || !row.generation_id || !row.payload?.accountId) return creatorEvent
  if (providerPostId && row.provider_post_id && providerPostId !== row.provider_post_id) return true
  if ((platformOf(data) && platformOf(data) !== row.platform) || accountOf(data) !== row.payload.accountId) return true
  if (!row.payload.accountId) return true
  await finish(service, row, data, providerPostId)
  return true
}

/** One bounded GET. A failed observation says nothing about whether a post exists. */
async function observe(path: string, apiKey: string, deadlineMs: number): Promise<RecordValue> {
  const remaining = deadlineMs - Date.now()
  if (remaining < 150) throw new Error('Observation budget exhausted')
  const response = await fetch(`https://api.postforme.dev/v1${path}`, {
    headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(Math.min(2500, remaining)),
  })
  if (!response.ok) throw new Error(`Provider observation returned HTTP ${response.status}`)
  return record(await response.json())
}
function belongsToAttempt(post: RecordValue, row: PostRow): boolean {
  return post.external_id === `${PREFIX}${row.attempt_id}` && Boolean(row.payload.accountId)
    && Array.isArray(post.social_accounts) && post.social_accounts.length === 1
    && (typeof post.social_accounts[0] === 'string' ? post.social_accounts[0] : record(post.social_accounts[0]).id) === row.payload.accountId
}

/** Kept outside the newsroom idle gate. Bounded so creator work cannot consume its cron budget. */
export async function reconcileCreatorVideoSocialPosts(service: SupabaseClient, options: { deadlineMs: number }): Promise<CreatorSocialReconcileSummary> {
  const summary = empty()
  const apiKey = process.env.POSTFORME_API_KEY?.trim()
  if (!apiKey || options.deadlineMs <= Date.now()) return summary
  const signal = AbortSignal.timeout(Math.max(1, options.deadlineMs - Date.now()))
  try {
    const { data, error } = await service.from(TABLE).select(SELECT).eq('status', 'uploading')
      .gte('submitted_at', new Date(Date.now() - OBSERVATION_WINDOW_MS).toISOString()).order('updated_at', { ascending: true }).limit(3).abortSignal(signal)
    if (error) {
      if (error.code !== '42P01' && error.code !== 'PGRST205') console.error('[creator-social] reconciliation query failed:', error.code)
      return summary
    }
    for (const row of (data ?? []) as PostRow[]) {
      if (options.deadlineMs - Date.now() < 500) break
      summary.scanned++
      const age = Date.now() - Date.parse(row.submitted_at)
      let resolved = false
      try {
        // Rotate observed attempts to the back of the queue, including pending/error results.
        // A concurrent poll or webhook that changed this attempt wins; do not observe its snapshot.
        const touched = await service.from(TABLE).update({ updated_at: new Date().toISOString() })
          .eq('attempt_id', row.attempt_id).eq('status', 'uploading').eq('updated_at', row.updated_at)
          .select('attempt_id').abortSignal(signal)
        if (touched.error) throw touched.error
        if (!touched.data?.length) { resolved = true; continue }
        let post: RecordValue
        if (!row.provider_post_id) {
          if (!Number.isFinite(age) || age < LOOKUP_AFTER_MS) continue
          const observed = await observe(`/social-posts?${new URLSearchParams({ external_id: `${PREFIX}${row.attempt_id}`, limit: '100' })}`, apiKey, options.deadlineMs)
          if (!Array.isArray(observed.data)) throw new Error('Invalid provider observation')
          const found = observed.data.map(record).find(item => belongsToAttempt(item, row))
          if (!found) {
            // A provider answer, never a timer alone, is required before rearming retry.
            if (age >= ABSENT_AFTER_MS && observed.data.length === 0) {
              if (await finish(service, row, { success: false, error: 'The provider confirmed this submission was not received. You can retry.' }, null, signal)) { summary.failed++; resolved = true }
            }
            continue
          }
          post = found
          if (!string(post.id)) throw new Error('Provider observation has no post ID')
          const attached = await attachCreatorVideoProviderId(service, { generationId: row.generation_id, platform: row.platform, attemptId: row.attempt_id, providerPostId: post.id as string, signal })
          if (!attached) continue
          row.provider_post_id = post.id as string
          summary.adopted++
        } else {
          post = await observe(`/social-posts/${encodeURIComponent(row.provider_post_id)}`, apiKey, options.deadlineMs)
          if (!belongsToAttempt(post, row)) throw new Error('Provider post identity does not match this attempt')
        }
        if (options.deadlineMs - Date.now() < 150) continue
        const resultResponse = await observe(`/social-post-results?${new URLSearchParams({ post_id: row.provider_post_id!, social_account_id: row.payload.accountId! })}`, apiKey, options.deadlineMs)
        if (!Array.isArray(resultResponse.data)) throw new Error('Invalid provider result')
        const results = resultResponse.data.map(record).filter(item => item.post_id === row.provider_post_id
          && (!platformOf(item) || platformOf(item) === row.platform) && accountOf(item) === row.payload.accountId)
        // We created one-account posts and verified that account on the parent record above.
        if (results.length !== 1) continue
        const status = await finish(service, row, results[0], row.provider_post_id, signal)
        if (status) { summary[status]++; resolved = true }
      } catch {
        summary.errors++
      } finally {
        if (!resolved && age >= ABSENT_AFTER_MS && options.deadlineMs - Date.now() > 500) {
          await reportOpsAlert(service, { signal, kind: 'creator_social_submission_unknown', dedupeKey: row.attempt_id,
            message: 'A creator video posting attempt is unresolved. Check the provider before retrying.',
            context: { generationId: row.generation_id, platform: row.platform, attemptId: row.attempt_id } })
        }
      }
    }
  } catch (error) {
    summary.errors++
    console.error('[creator-social] isolated reconciliation failure:', error instanceof Error ? error.name : 'unknown')
  }
  return summary
}
