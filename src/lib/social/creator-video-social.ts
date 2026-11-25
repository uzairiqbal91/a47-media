import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { ownAiVideoStoragePath } from '@/lib/ai/upload-url-guard'
import { videoObjectPathForSign } from '@/lib/storage/studio-signed-playback'
import { CAPTIONS_PENDING_NOTE, captionStorageTarget } from '@/lib/ads/burn-ad-captions'
import { connectionRefusalMessage, verifyPostingConnection, type PostingConnection } from './connection-ownership'
import { placeSignedMediaForVendor } from './postforme-media'
import { prepareMediaForPostForMe } from './prepare-media'
import { clearCaptionNote } from './ad-post-caption'
import {
  assertVendorMediaFetchable,
  isBareVendorInvalidRequest,
  postingFailureForPerson,
      vendorMediaUnreadable,
      vendorMediaUrls,
      vendorPlatformLabel,
} from './vendor-media'
import { captionLength, platformCaptionLimit } from './fit-caption'
import {
  createPost,
  extractPfmError,
  isPostformeKeyMissing,
  POSTFORME_NOT_SET_UP_MESSAGE,
  redactVendorLog,
  type PlatformConfigurations,
} from './postforme-client'
import { sanitizeErrorForUser, matchesAuthPattern } from './post-helpers'
import {
  CREATOR_SOCIAL_PLATFORMS, defaultCreatorVideoSocialDraft,
  type CreatorSocialPlatform, type CreatorVideoSocialDraft, type CreatorVideoSocialDraftInput,
  type CreatorVideoSocialPost, type CreatorVideoSocialResponse,
} from './creator-video-contract'

export const CREATOR_SOCIAL_EXTERNAL_PREFIX = 'creator-video:'
const POST_COLUMNS = 'generation_id,platform,attempt_id,status,url,error_message,provider_post_id,submitted_at,updated_at'
const SOURCE_COLUMNS = 'id,publisher_id,status,client_workspace_id,video_url,storage_path,storage_provider,options,seedance_draft_role'

export class CreatorSocialError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

export interface CreatorVideoSource {
  id: string
  publisher_id: string
  status: string
  client_workspace_id: string | null
  video_url: string | null
  storage_path: string | null
  storage_provider: string | null
  options: Record<string, unknown> | null
  seedance_draft_role: string | null
}

export interface CreatorVideoPostSnapshot {
  caption: string
  accountId: string
  mediaUrl: string
  coverSeconds: number
  coverUrl: string | null
  settings: CreatorVideoSocialDraftInput['settings']
  /** ENG-2116: a brand's ad, posted to that brand's own connected accounts. Absent for a person's own video. */
  workspaceId?: string
  /** ENG-2116: who posted a brand ad (told the result); the ad's maker may be someone else. */
  posterId?: string
}

export interface ClaimedCreatorVideoPost extends CreatorVideoSocialPost {
  id: string
  publisher_id: string
  provider_post_id: string | null
  payload: CreatorVideoPostSnapshot
}

const settingsSchema = z.object({
  youtube: z.object({ title: z.string().max(200), privacy: z.enum(['public', 'private', 'unlisted']) }).strict(),
  tiktok: z.object({
    privacy: z.enum(['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY']),
    is_ai_generated: z.literal(true), allow_comment: z.boolean(), allow_duet: z.boolean(), allow_stitch: z.boolean(),
  }).strict(),
}).strict()
const draftSchema = z.object({
  caption: z.string().max(10000),
  platforms: z.array(z.enum(CREATOR_SOCIAL_PLATFORMS)).max(3),
  cover_seconds: z.number().finite().min(0).max(120),
  cover_path: z.string().max(2048).nullable(),
  vertical_path: z.string().max(2048).nullable(),
  settings: settingsSchema,
}).strict()

export function parseCreatorVideoSocialDraft(value: unknown): CreatorVideoSocialDraftInput {
  const parsed = draftSchema.safeParse(value)
  if (!parsed.success) throw new CreatorSocialError('Check the caption, cover and destination settings.')
  if (new Set(parsed.data.platforms).size !== parsed.data.platforms.length) {
    throw new CreatorSocialError('Choose each destination once.')
  }
  return parsed.data
}

