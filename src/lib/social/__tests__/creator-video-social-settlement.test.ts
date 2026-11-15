import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
const { settle, attach, notify, alert } = vi.hoisted(() => ({ settle: vi.fn(), attach: vi.fn(), notify: vi.fn(), alert: vi.fn() }))
vi.mock('../creator-video-social', async importOriginal => ({ ...await importOriginal<typeof import('../creator-video-social')>(), settleCreatorVideoSocialPost: settle, attachCreatorVideoProviderId: attach }))
vi.mock('../post-helpers', async importOriginal => ({ ...await importOriginal<typeof import('../post-helpers')>(), notifyPublisher: notify }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: alert }))
import { creatorVideoSocialPermalink, handleCreatorVideoSocialWebhook, reconcileCreatorVideoSocialPosts } from '../creator-video-social-settlement'
import { POST_VALIDATION_MESSAGE, YOUTUBE_DAILY_LIMIT_MESSAGE } from '../post-helpers'

const attempt = '731e3250-4faf-4357-9b42-557513344a86'
const sample = () => ({ generation_id: 'gen-1', publisher_id: 'owner', platform: 'instagram', attempt_id: attempt,
  provider_post_id: 'pfm-1', status: 'uploading', url: null, submitted_at: new Date(Date.now() - 40 * 60_000).toISOString(), updated_at: new Date(Date.now() - 40 * 60_000).toISOString(), payload: { accountId: 'account-1' } })
