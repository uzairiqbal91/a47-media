import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fetchMock = vi.fn()

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockReset()
  vi.stubEnv('POSTIZ_BASE_URL', 'https://postiz.example.com/api/public/v1')
  vi.stubEnv('POSTIZ_API_KEY', 'test-postiz-key')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('postiz-client', () => {
  it('sends the API key with no Bearer prefix', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ url: 'https://instagram.com/oauth' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const { getConnectUrl } = await import('../postiz-client')
    const out = await getConnectUrl('instagram')
    expect(out.url).toContain('instagram.com')
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://postiz.example.com/api/public/v1/social/instagram')
    expect((init.headers as Record<string, string>).Authorization).toBe('test-postiz-key')
  })

  it('uploads from a URL then creates a now post with image id and path', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'img-1', path: 'https://uploads.example/a.jpg' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify([{ postId: 'post-99' }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    const { uploadFromUrl, createPost } = await import('../postiz-client')
    const media = await uploadFromUrl('https://signed.example/photo.jpg')
    expect(media).toEqual({ id: 'img-1', path: 'https://uploads.example/a.jpg' })
    const created = await createPost({
      integrationId: 'int-1',
      providerType: 'instagram',
      content: 'Hello',
      images: [{ id: media.id, path: media.path }],
      settings: { post_type: 'post' },
    })
    expect(created.postId).toBe('post-99')
    const createInit = fetchMock.mock.calls[1][1] as RequestInit
    expect(JSON.parse(String(createInit.body))).toMatchObject({
      type: 'now',
      posts: [{
        integration: { id: 'int-1' },
        value: [{ content: 'Hello', image: [{ id: 'img-1', path: 'https://uploads.example/a.jpg' }] }],
        settings: { __type: 'instagram', post_type: 'post' },
      }],
    })
  })

  it('lists posts and returns ERROR / PUBLISHED state', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({
        posts: [
          { id: 'p1', state: 'PUBLISHED', releaseURL: 'https://instagram.com/p/1' },
          { id: 'p2', state: 'ERROR', error: 'Account banned' },
        ],
      }), { status: 200, headers: { 'content-type': 'application/json' } }),
    )
    const { listPosts } = await import('../postiz-client')
    const posts = await listPosts(new Date('2026-10-01T00:00:00Z'), new Date('2026-10-02T00:00:00Z'))
    expect(posts.map((p) => p.state)).toEqual(['PUBLISHED', 'ERROR'])
  })

  it('maps a 401 onto a determinate Postiz error and does not retry', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'unrecognised key' }), { status: 401 }),
    )
    const { listIntegrations, extractPostizError } = await import('../postiz-client')
    const err = await listIntegrations().catch((e: unknown) => e)
    expect(extractPostizError(err)).toMatchObject({ status: 401, isAuthError: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('treats a create response with no id as indeterminate', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify([{ integration: 'int-1' }]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const { createPost, extractPostizError } = await import('../postiz-client')
    const err = await createPost({
      integrationId: 'int-1',
      providerType: 'instagram',
      content: 'Hello',
      images: [],
      settings: { post_type: 'post' },
    }).catch((e: unknown) => e)
    expect(extractPostizError(err)).toBeNull()
    expect((err as Error).message).toMatch(/no id/)
  })

  it('refuses to call Postiz Cloud even if env points there', async () => {
    vi.stubEnv('POSTIZ_BASE_URL', 'https://api.postiz.com/public/v1')
    const { listIntegrations } = await import('../postiz-client')
    await expect(listIntegrations()).rejects.toThrow(/self-hosted/)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