export async function loadCreatorVideoSource(service: SupabaseClient, generationId: string, publisherId: string): Promise<CreatorVideoSource> {
  if (!z.uuid().safeParse(generationId).success) throw new CreatorSocialError('Not found', 404)
  const { data, error } = await service.from('ai_video_generations').select(SOURCE_COLUMNS)
    .eq('id', generationId).eq('publisher_id', publisherId).is('client_workspace_id', null).maybeSingle()
  if (error) throw new CreatorSocialError('Could not load this video. Please try again.', 503)
  if (!data) throw new CreatorSocialError('Not found', 404)
  const source = data as CreatorVideoSource
  if (source.status !== 'completed' || !source.video_url || source.seedance_draft_role === 'preview') {
    throw new CreatorSocialError('Only finished videos can be posted. Complete the final video first.', 409)
  }
  return source
}

/**
 * ENG-2116 — a brand's finished ad, for posting to that brand's own accounts. Only a video filed under
 * this brand (`client_workspace_id`); the route has already checked the caller may post for it.
 */
export async function loadBrandAdSource(service: SupabaseClient, generationId: string, workspaceId: string): Promise<CreatorVideoSource> {
  if (!z.uuid().safeParse(generationId).success || !z.uuid().safeParse(workspaceId).success) throw new CreatorSocialError('Not found', 404)
  const { data, error } = await service.from('ai_video_generations').select(SOURCE_COLUMNS)
    .eq('id', generationId).eq('client_workspace_id', workspaceId).maybeSingle()
  if (error) throw new CreatorSocialError('Could not load this ad. Please try again.', 503)
  if (!data) throw new CreatorSocialError('Not found', 404)
  const source = data as CreatorVideoSource
  if (source.status !== 'completed' || !source.video_url || source.seedance_draft_role === 'preview') {
    throw new CreatorSocialError('Only finished ads can be posted.', 409)
  }
  return source
}

/**
 * ENG-2116 — the file a brand's ad posts: its captioned version once captions are burned in, otherwise
 * the stored clip. Null for a video with no caption record (the stored clip is used as before).
 */
function brandAdMediaPath(source: CreatorVideoSource): string | null {
  const target = captionStorageTarget(source.options, source.storage_path)
  if (target.kind === 'none') return null
  if (target.kind !== 'file' || !safeOwnerPath(target.path, source.publisher_id)) {
    throw new CreatorSocialError('This ad is still being saved. Try again in a minute.', 409)
  }
  // Never post an ad before its captions are on it. A failed caption burn posts the clip without them.
  if (target.note === CAPTIONS_PENDING_NOTE) {
    throw new CreatorSocialError('Captions are still being added to this ad. Try again in a few minutes.', 409)
  }
  return target.path
}

function canonicalStorageUrl(path: string): string {
  const origin = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!origin) throw new CreatorSocialError('Video storage is not configured.', 503)
  return `${origin.replace(/\/$/, '')}/storage/v1/object/public/ai_videos/${path.split('/').map(encodeURIComponent).join('/')}`
}

