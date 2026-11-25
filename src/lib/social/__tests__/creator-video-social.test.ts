import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
const { prepare, create } = vi.hoisted(() => ({ prepare: vi.fn(), create: vi.fn() }))
// ENG-2382: the connection check has its own tests; here it is ok unless a test says otherwise.
vi.mock('@/lib/social/connection-ownership', async (io) => ({
  ...(await io<typeof import('@/lib/social/connection-ownership')>()),
  verifyPostingConnection: vi.fn(async () => 'ok'),
}))
vi.mock('../prepare-media', () => ({ prepareMediaForPostForMe: prepare }))
vi.mock('../postforme-client', async original => ({ ...await original<typeof import('../postforme-client')>(), createPost: create }))
vi.mock('@/lib/net/safe-fetch', async (io) => ({
  ...(await io<typeof import('@/lib/net/safe-fetch')>()),
  safeFetch: vi.fn(async () => new Response(null, { status: 200 })),
}))
import { verifyPostingConnection } from '@/lib/social/connection-ownership'
import {
  loadBrandAdSource, loadCreatorVideoSource, validatedCreatorVideoSocialDraft, parseCreatorVideoSocialDraft, getCreatorVideoSocialState,
  claimCreatorVideoSocialPosts, creatorVideoPlatformConfiguration, submitCreatorVideoSocialPosts,
  settleCreatorVideoSocialPost, type CreatorVideoSource, type ClaimedCreatorVideoPost,
} from '../creator-video-social'
import { defaultCreatorVideoSocialDraft } from '../creator-video-contract'
import { POST_VALIDATION_MESSAGE, YOUTUBE_DAILY_LIMIT_MESSAGE, sanitizeErrorForUser } from '../post-helpers'
import {
  accountNeedsReconnect, collectStalePlatforms, isPostformeKeyMissing, POSTFORME_KEY_MISSING, POSTFORME_NOT_SET_UP_MESSAGE,
} from '../postforme-client'

const owner = '03404dfe-8092-4620-9c09-e025a3d00892'
const id = 'c390cf29-fb2d-4f20-b7a3-e7db79dd1de4'
const source = (): CreatorVideoSource => ({ id, publisher_id: owner, status: 'completed', client_workspace_id: null,
  video_url: `https://project.test/storage/v1/object/public/ai_videos/${owner}/video.mp4`, storage_path: `${owner}/video.mp4`,
  storage_provider: 'supabase', options: { duration: 8 }, seedance_draft_role: null })
