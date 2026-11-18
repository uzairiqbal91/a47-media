import { createServer, type Server } from 'http'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/social/prepare-media', async (io) => ({
  ...(await io<typeof import('@/lib/social/prepare-media')>()),
  prepareMediaForPostForMe: vi.fn(async (url: string) => url),
}))
vi.mock('@/lib/net/safe-fetch', async (io) => ({
  ...(await io<typeof import('@/lib/net/safe-fetch')>()),
  safeFetch: vi.fn(async () => new Response(null, { status: 200 })),
}))

import { createPost, getConnectUrl, uploadFromUrl } from '@/lib/social/postiz-client'
import { submitPublish, type PreparedPublish } from '@/lib/social/publish-headless'

/**
 * Talks to a local socket. Nothing here can reach a social network.
 */
describe('Postiz client against a local server', () => {
  let server: Server
  let base: string
  const seen: Array<{ method: string; url: string; authorization: string; body: unknown }> = []

  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk) => chunks.push(chunk as Buffer))
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8')
        const path = (req.url ?? '').replace(/^\/api\/public\/v1/, '')
        seen.push({
          method: req.method ?? '',
          url: path,
          authorization: req.headers.authorization ?? '',
          body: raw ? JSON.parse(raw) as unknown : null,
        })
        if (path.startsWith('/social/')) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ url: 'http://127.0.0.1/oauth-mock' }))
          return
        }
        if (path === '/upload-from-url') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ id: 'media-1', path: 'http://127.0.0.1/media-1' }))
          return
        }
        if (path === '/posts' && req.method === 'POST') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify([{ postId: 'local-post-1', integration: 'int-1' }]))
          return
        }
        res.writeHead(404)
        res.end()
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('no port')
    base = `http://127.0.0.1:${address.port}/api/public/v1`
    vi.stubEnv('POSTIZ_BASE_URL', base)
    vi.stubEnv('POSTIZ_API_KEY', 'local-proof-key')
  })

  afterAll(async () => {
    vi.unstubAllEnvs()
    await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()))
  })

  it('connects, uploads, and creates on the local server only', async () => {
    const connect = await getConnectUrl('instagram')
    expect(connect.url).toBe('http://127.0.0.1/oauth-mock')
    const media = await uploadFromUrl('https://signed.example/reel.mp4')
    const created = await createPost({
      integrationId: 'int-1',
      providerType: 'instagram',
      content: 'Dry run',
      images: [{ id: media.id, path: media.path, thumbnailTimestamp: 1500 }],
      settings: { post_type: 'post' },
    })
    expect(created.postId).toBe('local-post-1')
    expect(seen.map((call) => call.url)).toEqual([
      '/social/instagram',
      '/upload-from-url',
      '/posts',
    ])
    expect(seen.every((call) => call.authorization === 'local-proof-key')).toBe(true)
    expect(seen.every((call) => !String(call.url).includes('postforme'))).toBe(true)
    expect(seen[2]?.body).toMatchObject({
      type: 'now',
      posts: [{
        integration: { id: 'int-1' },
        value: [{
          content: 'Dry run',
          image: [{ id: 'media-1', path: 'http://127.0.0.1/media-1', thumbnailTimestamp: 1500 }],
        }],
        settings: { __type: 'instagram', post_type: 'post' },
      }],
    })
  })

  it('keeps the existing publisher on Post for Me when Postiz is unset', async () => {
    vi.stubEnv('POSTIZ_BASE_URL', '')
    vi.stubEnv('POSTIZ_API_KEY', '')
    vi.stubEnv('POSTFORME_API_KEY', 'local-proof-not-sent')
    const calls: string[] = []
    const before = seen.length
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(String(url))
      return new Response(JSON.stringify({
        id: 'sp_local',
        caption: '',
        status: 'processing',
        social_accounts: ['acct-1'],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }))

    const updates: Array<Record<string, unknown>> = []
    const client = {
      from() {
        const builder: Record<string, unknown> = {}
        builder.update = (payload: Record<string, unknown>) => {
          updates.push(payload)
          return builder
        }
        builder.eq = () => builder
        builder.select = () => builder
        builder.then = (resolve: (value: { data: unknown[]; error: null }) => unknown) =>
          Promise.resolve(resolve({ data: [{ content_output_id: 'co-1' }], error: null }))
        return builder
      },
    }
    const prepared: PreparedPublish = {
      ok: true,
      service: client as never,
      input: {
        contentOutputId: 'co-1',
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
      gatedWorkspaceId: null,
      platform: 'instagram',
      postType: 'single_photo',
      slideIndex: null,
      caption: 'Existing path',
      sourcesOmitted: false,
      pfmAccountId: 'sa_existing',
      postRowId: 'row-1',
      publisherId: 'owner',
    }

    const result = await submitPublish(prepared)
    expect(result).toMatchObject({ ok: true, externalId: 'sp_local' })
    expect(calls).toEqual(['https://api.postforme.dev/v1/social-posts'])
    expect(seen.length).toBe(before)
    expect(updates.some((row) => (row.payload as { postforme_post_id?: string } | undefined)?.postforme_post_id === 'sp_local')).toBe(true)
    vi.unstubAllGlobals()
  })
})