function safeOwnerPath(path: string, publisherId: string): boolean {
  return path.startsWith(`${publisherId}/`) && !path.endsWith('/') && !/[\\%?#\u0000-\u001f\u007f]/.test(path)
    && path.split('/').every(part => part && part !== '.' && part !== '..')
}

function sourceStorageUrl(source: CreatorVideoSource): string {
  const path = videoObjectPathForSign(source)
  if (!path || !safeOwnerPath(path, source.publisher_id)) {
    throw new CreatorSocialError('This video must finish saving to private storage before it can be posted.', 409)
  }
  return canonicalStorageUrl(path)
}

async function verifyStoredAsset(service: SupabaseClient, path: string, mimePrefix: string, maxBytes: number): Promise<void> {
  const { data, error } = await service.storage.from('ai_videos').info(path)
  const mime = data?.contentType ?? data?.metadata?.mimetype
  if (error || !data || data.name !== path || data.bucketId !== 'ai_videos'
    || typeof mime !== 'string' || !mime.startsWith(mimePrefix)
    || typeof data.size !== 'number' || data.size <= 0 || data.size > maxBytes) {
    throw new CreatorSocialError('The selected media is missing or cannot be used. Choose it again.', 422)
  }
}

async function loadDraft(service: SupabaseClient, source: CreatorVideoSource): Promise<CreatorVideoSocialDraft | null> {
  const { data, error } = await service.from('creator_video_social_drafts').select('*')
    .eq('generation_id', source.id).eq('publisher_id', source.publisher_id).maybeSingle()
  if (error) throw new CreatorSocialError('Could not load the post draft. Please try again.', 503)
  return data as CreatorVideoSocialDraft | null
}

export async function validatedCreatorVideoSocialDraft(
  service: SupabaseClient, source: CreatorVideoSource, value: unknown,
): Promise<CreatorVideoSocialDraftInput> {
  const draft = parseCreatorVideoSocialDraft(value)
  const duration = typeof source.options?.duration === 'number' ? source.options.duration : 0
  if (draft.cover_seconds > 0 && (!(duration > 0) || draft.cover_seconds >= duration)) {
    throw new CreatorSocialError('Choose a cover frame inside this video.', 422)
  }
  if (draft.cover_path) {
    const path = draft.cover_path.startsWith('https://')
      ? ownAiVideoStoragePath(draft.cover_path, source.publisher_id)
      : safeOwnerPath(draft.cover_path, source.publisher_id) && draft.cover_path.startsWith(`${source.publisher_id}/uploads/`)
        ? draft.cover_path : null
    if (!path) throw new CreatorSocialError('Choose one of your uploaded cover images.', 422)
    await verifyStoredAsset(service, path, 'image/', 10 * 1024 * 1024)
    draft.cover_path = path
  }
  if (draft.vertical_path) {
    const stored = await loadDraft(service, source)
    const expectedPath = `${source.publisher_id}/${source.id}-social-vertical.mp4`
    if (draft.vertical_path !== expectedPath || stored?.vertical_path !== expectedPath) {
      throw new CreatorSocialError('Create the vertical version before selecting it.', 422)
    }
    await verifyStoredAsset(service, expectedPath, 'video/', 100 * 1024 * 1024)
  }
  return draft
}

export async function saveCreatorVideoSocialDraft(
  service: SupabaseClient, source: CreatorVideoSource, draft: CreatorVideoSocialDraftInput,
): Promise<CreatorVideoSocialDraft> {
  const { data, error } = await service.from('creator_video_social_drafts').upsert({
    ...draft, generation_id: source.id, publisher_id: source.publisher_id, updated_at: new Date().toISOString(),
  }, { onConflict: 'generation_id' }).select('*').single()
  if (error || !data) throw new CreatorSocialError('Could not save the post draft. Please try again.', 503)
  if (draft.caption.trim()) await clearCaptionNote(service, source.id)
  return data as CreatorVideoSocialDraft
}

export async function creatorVideoMediaUrls(
  service: SupabaseClient, source: CreatorVideoSource, draft: CreatorVideoSocialDraft | null,
): Promise<Pick<CreatorVideoSocialResponse, 'mediaUrl' | 'coverUrl' | 'verticalUrl'>> {
  const urls = { mediaUrl: null as string | null, coverUrl: null as string | null, verticalUrl: null as string | null }
  const path = videoObjectPathForSign(source)
  if (path && safeOwnerPath(path, source.publisher_id)) {
    const { data } = await service.storage.from('ai_videos').createSignedUrl(path, 3600)
    urls.mediaUrl = data?.signedUrl ?? null
  }
  if (draft?.cover_path && safeOwnerPath(draft.cover_path, source.publisher_id)) {
    const { data } = await service.storage.from('ai_videos').createSignedUrl(draft.cover_path, 3600)
    urls.coverUrl = data?.signedUrl ?? null
  }
  if (draft?.vertical_path === `${source.publisher_id}/${source.id}-social-vertical.mp4`) {
    const { data } = await service.storage.from('ai_videos').createSignedUrl(draft.vertical_path, 3600)
    urls.verticalUrl = data?.signedUrl ?? null
  }
  return urls
}

// ENG-1657: the client sends this draft back unchanged, so it carries only the fields the strict draft parse accepts.
export function creatorVideoSocialDraftInput(row: CreatorVideoSocialDraft): CreatorVideoSocialDraftInput {
  const { caption, platforms, cover_seconds, cover_path, vertical_path, settings } = row
  return { caption, platforms, cover_seconds: Number(cover_seconds), cover_path, vertical_path, settings }
}

export async function getCreatorVideoSocialState(service: SupabaseClient, source: CreatorVideoSource): Promise<CreatorVideoSocialResponse> {
  const draft = await loadDraft(service, source)
  const { data, error } = await service.from('creator_video_social_posts').select(POST_COLUMNS)
    .eq('generation_id', source.id).eq('publisher_id', source.publisher_id)
  if (error) throw new CreatorSocialError('Could not check post status. Please try again.', 503)
  return {
    draft: draft && creatorVideoSocialDraftInput(draft), posts: (data ?? []) as CreatorVideoSocialPost[],
    ...await creatorVideoMediaUrls(service, source, draft),
  }
}

export function creatorVideoPlatformConfiguration(platform: CreatorSocialPlatform, draft: CreatorVideoSocialDraftInput): PlatformConfigurations {
  if (platform === 'youtube') return { youtube: { title: draft.settings.youtube.title, privacy_status: draft.settings.youtube.privacy } }
  if (platform === 'tiktok') {
    const { privacy, ...settings } = draft.settings.tiktok
    const privacyStatus = { PUBLIC_TO_EVERYONE: 'public', MUTUAL_FOLLOW_FRIENDS: 'friends', SELF_ONLY: 'private' }[privacy]
    return { tiktok: { ...settings, privacy_status: privacyStatus } }
  }
  return { instagram: { placement: 'reels' } }
}

const ACCOUNT_NAMES = { youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok' } as const

export async function claimCreatorVideoSocialPosts(
  service: SupabaseClient, source: CreatorVideoSource, draft: CreatorVideoSocialDraftInput, requested?: unknown,
  /** ENG-2116: the person posting a brand ad, who is told the result. */
  posterId?: string,
): Promise<ClaimedCreatorVideoPost[]> {
  const parsed = z.array(z.enum(CREATOR_SOCIAL_PLATFORMS)).min(1).max(3).safeParse(requested ?? draft.platforms)
  if (!parsed.success || new Set(parsed.data).size !== parsed.data.length || parsed.data.some(p => !draft.platforms.includes(p))) {
    throw new CreatorSocialError('Choose at least one destination from this draft.')
  }
  const platforms = parsed.data
  if (!process.env.POSTFORME_API_KEY?.trim()) {
    throw new CreatorSocialError('Social posting is not configured. Please try again later.', 503)
  }
  for (const platform of platforms) {
    const limit = platformCaptionLimit(platform)
    if (captionLength(draft.caption, platform) > limit) {
      throw new CreatorSocialError(`Shorten the caption to fit ${platform}'s ${limit}-character limit.`, 422)
    }
  }
  if (platforms.includes('youtube') && (!draft.settings.youtube.title.trim() || Array.from(draft.settings.youtube.title).length > 100)) {
    throw new CreatorSocialError('YouTube needs a title of 1–100 characters.', 422)
  }
  // ENG-2116: a brand's ad posts its captioned file to the brand's own accounts. Its maker's cover
  // uploads and vertical crops are not used: the brand page sends neither.
  const brandId = source.client_workspace_id
  if (brandId && (draft.cover_path || draft.vertical_path)) {
    throw new CreatorSocialError('A brand ad posts as it is, without a custom cover or crop.', 422)
  }
  const brandPath = brandId ? brandAdMediaPath(source) : null
  const mediaUrl = draft.vertical_path
    ? canonicalStorageUrl(draft.vertical_path)
    : brandPath ? canonicalStorageUrl(brandPath) : sourceStorageUrl(source)
  const path = brandPath ?? videoObjectPathForSign(source)
  if (!draft.vertical_path && path) await verifyStoredAsset(service, path, 'video/', 100 * 1024 * 1024)
  const accounts = service.from('social_connections').select('id,publisher_id,platform,postforme_account_id')
  const { data: connections, error } = await (brandId
    ? accounts.eq('client_workspace_id', brandId)
    : accounts.eq('publisher_id', source.publisher_id).is('client_workspace_id', null))
    .eq('connected', true).in('platform', platforms)
  if (error) throw new CreatorSocialError('Could not check connected accounts. Please try again.', 503)
  const chosen = new Map(platforms.map(platform => {
    const matching = (connections ?? []).filter(c => c.platform === platform && typeof c.postforme_account_id === 'string')
    if (matching.length !== 1 || !matching[0].postforme_account_id.trim()) throw new CreatorSocialError(`Connect one ${platform} account before posting.`, 422)
    return [platform, matching[0] as PostingConnection] as const
  }))
  // ENG-2382: the same check as every other post, before anything is claimed.
  for (const [platform, connection] of chosen) {
    const verdict = await verifyPostingConnection(service, { connection, workspaceId: brandId ?? null, platform })
    const problem = connectionRefusalMessage(verdict, ACCOUNT_NAMES[platform])
    if (problem) throw new CreatorSocialError(problem, verdict === 'unreadable' ? 503 : 409)
  }
  const posts = platforms.map(platform => {
    const connection = chosen.get(platform)!
    const payload: CreatorVideoPostSnapshot = {
      caption: draft.caption, accountId: connection.postforme_account_id,
      mediaUrl, coverSeconds: draft.cover_seconds,
      coverUrl: draft.cover_path ? canonicalStorageUrl(draft.cover_path) : null, settings: draft.settings,
      ...(brandId ? { workspaceId: brandId, ...(posterId ? { posterId } : {}) } : {}),
    }
    return { platform, payload }
  })
  const { data, error: claimError } = brandId
    ? await service.rpc('claim_brand_ad_social_posts', {
      p_generation_id: source.id, p_publisher_id: source.publisher_id, p_workspace_id: brandId, p_posts: posts,
    })
    : await service.rpc('claim_creator_video_social_posts', {
      p_generation_id: source.id, p_publisher_id: source.publisher_id, p_posts: posts,
    })
  if (claimError) throw new CreatorSocialError('Could not start posting. Refresh this video and try again.', 409)
  return (data ?? []) as ClaimedCreatorVideoPost[]
}

export function creatorSocialPostUrl(platform: string, value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    const domains = platform === 'youtube' ? ['youtube.com', 'youtu.be'] : platform === 'instagram' ? ['instagram.com'] : platform === 'tiktok' ? ['tiktok.com'] : []
    if (url.protocol !== 'https:' || url.username || url.password
      || !domains.some(domain => url.hostname === domain || url.hostname.endsWith(`.${domain}`))) return null
    return url.toString()
  } catch { return null }
}

export async function attachCreatorVideoProviderId(service: SupabaseClient, input: {
  generationId: string; platform: string; attemptId: string; providerPostId: string; signal?: AbortSignal,
}): Promise<boolean> {
  let query = service.from('creator_video_social_posts').update({
    provider_post_id: input.providerPostId, updated_at: new Date().toISOString(),
  }).eq('generation_id', input.generationId).eq('platform', input.platform).eq('attempt_id', input.attemptId)
    .eq('status', 'uploading').is('provider_post_id', null).select('id')
  if (input.signal) query = query.abortSignal(input.signal)
  const { data, error } = await query
  if (error) throw error
  return Boolean(data?.length)
}

export async function settleCreatorVideoSocialPost(service: SupabaseClient, input: {
  attemptId: string; platform?: string; providerPostId?: string; status: 'completed' | 'failed'; url?: string | null; errorMessage?: string; signal?: AbortSignal,
}): Promise<boolean> {
  const now = new Date().toISOString()
  const url = input.platform ? creatorSocialPostUrl(input.platform, input.url) : null
  const update = {
    status: input.status, url: input.status === 'completed' ? url : null,
    error_message: input.status === 'failed' ? sanitizeErrorForUser(input.errorMessage ?? 'The destination could not publish this video.', input.platform) : null,
    ...(input.providerPostId ? { provider_post_id: input.providerPostId } : {}), updated_at: now,
  }
  let query = service.from('creator_video_social_posts').update(update)
    .eq('attempt_id', input.attemptId).eq('status', 'uploading').select('id')
  if (input.signal) query = query.abortSignal(input.signal)
  const { data, error } = await query
  if (error) throw error
  if (data?.length) return true
  if (input.status === 'completed' && url) {
    let backfill = service.from('creator_video_social_posts').update({ url, updated_at: now })
      .eq('attempt_id', input.attemptId).eq('status', 'completed').is('url', null)
    if (input.signal) backfill = backfill.abortSignal(input.signal)
    const { error: backfillError } = await backfill
    if (backfillError) throw backfillError
  }
  return false
}

/**
 * A post that failed on the account's sign-in marks that account disconnected: the brand's own account
 * for a brand ad (ENG-2116), the person's own otherwise.
 */
export async function markPostingAccountDisconnected(
  service: SupabaseClient,
  row: { publisher_id: string; platform: string; payload: { accountId: string; workspaceId?: string } },
): Promise<void> {
  const update = service.from('social_connections').update({ connected: false, connected_at: null })
  const scoped = row.payload.workspaceId
    ? update.eq('client_workspace_id', row.payload.workspaceId)
    : update.eq('publisher_id', row.publisher_id).is('client_workspace_id', null)
  await scoped.eq('platform', row.platform).eq('postforme_account_id', row.payload.accountId)
}

export async function submitCreatorVideoSocialPosts(
  service: SupabaseClient,
  posts: ClaimedCreatorVideoPost[],
): Promise<{ mediaRefusedAttemptIds: string[] }> {
  const mediaRefusedAttemptIds: string[] = []
  await Promise.allSettled(posts.map(async row => {
    let providerStarted = false
    try {
      const mediaUrl = await prepareMediaForPostForMe(row.payload.mediaUrl, { publisherId: row.publisher_id })
      const coverUrl = row.payload.coverUrl
        ? await prepareMediaForPostForMe(row.payload.coverUrl, { publisherId: row.publisher_id })
        : null
      const draft = { ...defaultCreatorVideoSocialDraft(), settings: row.payload.settings }
      const signedMedia = [{
        url: mediaUrl,
        thumbnail_timestamp_ms: Math.round(row.payload.coverSeconds * 1000),
        ...(coverUrl ? { thumbnail_url: coverUrl } : {}),
      }]
      const unreadable = vendorMediaUnreadable(vendorPlatformLabel(row.platform), 'video')
      await assertVendorMediaFetchable(vendorMediaUrls(signedMedia), unreadable)
      const vendorMedia = await placeSignedMediaForVendor(signedMedia)
      const handed = vendorMediaUrls(vendorMedia).filter((url) => !vendorMediaUrls(signedMedia).includes(url))
      if (handed.length > 0) await assertVendorMediaFetchable(handed, unreadable)
      providerStarted = true
      const post = await createPost({
        caption: row.payload.caption, social_accounts: [row.payload.accountId],
        media: vendorMedia,
        platform_configurations: creatorVideoPlatformConfiguration(row.platform, draft),
        external_id: `${CREATOR_SOCIAL_EXTERNAL_PREFIX}${row.attempt_id}`,
      }, { retry: false })
      if (!post.id) throw new Error('Provider response missing post identifier')
      await attachCreatorVideoProviderId(service, {
        generationId: row.generation_id, platform: row.platform, attemptId: row.attempt_id, providerPostId: post.id,
      })
    } catch (error) {
      if (!providerStarted && !isPostformeKeyMissing(error)) mediaRefusedAttemptIds.push(row.attempt_id)
      // ENG-1816: the client throws this before any request, after providerStarted is set. Nothing was
      // sent, so the post is failed with a plain reason instead of waiting for ever as "uploading".
      if (isPostformeKeyMissing(error)) {
        console.error('[creator-video-social] Post for Me key is missing; marking the post failed', { attemptId: row.attempt_id })
        await settleCreatorVideoSocialPost(service, {
          attemptId: row.attempt_id, platform: row.platform, status: 'failed', errorMessage: POSTFORME_NOT_SET_UP_MESSAGE,
        })
        return
      }
      const pfmError = extractPfmError(error)
      // A lost response or 5xx says nothing about whether a post landed. The poller observes it.
      if (providerStarted && (!pfmError || ![400, 401, 403, 404, 405, 413, 415, 422, 429].includes(pfmError.status))) {
        const lost = error instanceof Error ? error.message : 'submission outcome unknown'
        console.error('[creator-video-social] submission outcome unknown', {
          attemptId: row.attempt_id,
          error: redactVendorLog(lost),
        })
        return
      }
      const rawMessage = error instanceof Error ? error.message : 'Could not prepare the video for posting.'
      const plain = postingFailureForPerson(rawMessage, {
        platform: row.platform,
        hadMedia: true,
        noun: 'video',
        details: pfmError?.details,
      })
      if (plain !== rawMessage) {
        console.error('[creator-video-social] vendor error kept out of the reply', {
          attemptId: row.attempt_id,
          platform: row.platform,
          vendorError: redactVendorLog(rawMessage),
          ...(pfmError?.details?.length ? { vendorDetails: pfmError.details.map(redactVendorLog) } : {}),
        })
      }
      const settled = await settleCreatorVideoSocialPost(service, {
        attemptId: row.attempt_id, platform: row.platform, status: 'failed', errorMessage: plain,
      })
      if (
        settled && pfmError && !isBareVendorInvalidRequest(rawMessage)
        && (pfmError.isAuthError || matchesAuthPattern(row.platform, rawMessage))
      ) {
        await markPostingAccountDisconnected(service, row)
      }
    }
  }))
  return { mediaRefusedAttemptIds }
}