function mockService(results: Record<string, unknown> = {}) {
  const queries: { table: string; filters: unknown[][]; update?: unknown; columns?: string }[] = []
  const rpc = vi.fn().mockResolvedValue({ data: [], error: null })
  const info = vi.fn(async (path: string) => ({ data: { name: path, bucketId: 'ai_videos', contentType: path.endsWith('.png') ? 'image/png' : 'video/mp4', size: 1024 }, error: null }))
  const client = { rpc, storage: { from: () => ({ info, createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://signed.test/${path}` } }) }) }, from(table: string) {
    const query: typeof queries[number] = { table, filters: [] }; queries.push(query)
    const result = { data: results[table] ?? [], error: null }
    const chain = { select: (columns: string) => { query.columns = columns; return chain }, update: (value: unknown) => { query.update = value; return chain },
      eq: (...args: unknown[]) => { query.filters.push(args); return chain }, is: (...args: unknown[]) => { query.filters.push(args); return chain },
      in: (...args: unknown[]) => { query.filters.push(args); return chain }, maybeSingle: async () => result,
      then: (resolve: (value: unknown) => unknown) => resolve(result),
    }; return chain
  } } as unknown as SupabaseClient
  return { client, queries, rpc, info }
}
function draft() { const value = defaultCreatorVideoSocialDraft('Title'); value.platforms = ['instagram']; return value }
function claimed(): ClaimedCreatorVideoPost {
  return { id: 'row', generation_id: id, publisher_id: owner, platform: 'instagram', attempt_id: 'attempt', provider_post_id: null,
    status: 'uploading', url: null, error_message: null, submitted_at: '', updated_at: '', payload: { caption: 'Caption', accountId: 'account', mediaUrl: source().video_url!, coverSeconds: 2, coverUrl: null, settings: draft().settings } }
}
beforeEach(() => { vi.resetAllMocks(); vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.test'); vi.stubEnv('POSTFORME_API_KEY', 'test'); prepare.mockResolvedValue('https://signed.test/video'); create.mockResolvedValue({ id: 'pfm-post', status: 'processed' }) })
describe('creator video source and draft boundary', () => {
  it('scopes persisted source lookup to owner and personal workspace', async () => {
    const { client, queries } = mockService({ ai_video_generations: source() })
    expect(await loadCreatorVideoSource(client, id, owner)).toEqual(source())
    expect(queries[0].filters).toEqual([['id', id], ['publisher_id', owner], ['client_workspace_id', null]])
    expect(queries[0].columns).not.toContain('display_name')
  })
  it('refuses unavailable, incomplete and preview sources', async () => {
    await expect(loadCreatorVideoSource(mockService({ ai_video_generations: null }).client, 'invalid', owner)).rejects.toMatchObject({ status: 404 })
    for (const fields of [{ status: 'processing' }, { seedance_draft_role: 'preview' }, { video_url: null }]) {
      await expect(loadCreatorVideoSource(mockService({ ai_video_generations: { ...source(), ...fields } }).client, id, owner)).rejects.toMatchObject({ status: 409 })
    }
  })
  it('rejects forged fields, duplicate destinations and disabling AI disclosure', () => {
    for (const value of [{ ...draft(), publisher_id: 'other' }, { ...draft(), platforms: ['tiktok', 'tiktok'] }, { ...draft(), settings: { ...draft().settings, tiktok: { ...draft().settings.tiktok, is_ai_generated: false } } }]) {
      expect(() => parseCreatorVideoSocialDraft(value)).toThrow()
    }
  })
  it('pins cover uploads to owner, bucket and bounded stored image', async () => {
    const { client, info } = mockService()
    const own = `${owner}/uploads/cover.png`
    expect((await validatedCreatorVideoSocialDraft(client, source(), { ...draft(), cover_path: `https://project.test/storage/v1/object/public/ai_videos/${own}` })).cover_path).toBe(own)
    expect((await validatedCreatorVideoSocialDraft(client, source(), { ...draft(), cover_path: `https://project.test/storage/v1/object/sign/ai_videos/${own}?token=temporary-upload-preview` })).cover_path).toBe(own)
    for (const path of ['other/uploads/cover.png', `${owner}/uploads/../other.png`, `${owner}/uploads/%252e%252e/cover.png`, `https://foreign.test/storage/v1/object/public/ai_videos/${own}`]) {
      await expect(validatedCreatorVideoSocialDraft(client, source(), { ...draft(), cover_path: path })).rejects.toMatchObject({ status: 422 })
    }
    info.mockResolvedValueOnce({ data: { name: own, bucketId: 'ai_videos', contentType: 'video/mp4', size: 1024 }, error: null })
    await expect(validatedCreatorVideoSocialDraft(client, source(), { ...draft(), cover_path: own })).rejects.toMatchObject({ status: 422 })
  })
  it('requires cover timestamp inside video and a server-created vertical derivative', async () => {
    const { client } = mockService()
    await expect(validatedCreatorVideoSocialDraft(client, source(), { ...draft(), cover_seconds: 8 })).rejects.toMatchObject({ status: 422 })
    await expect(validatedCreatorVideoSocialDraft(client, source(), { ...draft(), vertical_path: `${owner}/${id}-social-vertical.mp4` })).rejects.toMatchObject({ status: 422 })
  })
  it('returns a stored draft the client can send back unchanged (ENG-1657)', async () => {
    const vertical = `${owner}/${id}-social-vertical.mp4`
    const row = { ...draft(), caption: 'Saved', vertical_path: vertical, generation_id: id, publisher_id: owner, updated_at: '2026-10-25T00:00:00Z' }
    const { client } = mockService({ creator_video_social_drafts: row })
    const state = await getCreatorVideoSocialState(client, source())
    expect(state.draft).toEqual({ ...draft(), caption: 'Saved', vertical_path: vertical })
    expect(state.verticalUrl).toBe(`https://signed.test/${vertical}`)
    expect(await validatedCreatorVideoSocialDraft(client, source(), JSON.parse(JSON.stringify(state.draft)))).toEqual(state.draft)
  })
})
describe('claim and provider submission', () => {
  it('validates requested destinations, caption limits, YouTube title and configuration before claiming', async () => {
    const { client, rpc } = mockService()
    await expect(claimCreatorVideoSocialPosts(client, source(), draft(), ['youtube'])).rejects.toThrow()
    await expect(claimCreatorVideoSocialPosts(client, source(), { ...draft(), caption: 'a'.repeat(2300) })).rejects.toMatchObject({ status: 422 })
    await expect(claimCreatorVideoSocialPosts(client, source(), { ...draft(), platforms: ['youtube'], settings: { ...draft().settings, youtube: { title: '', privacy: 'public' } } })).rejects.toMatchObject({ status: 422 })
    vi.stubEnv('POSTFORME_API_KEY', '')
    await expect(claimCreatorVideoSocialPosts(client, source(), draft())).rejects.toMatchObject({ status: 503 })
    expect(rpc).not.toHaveBeenCalled()
  })
  it('captures exactly one connected personal account and server-owned immutable media in the RPC', async () => {
    const { client, queries, rpc } = mockService({ social_connections: [{ platform: 'instagram', postforme_account_id: 'account' }] })
    await claimCreatorVideoSocialPosts(client, source(), { ...draft(), caption: 'Caption' })
    expect(queries[0].filters).toEqual(expect.arrayContaining([['publisher_id', owner], ['client_workspace_id', null], ['connected', true]]))
    expect(rpc).toHaveBeenCalledWith('claim_creator_video_social_posts', expect.objectContaining({ p_generation_id: id, p_publisher_id: owner, p_posts: [expect.objectContaining({ platform: 'instagram', payload: expect.objectContaining({ accountId: 'account', caption: 'Caption', mediaUrl: source().video_url }) })] }))
    await expect(claimCreatorVideoSocialPosts(mockService({ social_connections: [{ platform: 'instagram', postforme_account_id: 'a' }, { platform: 'instagram', postforme_account_id: 'b' }] }).client, source(), draft())).rejects.toMatchObject({ status: 422 })
  })
  it('maps TikTok privacy to provider values and retains mandatory AI disclosure', () => {
    for (const [privacy, expected] of [['PUBLIC_TO_EVERYONE', 'public'], ['MUTUAL_FOLLOW_FRIENDS', 'friends'], ['SELF_ONLY', 'private']] as const) {
      const value = draft(); value.settings.tiktok.privacy = privacy
      expect(creatorVideoPlatformConfiguration('tiktok', value)).toEqual({ tiktok: expect.objectContaining({ privacy_status: expected, is_ai_generated: true }) })
    }
  })
  it('submits once with signed private media and never marks provider aggregate processed status live', async () => {
    const { client, queries } = mockService({ creator_video_social_posts: [{ id: 'row' }] })
    await submitCreatorVideoSocialPosts(client, [claimed()])
    expect(create).toHaveBeenCalledOnce()
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ social_accounts: ['account'], media: [{ url: 'https://signed.test/video', thumbnail_timestamp_ms: 2000 }], external_id: 'creator-video:attempt' }), { retry: false })
    expect(queries.map(q => q.update)).toEqual([expect.objectContaining({ provider_post_id: 'pfm-post' })])
    expect(queries[0].filters).toEqual(expect.arrayContaining([['attempt_id', 'attempt'], ['status', 'uploading'], ['provider_post_id', null]]))
  })
  it.each([undefined, 408, 409, 500, 503])('keeps ambiguous response %s uploading without resubmitting', async status => {
    const error = Object.assign(new Error('Response lost'), status ? { pfmError: { status, message: 'Response lost', isAuthError: false } } : {})
    create.mockRejectedValue(error)
    const { client, queries } = mockService()
    await submitCreatorVideoSocialPosts(client, [claimed()])
    expect(create).toHaveBeenCalledOnce(); expect(queries).toHaveLength(0)
  })
  it('fails definite account rejection and disconnects only the captured personal account', async () => {
    create.mockRejectedValue(Object.assign(new Error('Expired OAuth'), { pfmError: { status: 401, message: 'Expired OAuth', isAuthError: true } }))
    const { client, queries } = mockService({ creator_video_social_posts: [{ id: 'row' }] })
    await submitCreatorVideoSocialPosts(client, [claimed()])
    expect(queries[0].update).toMatchObject({ status: 'failed' })
    expect(queries[1].filters).toEqual([['publisher_id', owner], ['client_workspace_id', null], ['platform', 'instagram'], ['postforme_account_id', 'account']])
  })
  it('ENG-1816: a missing Post for Me key fails the post plainly instead of leaving it uploading', async () => {
    create.mockRejectedValue(new Error(POSTFORME_KEY_MISSING))
    const { client, queries } = mockService({ creator_video_social_posts: [{ id: 'row' }] })
    await submitCreatorVideoSocialPosts(client, [claimed()])
    expect(queries).toHaveLength(1)
    expect(queries[0].update).toMatchObject({ status: 'failed', error_message: POSTFORME_NOT_SET_UP_MESSAGE })
    expect(JSON.stringify(queries[0].update)).not.toContain('POSTFORME_API_KEY')
  })
  it('ENG-1816: only the exact missing-key error counts, never a lookalike', () => {
    expect(isPostformeKeyMissing(new Error(POSTFORME_KEY_MISSING))).toBe(true)
    expect(isPostformeKeyMissing(new Error('Response lost'))).toBe(false)
    expect(isPostformeKeyMissing(POSTFORME_KEY_MISSING)).toBe(false)
  })
  it('makes pre-provider preparation errors retryable without a provider call', async () => {
    prepare.mockRejectedValue(new Error('Unable to sign private media'))
    const { client, queries } = mockService({ creator_video_social_posts: [{ id: 'row' }] })
    await submitCreatorVideoSocialPosts(client, [claimed()])
    expect(create).not.toHaveBeenCalled(); expect(queries[0].update).toMatchObject({ status: 'failed' })
  })
  it('stores the YouTube limit sentence and never the project number', async () => {
    const quota = `Post for Me API error: Failed to start YouTube resumable upload session: 429 Too Many Requests. Quota exceeded for quota metric 'Video Uploads' and limit 'Video Uploads per day'. consumer project_number:823315471809. ${'shared bucket '.repeat(20)}`
    expect(quota.length).toBeGreaterThan(300)
    create.mockRejectedValue(Object.assign(new Error(quota), { pfmError: { status: 429, message: quota, isAuthError: false } }))
    const { client, queries } = mockService({ creator_video_social_posts: [{ id: 'row' }] })
    await submitCreatorVideoSocialPosts(client, [{ ...claimed(), platform: 'youtube' }])
    expect(queries[0].update).toMatchObject({ status: 'failed', error_message: YOUTUBE_DAILY_LIMIT_MESSAGE })
    expect(JSON.stringify(queries[0].update)).not.toContain('823315471809')
    expect(JSON.stringify(queries[0].update)).not.toContain('Post for Me API error')
    expect(queries.some(query => query.table === 'social_connections')).toBe(false)
  })
  it('stores a reconnect sentence when the account is gone and does not disconnect a live row', async () => {
    create.mockRejectedValue(Object.assign(new Error('Post for Me API error: Social account not found'), { pfmError: { status: 404, message: 'Social account not found', isAuthError: false } }))
    const { client, queries } = mockService({ creator_video_social_posts: [{ id: 'row' }] })
    await submitCreatorVideoSocialPosts(client, [{ ...claimed(), platform: 'youtube' }])
    expect(queries[0].update).toMatchObject({ error_message: 'This YouTube account is no longer connected. Reconnect it, then try again.' })
    expect(queries.some(query => query.table === 'social_connections')).toBe(false)
  })
  it('stores a validation sentence for an invalid request about the caption', async () => {
    create.mockRejectedValue(Object.assign(new Error('Post for Me API error: Invalid Request: caption is too long'), { pfmError: { status: 400, message: 'Invalid Request: caption is too long', isAuthError: false } }))
    const { client, queries } = mockService({ creator_video_social_posts: [{ id: 'row' }] })
    await submitCreatorVideoSocialPosts(client, [{ ...claimed(), platform: 'youtube' }])
    expect(queries[0].update).toMatchObject({ error_message: POST_VALIDATION_MESSAGE })
    expect(queries.some(query => query.table === 'social_connections')).toBe(false)
  })
  it('keeps a long unknown posting failure generic', async () => {
    const blob = `provider trace ${'detail '.repeat(80)}`
    expect(blob.length).toBeGreaterThan(300)
    create.mockRejectedValue(Object.assign(new Error(blob), { pfmError: { status: 400, message: blob, isAuthError: false } }))
    const { client, queries } = mockService({ creator_video_social_posts: [{ id: 'row' }] })
    await submitCreatorVideoSocialPosts(client, [claimed()])
    expect(queries[0].update).toMatchObject({ error_message: 'An unexpected error occurred. Please try again.' })
    expect(JSON.stringify(queries[0].update)).not.toContain('provider trace')
  })
  it('settles only the current uploading attempt and rejects external permalink hosts', async () => {
    const { client, queries } = mockService({ creator_video_social_posts: [{ id: 'row' }] })
    await settleCreatorVideoSocialPost(client, { attemptId: 'old-attempt', platform: 'instagram', status: 'completed', url: 'https://instagram.com.evil.test/video' })
    expect(queries[0].update).toMatchObject({ status: 'completed', url: null })
    expect(queries[0].filters).toEqual([['attempt_id', 'old-attempt'], ['status', 'uploading']])
  })
})
describe('ENG-2116: a brand ad posts to the brand\'s own accounts', () => {
  const brand = '7d1e7d6a-5f0a-4b8e-9a51-0c5a1b2c3d4e'
  const captioned = `${owner}/${id}-captions-1.mp4`
  const beats = [{ role: 'hook', startSec: 0, endSec: 2, text: 'Hook line' }]
  const brandSource = (options: Record<string, unknown> = {}): CreatorVideoSource => ({
    ...source(), client_workspace_id: brand,
    options: { duration: 8, adCaptions: { status: 'ready', beats, captionedStoragePath: captioned, originalStoragePath: `${owner}/video.mp4` }, ...options },
  })

  it('loads only an ad filed under this brand, from any maker', async () => {
    const { client, queries } = mockService({ ai_video_generations: brandSource() })
    expect(await loadBrandAdSource(client, id, brand)).toEqual(brandSource())
    expect(queries[0].filters).toEqual([['id', id], ['client_workspace_id', brand]])
    await expect(loadBrandAdSource(mockService().client, 'invalid', brand)).rejects.toMatchObject({ status: 404 })
    await expect(loadBrandAdSource(mockService({ ai_video_generations: { ...brandSource(), status: 'processing' } }).client, id, brand)).rejects.toMatchObject({ status: 409 })
  })

  it('claims with the brand\'s accounts, the captioned file and the brand RPC', async () => {
    const { client, queries, rpc } = mockService({ social_connections: [{ platform: 'instagram', postforme_account_id: 'brand-account' }] })
    await claimCreatorVideoSocialPosts(client, brandSource(), { ...draft(), caption: 'Caption' }, undefined, 'poster-1')
    const accounts = queries.find((q) => q.table === 'social_connections')!
    expect(accounts.filters).toEqual(expect.arrayContaining([['client_workspace_id', brand], ['connected', true]]))
    expect(accounts.filters).not.toContainEqual(['publisher_id', owner])
    expect(rpc).toHaveBeenCalledWith('claim_brand_ad_social_posts', expect.objectContaining({
      p_generation_id: id, p_publisher_id: owner, p_workspace_id: brand,
      p_posts: [expect.objectContaining({ payload: expect.objectContaining({
        accountId: 'brand-account', workspaceId: brand, posterId: 'poster-1',
        mediaUrl: `https://project.test/storage/v1/object/public/ai_videos/${owner}/${id}-captions-1.mp4`,
      }) })],
    }))
    expect(rpc).not.toHaveBeenCalledWith('claim_creator_video_social_posts', expect.anything())
  })

  it('ENG-2382: a connection that fails the check claims and posts nothing', async () => {
    const { client, rpc } = mockService({ social_connections: [{ id: 'conn-1', publisher_id: 'forger', platform: 'instagram', postforme_account_id: 'brand-account' }] })
    vi.mocked(verifyPostingConnection).mockResolvedValueOnce('not_workspace_owner')
    await expect(claimCreatorVideoSocialPosts(client, brandSource(), { ...draft(), caption: 'C' })).rejects.toMatchObject({ status: 409 })
    expect(verifyPostingConnection).toHaveBeenCalledWith(client, expect.objectContaining({ workspaceId: brand, platform: 'instagram', connection: expect.objectContaining({ id: 'conn-1' }) }))
    vi.mocked(verifyPostingConnection).mockResolvedValueOnce('unreadable')
    await expect(claimCreatorVideoSocialPosts(client, source(), { ...draft(), caption: 'C' })).rejects.toMatchObject({ status: 503 })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('waits for captions; a failed caption burn posts the clip; one still saving is refused', async () => {
    const pending = mockService({ social_connections: [{ platform: 'instagram', postforme_account_id: 'brand-account' }] })
    await expect(claimCreatorVideoSocialPosts(pending.client, brandSource({ adCaptions: { status: 'pending', beats, originalStoragePath: `${owner}/video.mp4` } }), { ...draft(), caption: 'C' }))
      .rejects.toMatchObject({ status: 409 })
    expect(pending.rpc).not.toHaveBeenCalled()
    const failedBurn = mockService({ social_connections: [{ platform: 'instagram', postforme_account_id: 'brand-account' }] })
    await claimCreatorVideoSocialPosts(failedBurn.client, brandSource({ adCaptions: { status: 'failed', beats, originalStoragePath: `${owner}/video.mp4` } }), { ...draft(), caption: 'C' })
    expect(failedBurn.rpc).toHaveBeenCalledWith('claim_brand_ad_social_posts', expect.objectContaining({
      p_posts: [expect.objectContaining({ payload: expect.objectContaining({ mediaUrl: source().video_url }) })],
    }))
    const saving = mockService({ social_connections: [{ platform: 'instagram', postforme_account_id: 'brand-account' }] })
    await expect(claimCreatorVideoSocialPosts(saving.client, brandSource({ adCaptions: { status: 'ready', beats, captionedStoragePath: 'someone-else/x.mp4' } }), { ...draft(), caption: 'C' }))
      .rejects.toMatchObject({ status: 409 })
    expect(saving.rpc).not.toHaveBeenCalled()
  })

  it('a brand ad posts as it is: no custom cover or crop from the maker\'s files', async () => {
    const { client, rpc } = mockService({ social_connections: [{ platform: 'instagram', postforme_account_id: 'brand-account' }] })
    await expect(claimCreatorVideoSocialPosts(client, brandSource(), { ...draft(), caption: 'C', cover_path: `${owner}/uploads/c.png` })).rejects.toMatchObject({ status: 422 })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('a rejected sign-in disconnects the brand\'s account, not the person\'s', async () => {
    create.mockRejectedValue(Object.assign(new Error('Expired OAuth'), { pfmError: { status: 401, message: 'Expired OAuth', isAuthError: true } }))
    const { client, queries } = mockService({ creator_video_social_posts: [{ id: 'row' }] })
    const row = claimed(); row.payload = { ...row.payload, workspaceId: brand }
    await submitCreatorVideoSocialPosts(client, [row])
    expect(queries[1].filters).toEqual([['client_workspace_id', brand], ['platform', 'instagram'], ['postforme_account_id', 'account']])
  })
})

describe('creator posting error copy', () => {
  const quota = `Failed to start YouTube resumable upload session: 429 Too Many Requests. Quota exceeded for quota metric 'Video Uploads' and limit 'Video Uploads per day'. consumer project_number:823315471809. ${'shared bucket '.repeat(20)}`
  it('maps a long YouTube quota failure to the daily limit sentence', () => {
    expect(quota.length).toBeGreaterThan(300)
    const sentence = sanitizeErrorForUser(`Post for Me API error: ${quota}`, 'youtube')
    expect(sentence).toBe(YOUTUBE_DAILY_LIMIT_MESSAGE)
    expect(sentence).not.toContain('3 pm')
    expect(sentence).not.toContain('823315471809')
    expect(sentence).not.toContain('Post for Me API error')
  })
  it('maps a removed account to a reconnect sentence for that platform', () => {
    expect(sanitizeErrorForUser('Post for Me API error: Invalid Request', 'youtube')).toBe(POST_VALIDATION_MESSAGE)
    expect(sanitizeErrorForUser('Social account not found', 'instagram')).toBe('This Instagram account is no longer connected. Reconnect it, then try again.')
    for (const [platform, label] of [['facebook', 'Facebook'], ['tiktok', 'TikTok'], ['x', 'X'], ['linkedin', 'LinkedIn']] as const) {
      expect(sanitizeErrorForUser('disconnected account', platform)).toBe(`This ${label} account is no longer connected. Reconnect it, then try again.`)
    }
    expect(sanitizeErrorForUser('429 Too Many Requests', 'instagram')).toBe('429 Too Many Requests')
  })
  it('keeps a long unknown blob generic', () => {
    const blob = `provider trace ${'detail '.repeat(80)}`
    expect(blob.length).toBeGreaterThan(300)
    expect(sanitizeErrorForUser(blob, 'youtube')).toBe('An unexpected error occurred. Please try again.')
    expect(sanitizeErrorForUser(`{${'raw '.repeat(20)}`, 'youtube')).toBe('An unexpected error occurred. Please try again.')
  })
})
describe('provider account presence', () => {
  const row = { platform: 'youtube', connected: true, postforme_account_id: 'spc_missing' }
  it('asks for reconnect when the account id is absent or the status is not connected', async () => {
    expect(accountNeedsReconnect('spc_missing', [{ id: 'spc_other', status: 'connected' }])).toBe(true)
    expect(accountNeedsReconnect('spc_live', [{ id: 'spc_live', status: 'disconnected' }])).toBe(true)
    expect(accountNeedsReconnect('spc_live', { id: 'spc_live', status: 'revoked' })).toBe(true)
    expect(accountNeedsReconnect('spc_live', [{ id: 'spc_live', status: 'connected' }])).toBe(false)
    expect(accountNeedsReconnect('spc_live', null)).toBe(false)
    expect(accountNeedsReconnect(null, [{ id: 'spc_other', status: 'connected' }])).toBe(true)
    const full = Array.from({ length: 100 }, (_, index) => ({ id: `spc_${index}`, status: 'connected' }))
    expect(await collectStalePlatforms([row], full)).toEqual([])
    expect(await collectStalePlatforms([row], full, async () => null)).toEqual(['youtube'])
    expect(await collectStalePlatforms([row], full, async () => ({ id: 'spc_missing', status: 'connected' }))).toEqual([])
    expect(await collectStalePlatforms([row], [{ id: 'spc_other', status: 'connected' }])).toEqual(['youtube'])
    expect(await collectStalePlatforms([{ ...row, connected: false }], [])).toEqual([])
  })
})
