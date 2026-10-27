import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * Compliance takedown must never report a post as deleted when it is still live.
 *
 * Since ENG-89, a linkedin/x `content_output_posts.external_id` is a Post for Me
 * post id (`sp_...`), not a LinkedIn URN or a tweet id. If such a post is routed
 * to the retired direct-delete path, LinkedIn/X 404 on an id they never issued —
 * and 404 is deliberately treated as "already gone" (idempotent retract) — so the
 * retract would record a takedown that never happened while the post stayed live.
 *
 * The guard therefore keys on the POST's provenance, not on whether the owner
 * still happens to hold a legacy OAuth token.
 */

vi.mock('@/lib/social/oauth-tokens-storage', () => ({
  OAUTH_TOKENS_BUCKET: 'oauth_tokens',
  downloadTokenData: vi.fn(async () => ({ access_token: 'legacy-token', expires_at: 9_999_999_999 })),
}))

import { downloadTokenData } from '@/lib/social/oauth-tokens-storage'
import { deletePlatformPost } from '@/lib/social/platform-delete'

const client = {} as never

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('compliance takedown routes by post provenance, not token presence', () => {
  it('never calls the LinkedIn API for a Post for Me post, even with a valid legacy token', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    const outcome = await deletePlatformPost(client, 'linkedin', 'owner-1', 'sp_gGk86cWl1AY2KsItpQix', {
      postforme_post_id: 'sp_gGk86cWl1AY2KsItpQix',
    })

    // The critical assertion: NOT { deleted: true }. A false success here would
    // make retractPiece omit the channel from `stillLive`.
    expect(outcome.deleted).toBe(false)
    expect(outcome.error).toMatch(/manual takedown required/)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(downloadTokenData).not.toHaveBeenCalled()
  })

  it('never calls the X API for a Post for Me tweet', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    const outcome = await deletePlatformPost(client, 'x', 'owner-1', 'sp_mZQqT27BSPxllpIqo37NA', {
      postforme_post_id: 'sp_mZQqT27BSPxllpIqo37NA',
    })

    expect(outcome.deleted).toBe(false)
    expect(outcome.error).toMatch(/manual takedown required/)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('detects Post for Me provenance from the sp_ prefix when payload is absent', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)

    const outcome = await deletePlatformPost(client, 'linkedin', 'owner-1', 'sp_legacyPayloadMissing', null)

    expect(outcome.deleted).toBe(false)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('still deletes a LEGACY direct-integration LinkedIn post through the LinkedIn API', async () => {
    const fetchSpy = vi.fn(async (_url: unknown, _init?: unknown) => ({ ok: true, status: 200, text: async () => '' }))
    vi.stubGlobal('fetch', fetchSpy)

    const outcome = await deletePlatformPost(client, 'linkedin', 'owner-1', 'urn:li:share:12345', null)

    expect(outcome).toEqual({ deleted: true })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(String(fetchSpy.mock.calls[0][0])).toContain('api.linkedin.com/rest/posts/')
  })

  it('still deletes a LEGACY tweet through the X API', async () => {
    const fetchSpy = vi.fn(async (_url: unknown, _init?: unknown) => ({ ok: true, status: 200, text: async () => '' }))
    vi.stubGlobal('fetch', fetchSpy)

    const outcome = await deletePlatformPost(client, 'x', 'owner-1', '2044796765631877265', null)

    expect(outcome).toEqual({ deleted: true })
    expect(String(fetchSpy.mock.calls[0][0])).toContain('api.x.com/2/tweets/')
  })

  it('reports manual takedown for the four Post for Me-only platforms', async () => {
    const outcome = await deletePlatformPost(client, 'instagram', 'owner-1', 'sp_whatever', null)
    expect(outcome.deleted).toBe(false)
    expect(outcome.error).toMatch(/manual takedown required/)
  })

  it('calendar-deletes a Postiz post and still reports the live post as up', async () => {
    vi.stubEnv('POSTIZ_BASE_URL', 'https://postiz.example.com/api/public/v1')
    vi.stubEnv('POSTIZ_API_KEY', 'key')
    const fetchSpy = vi.fn(async (url: unknown) => new Response(JSON.stringify({ id: 'pz-1' }), { status: 200, headers: { 'x-url': String(url) } }))
    vi.stubGlobal('fetch', fetchSpy)

    const outcome = await deletePlatformPost(client, 'instagram', 'owner-1', 'pz-1', {
      provider: 'postiz',
      postiz_post_id: 'pz-1',
    })

    expect(outcome.deleted).toBe(false)
    expect(outcome.error).toMatch(/Postiz does not remove the live post/)
    expect(fetchSpy).toHaveBeenCalled()
    expect(String(fetchSpy.mock.calls[0][0])).toContain('/posts/pz-1')
    vi.unstubAllEnvs()
  })
})