function service(row: ReturnType<typeof sample>, error: Record<string, unknown> | null = null) {
  const queries: { table: string; filters: unknown[][]; update?: unknown; order?: unknown[]; signal?: AbortSignal }[] = []
  const client = { from(table: string) {
    const query: typeof queries[number] = { table, filters: [] }; queries.push(query)
    const result = () => ({ data: error ? null : [row], error })
    const chain = { select: () => chain, update: (value: unknown) => { query.update = value; return chain },
      eq: (...args: unknown[]) => { query.filters.push(args); return chain }, is: (...args: unknown[]) => { query.filters.push(args); return chain },
      abortSignal: (signal: AbortSignal) => { query.signal = signal; return chain }, gte: () => chain, order: (...args: unknown[]) => { query.order = args; return chain }, limit: () => chain, maybeSingle: async () => ({ data: error ? null : row, error }),
      then: (resolve: (value: unknown) => unknown) => resolve(result()),
    }; return chain
  } } as unknown as SupabaseClient
  return { client, queries }
}
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
beforeEach(() => {
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.stubEnv('POSTFORME_API_KEY', 'test')
  settle.mockReset().mockResolvedValue(true); attach.mockReset().mockResolvedValue(true); notify.mockReset(); alert.mockReset()
})
describe('creator video settlement', () => {
  it('accepts documented account results without a platform field and preserves the account scope on disconnect', async () => {
    const { client, queries } = service(sample())
    expect(await handleCreatorVideoSocialWebhook(client, { post_id: 'pfm-1', social_account_id: 'account-1', success: false, error: { message: 'OAuth token expired' } })).toBe(true)
    expect(settle).toHaveBeenCalledWith(client, expect.objectContaining({ attemptId: attempt, platform: 'instagram', status: 'failed', errorMessage: 'OAuth token expired' }))
    expect(queries.find(query => query.table === 'social_connections')?.filters).toEqual(expect.arrayContaining([
      ['publisher_id', 'owner'], ['client_workspace_id', null], ['postforme_account_id', 'account-1'],
    ]))
    expect(notify).toHaveBeenCalledTimes(1)
  })
  it('ENG-2116: a brand ad tells the person who posted it and disconnects the brand\'s account', async () => {
    const row = { ...sample(), payload: { accountId: 'account-1', workspaceId: 'brand-1', posterId: 'customer-1' } }
    const { client, queries } = service(row as ReturnType<typeof sample>)
    expect(await handleCreatorVideoSocialWebhook(client, { post_id: 'pfm-1', social_account_id: 'account-1', success: false, error: { message: 'OAuth token expired' } })).toBe(true)
    expect(queries.find(query => query.table === 'social_connections')?.filters).toEqual(expect.arrayContaining([
      ['client_workspace_id', 'brand-1'], ['postforme_account_id', 'account-1'],
    ]))
    expect(notify).toHaveBeenCalledWith(client, expect.objectContaining({ publisherId: 'customer-1' }))
  })
  it('turns a long YouTube quota result into the daily limit sentence', async () => {
    const quota = `Failed to start YouTube resumable upload session: 429 Too Many Requests. Quota exceeded for quota metric 'Video Uploads' and limit 'Video Uploads per day'. consumer project_number:823315471809. ${'shared bucket '.repeat(20)}`
    const row = sample(); row.platform = 'youtube'
    const { client, queries } = service(row)
    expect(await handleCreatorVideoSocialWebhook(client, { post_id: 'pfm-1', social_account_id: 'account-1', success: false, error: quota })).toBe(true)
    const sentence = YOUTUBE_DAILY_LIMIT_MESSAGE
    expect(settle).toHaveBeenCalledWith(client, expect.objectContaining({ status: 'failed', errorMessage: sentence }))
    expect(notify).toHaveBeenCalledWith(client, expect.objectContaining({ message: sentence }))
    expect(JSON.stringify(settle.mock.calls)).not.toContain('823315471809')
    expect(JSON.stringify(notify.mock.calls)).not.toContain('Post for Me API error')
    expect(queries.find(query => query.table === 'social_connections')).toBeUndefined()
  })
  it('turns a missing account into a reconnect sentence without disconnecting the row', async () => {
    const row = sample(); row.platform = 'youtube'
    const { client, queries } = service(row)
    await handleCreatorVideoSocialWebhook(client, { post_id: 'pfm-1', social_account_id: 'account-1', success: false, error: { message: 'Social account not found' } })
    const sentence = 'This YouTube account is no longer connected. Reconnect it, then try again.'
    expect(settle).toHaveBeenCalledWith(client, expect.objectContaining({ errorMessage: sentence }))
    expect(notify).toHaveBeenCalledWith(client, expect.objectContaining({ message: sentence }))
    expect(queries.find(query => query.table === 'social_connections')).toBeUndefined()
  })
  it('keeps a long unknown provider result generic', async () => {
    const blob = `provider trace ${'detail '.repeat(80)}`
    expect(blob.length).toBeGreaterThan(300)
    const row = sample(); row.platform = 'youtube'
    const { client } = service(row)
    await handleCreatorVideoSocialWebhook(client, { post_id: 'pfm-1', social_account_id: 'account-1', success: false, error: blob })
    const sentence = 'An unexpected error occurred. Please try again.'
    expect(settle).toHaveBeenCalledWith(client, expect.objectContaining({ errorMessage: sentence }))
    expect(notify).toHaveBeenCalledWith(client, expect.objectContaining({ message: sentence }))
    expect(JSON.stringify(notify.mock.calls)).not.toContain('provider trace')
  })
  it('rejects another account or platform and never treats processed aggregate status as live', async () => {
    const { client } = service(sample())
    await handleCreatorVideoSocialWebhook(client, { post_id: 'pfm-1', social_account_id: 'other', success: true })
    await handleCreatorVideoSocialWebhook(client, { post_id: 'pfm-1', social_account_id: 'account-1', platform: 'youtube', success: true })
    await handleCreatorVideoSocialWebhook(client, { id: 'pfm-1', social_account_id: 'account-1', status: 'processed' }, 'social.post.updated')
    expect(settle).not.toHaveBeenCalled()
  })
  it('ignores a superseded provider attempt and uses CAS for repeated result notifications', async () => {
    const { client } = service(sample())
    await handleCreatorVideoSocialWebhook(client, { external_id: `creator-video:${attempt}`, post_id: 'old-pfm', social_account_id: 'account-1', success: true })
    expect(settle).not.toHaveBeenCalled()
    settle.mockResolvedValue(false)
    await handleCreatorVideoSocialWebhook(client, { post_id: 'pfm-1', social_account_id: 'account-1', success: true, platform_data: { url: 'https://instagram.com/reel/123' } })
    expect(notify).not.toHaveBeenCalled()
  })
  it('backfills a late validated permalink without sending another notification', async () => {
    const row = sample(); row.status = 'completed'
    const { client, queries } = service(row)
    await handleCreatorVideoSocialWebhook(client, { post_id: 'pfm-1', social_account_id: 'account-1', success: true, platform_data: { url: 'https://instagram.com/reel/late' } })
    expect(queries.find(query => query.update)?.update).toEqual({ url: 'https://instagram.com/reel/late' })
    expect(queries.find(query => query.update)?.filters).toContainEqual(['attempt_id', attempt])
    expect(queries.find(query => query.update)?.filters).toContainEqual(['url', null])
    expect(notify).not.toHaveBeenCalled()
  })
  it('escalates old incomplete results while leaving them uploading', async () => {
    const { client } = service(sample())
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response({ id: 'pfm-1', external_id: `creator-video:${attempt}`, social_accounts: [{ id: 'account-1' }], status: 'processed' }))
      .mockResolvedValueOnce(response({ data: [] })))
    expect(await reconcileCreatorVideoSocialPosts(client, { deadlineMs: Date.now() + 8000 })).toMatchObject({ completed: 0, failed: 0 })
    expect(settle).not.toHaveBeenCalled(); expect(alert).toHaveBeenCalledTimes(1)
  })
  it('polls documented account objects and cross-checks returned result post/account IDs', async () => {
    const { client } = service(sample())
    const fetcher = vi.fn().mockResolvedValueOnce(response({ id: 'pfm-1', external_id: `creator-video:${attempt}`, social_accounts: [{ id: 'account-1' }], status: 'processed' }))
      .mockResolvedValueOnce(response({ data: [{ post_id: 'pfm-1', social_account_id: 'account-1', success: true, platform_data: { url: 'https://instagram.com/reel/123' } }] }))
    vi.stubGlobal('fetch', fetcher)
    expect(await reconcileCreatorVideoSocialPosts(client, { deadlineMs: Date.now() + 8000 })).toMatchObject({ completed: 1 })
    expect(settle).toHaveBeenCalledWith(client, expect.objectContaining({ url: 'https://instagram.com/reel/123', status: 'completed' }))
    expect(fetcher.mock.calls[1][0]).toContain('social_account_id=account-1')
  })
  it('rotates even unsuccessful observations so old pending attempts cannot starve later posts', async () => {
    const row = sample()
    const { client, queries } = service(row)
    const fetcher = vi.fn(async () => {
      const touch = queries.find(query => query.update)
      expect(touch?.update).toEqual({ updated_at: expect.any(String) })
      expect(Date.parse((touch!.update as { updated_at: string }).updated_at)).toBeGreaterThan(Date.parse(row.updated_at))
      expect(touch?.filters).toEqual(expect.arrayContaining([
        ['attempt_id', attempt], ['status', 'uploading'], ['updated_at', row.updated_at],
      ]))
      expect(touch?.signal).toBeInstanceOf(AbortSignal)
      throw new Error('provider unavailable')
    })
    vi.stubGlobal('fetch', fetcher)
    expect(await reconcileCreatorVideoSocialPosts(client, { deadlineMs: Date.now() + 8000 })).toMatchObject({ scanned: 1, errors: 1 })
    expect(queries[0].order).toEqual(['updated_at', { ascending: true }])
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(settle).not.toHaveBeenCalled()
  })
  it('keeps an ambiguous provider lookup uploading and never retries submission', async () => {
    const row = sample(); row.provider_post_id = null as unknown as string
    const { client } = service(row)
    const fetcher = vi.fn().mockRejectedValue(new Error('network'))
    vi.stubGlobal('fetch', fetcher)
    const summary = await reconcileCreatorVideoSocialPosts(client, { deadlineMs: Date.now() + 8000 })
    expect(summary.errors).toBe(1); expect(settle).not.toHaveBeenCalled(); expect(attach).not.toHaveBeenCalled()
    expect(alert).toHaveBeenCalledTimes(1); expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('requires a provider empty answer before making an old unknown attempt retryable', async () => {
    const row = sample(); row.provider_post_id = null as unknown as string
    const { client } = service(row)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ data: [] })))
    expect(await reconcileCreatorVideoSocialPosts(client, { deadlineMs: Date.now() + 8000 })).toMatchObject({ failed: 1 })
    expect(settle).toHaveBeenCalledWith(client, expect.objectContaining({ status: 'failed' }))
  })
  it('adopts a lost submission using its immutable attempt and captured account', async () => {
    const row = sample(); row.provider_post_id = null as unknown as string
    const { client } = service(row)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response({ data: [{ id: 'pfm-found', external_id: `creator-video:${attempt}`, social_accounts: [{ id: 'account-1' }] }] }))
      .mockResolvedValueOnce(response({ data: [{ post_id: 'pfm-found', social_account_id: 'wrong-account', success: true }] })))
    expect(await reconcileCreatorVideoSocialPosts(client, { deadlineMs: Date.now() + 8000 })).toMatchObject({ adopted: 1, completed: 0 })
    expect(attach).toHaveBeenCalledWith(client, expect.objectContaining({ attemptId: attempt, providerPostId: 'pfm-found' }))
    expect(settle).not.toHaveBeenCalled()
  })
  it('does no provider work after its budget and tolerates the migration not being applied', async () => {
    const { client } = service(sample(), { code: '42P01' })
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher)
    expect(await reconcileCreatorVideoSocialPosts(client, { deadlineMs: Date.now() - 1 })).toMatchObject({ scanned: 0 })
    expect(await reconcileCreatorVideoSocialPosts(client, { deadlineMs: Date.now() + 8000 })).toMatchObject({ scanned: 0 })
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('permits only HTTPS platform permalinks without userinfo or lookalike hosts', () => {
    expect(creatorVideoSocialPermalink('https://www.instagram.com/reel/a', 'instagram')).toContain('/reel/a')
    for (const url of ['http://instagram.com/a', 'https://instagram.com.evil.test/a', 'https://user:pass@instagram.com/a', 'javascript:alert(1)']) expect(creatorVideoSocialPermalink(url, 'instagram')).toBeNull()
  })
})
