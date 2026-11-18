import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/social/postforme-client', async (io) => ({
  ...(await io<typeof import('@/lib/social/postforme-client')>()),
  createPost: vi.fn(),
}))
vi.mock('@/lib/social/postiz-client', async (io) => ({
  ...(await io<typeof import('@/lib/social/postiz-client')>()),
  createPost: vi.fn(),
  findIntegration: vi.fn(),
  uploadFromUrl: vi.fn(),
}))
vi.mock('@/lib/social/prepare-media', async (io) => ({
  ...(await io<typeof import('@/lib/social/prepare-media')>()),
  prepareMediaForPostForMe: vi.fn(async (url: string) => `${url}?signed=1`),
}))
vi.mock('@/lib/net/safe-fetch', async (io) => ({
  ...(await io<typeof import('@/lib/net/safe-fetch')>()),
  safeFetch: vi.fn(async () => new Response(null, { status: 200 })),
}))
vi.mock('@/lib/social/post-helpers', async (io) => ({
  ...(await io<typeof import('@/lib/social/post-helpers')>()),
  handlePostFailure: vi.fn(),
}))

import { createPost as createPfmPost } from '@/lib/social/postforme-client'
import { createPost as createPostizPost, findIntegration, uploadFromUrl } from '@/lib/social/postiz-client'
import { submitPublish, type PreparedPublish } from '@/lib/social/publish-headless'

function service(options?: { stampRows?: number }) {
  const updates: Array<Record<string, unknown>> = []
  const stampRows = options?.stampRows ?? 1
  const client = {
    from() {
      const builder: Record<string, unknown> = {}
      builder.update = (payload: Record<string, unknown>) => {
        updates.push(payload)
        return builder
      }
      builder.eq = () => builder
      builder.select = () => builder
      builder.then = (resolve: (value: { data: Array<{ content_output_id: string }>; error: null }) => unknown) =>
        Promise.resolve(resolve({
          data: stampRows > 0 ? [{ content_output_id: 'co-1' }] : [],
          error: null,
        }))
      return builder
    },
  }
  return { client, updates }
}

function prepared(client: ReturnType<typeof service>['client']): PreparedPublish {
  return {
    ok: true,
    service: client as never,
    input: {
      contentOutputId: 'co-1',
      workspaceId: 'ws-1',
      platform: 'instagram',
      actorUserId: 'actor',
      publisherUserId: 'owner',
      reason: { kind: 'operator' },
    },
    output: {
      id: 'co-1',
      content: 'CAROUSEL_FORMAT',
      generated_image_urls: ['https://cdn.example/a.png'],
    } as never,
    gatedWorkspaceId: 'ws-1',
    platform: 'instagram',
    postType: 'single_photo',
    slideIndex: null,
    caption: 'Hello from Postiz',
    sourcesOmitted: false,
    pfmAccountId: 'int-1',
    postRowId: 'row-1',
    publisherId: 'owner',
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  vi.mocked(findIntegration).mockResolvedValue({ id: 'int-1', identifier: 'instagram' })
  vi.mocked(uploadFromUrl).mockResolvedValue({ id: 'img-1', path: 'https://uploads.example/a.png' })
  vi.mocked(createPostizPost).mockResolvedValue({ postId: 'pz-1' })
  vi.mocked(createPfmPost).mockResolvedValue({
    id: 'sp_1',
    caption: '',
    status: 'processing',
    social_accounts: ['acct-1'],
  })
})

describe('submitPublish vendor switch', () => {
  it('stays on Post for Me when Postiz env is unset', async () => {
    const { client, updates } = service()
    const result = await submitPublish(prepared(client))
    expect(result).toMatchObject({ ok: true, externalId: 'sp_1' })
    expect(createPfmPost).toHaveBeenCalledTimes(1)
    expect(createPostizPost).not.toHaveBeenCalled()
    expect(updates.some((u) => (u.payload as { postforme_post_id?: string } | undefined)?.postforme_post_id === 'sp_1')).toBe(true)
  })

  it('uploads then creates on Postiz when both env vars are set', async () => {
    vi.stubEnv('POSTIZ_BASE_URL', 'https://postiz.example.com/api/public/v1')
    vi.stubEnv('POSTIZ_API_KEY', 'key')
    const { client, updates } = service()
    const result = await submitPublish(prepared(client))
    expect(result).toMatchObject({ ok: true, externalId: 'pz-1' })
    expect(createPfmPost).not.toHaveBeenCalled()
    expect(uploadFromUrl).toHaveBeenCalledWith('https://cdn.example/a.png?signed=1')
    expect(createPostizPost).toHaveBeenCalledWith(expect.objectContaining({
      integrationId: 'int-1',
      providerType: 'instagram',
      content: 'Hello from Postiz',
      images: [{ id: 'img-1', path: 'https://uploads.example/a.png' }],
    }))
    expect(updates.some((u) => (u.payload as { provider?: string } | undefined)?.provider === 'postiz')).toBe(true)
    expect(updates.some((u) => (u.payload as { postiz_post_id?: string } | undefined)?.postiz_post_id === 'pz-1')).toBe(true)
  })

  it('does not create when the Postiz attempt could not be recorded', async () => {
    vi.stubEnv('POSTIZ_BASE_URL', 'https://postiz.example.com/api/public/v1')
    vi.stubEnv('POSTIZ_API_KEY', 'key')
    const { client } = service({ stampRows: 0 })
    const result = await submitPublish(prepared(client))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.submitted).toBeUndefined()
    expect(createPostizPost).not.toHaveBeenCalled()
  })

  it('does not create when the stored account is not a Postiz channel', async () => {
    vi.stubEnv('POSTIZ_BASE_URL', 'https://postiz.example.com/api/public/v1')
    vi.stubEnv('POSTIZ_API_KEY', 'key')
    vi.mocked(findIntegration).mockResolvedValueOnce(null)
    const { client } = service()
    const result = await submitPublish(prepared(client))
    expect(result.ok).toBe(false)
    expect(createPostizPost).not.toHaveBeenCalled()
    expect(uploadFromUrl).not.toHaveBeenCalled()
  })

  it('treats a lost Postiz create as indeterminate', async () => {
    vi.stubEnv('POSTIZ_BASE_URL', 'https://postiz.example.com/api/public/v1')
    vi.stubEnv('POSTIZ_API_KEY', 'key')
    vi.mocked(createPostizPost).mockRejectedValueOnce(
      Object.assign(new DOMException('The operation was aborted', 'TimeoutError')),
    )
    const { client, updates } = service()
    const result = await submitPublish(prepared(client))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.submitted).toBe('unknown')
    expect(updates.some((u) => u.status === 'failed')).toBe(false)
  })
})
