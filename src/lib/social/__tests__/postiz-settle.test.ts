import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/social/postiz-client', () => ({
  listPosts: vi.fn(),
}))

vi.mock('@/lib/social/post-helpers', async (io) => {
  const actual = await io<typeof import('@/lib/social/post-helpers')>()
  return {
    ...actual,
    markPostCompleted: vi.fn(),
    markPostFailed: vi.fn(),
    notifyPublisher: vi.fn(),
  }
})

import { listPosts } from '@/lib/social/postiz-client'
import { markPostCompleted } from '@/lib/social/post-helpers'
import { postizPostIdFromRow, settlePostizPosts } from '../postiz-settle'
import { isPostformePostPayload, isPostizPostPayload } from '../social-post-payload'

describe('post provenance keys', () => {
  it('reads a Postiz post id from payload without a migration', () => {
    expect(isPostizPostPayload({ provider: 'postiz', postiz_post_id: 'abc' })).toBe(true)
    expect(postizPostIdFromRow('abc', { provider: 'postiz', postiz_post_id: 'abc' })).toBe('abc')
    expect(isPostformePostPayload('sp_old', { postforme_post_id: 'sp_old' })).toBe(true)
    expect(isPostformePostPayload('cm_postiz', { provider: 'postiz', postiz_post_id: 'cm_postiz' })).toBe(false)
  })
})

describe('settlePostizPosts', () => {
  beforeEach(() => {
    vi.mocked(listPosts).mockReset()
    vi.mocked(markPostCompleted).mockReset()
  })

  it('lists posts once for every uploading row', async () => {
    vi.mocked(listPosts).mockResolvedValue([
      { id: 'pz-1', state: 'PUBLISHED', releaseURL: 'https://instagram.com/reel/1' },
      { id: 'pz-2', state: 'QUEUE' },
    ])
    const rows = [
      { content_output_id: 'co-1', publisher_id: 'pub', platform: 'instagram', external_id: 'pz-1', payload: { provider: 'postiz', postiz_post_id: 'pz-1' } },
      { content_output_id: 'co-2', publisher_id: 'pub', platform: 'instagram', external_id: 'pz-2', payload: { provider: 'postiz', postiz_post_id: 'pz-2' } },
    ]
    const client = {
      from() {
        const builder: Record<string, unknown> = {}
        const chain = () => builder
        builder.select = chain
        builder.eq = chain
        builder.in = chain
        builder.gte = chain
        builder.not = chain
        builder.order = chain
        builder.limit = chain
        builder.then = (resolve: (value: { data: typeof rows; error: null }) => unknown) =>
          Promise.resolve(resolve({ data: rows, error: null }))
        return builder
      },
    }

    const summary = await settlePostizPosts(client as never, ['instagram'], Date.parse('2026-10-27T00:00:00Z'))
    expect(listPosts).toHaveBeenCalledTimes(1)
    expect(summary).toMatchObject({ scanned: 2, completed: 1, stillWaiting: 1, errors: 0 })
    expect(markPostCompleted).toHaveBeenCalledTimes(1)
  })
})
