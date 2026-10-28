/**
 * ENG-1760 — saving a pasted Instagram post as a set for a style round: one read per brand at a
 * time, and a read stopped mid-way never blocks the brand for good.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { withAdvisoryLock, resolveSocialPostMedia } = vi.hoisted(() => ({ withAdvisoryLock: vi.fn(), resolveSocialPostMedia: vi.fn() }))
vi.mock('@/lib/api/advisory-lock', async (orig) => ({ ...(await orig<typeof import('@/lib/api/advisory-lock')>()), withAdvisoryLock }))
vi.mock('@/lib/ingest/social-post-media', () => ({ resolveSocialPostMedia }))

import { savePostLinkAsSet } from '../instagram-post-set'

type Result = { data?: unknown; error?: { message: string } | null }

function fakeService(runs: Result[]) {
  const writes: Array<{ op: string; row: unknown }> = []
  const client = {
    from: () => {
      const chain: Record<string, unknown> = {}
      for (const op of ['select', 'eq', 'in', 'limit']) chain[op] = () => chain
      chain.update = (row: unknown) => { writes.push({ op: 'update', row }); return chain }
      chain.insert = (row: unknown) => { writes.push({ op: 'insert', row }); return chain }
      chain.maybeSingle = async () => runs.shift() ?? { data: null, error: null }
      chain.single = async () => runs.shift() ?? { data: { id: 'run-1' }, error: null }
      chain.then = (resolve: (value: Result) => void) => resolve({ data: null, error: null })
      return chain
    },
  }
  return { client: client as never, writes }
}

const input = { brandKitId: 'kit-1', workspaceId: 'ws-1', actorUserId: 'staff-1', postUrl: 'https://www.instagram.com/p/DbC7ch4DAmp/' }

describe('savePostLinkAsSet', () => {
  beforeEach(() => {
    withAdvisoryLock.mockReset()
    resolveSocialPostMedia.mockReset()
    withAdvisoryLock.mockImplementation(async (_client: unknown, _key: number, work: () => Promise<unknown>) => ({ acquired: true, result: await work() }))
  })

  it('records a run and reads the post; a post that cannot be read is refused in words', async () => {
    resolveSocialPostMedia.mockResolvedValue(null)
    const fake = fakeService([{ data: null }, { data: { id: 'run-1' } }])
    const saved = await savePostLinkAsSet(fake.client, input)
    expect(saved).toMatchObject({ ok: false, httpStatus: 502, error: expect.stringMatching(/private or unavailable/) })
    expect(fake.writes[0]).toEqual({ op: 'insert', row: expect.objectContaining({ source_type: 'instagram_post', source_ref: input.postUrl, status: 'running', client_workspace_id: 'ws-1' }) })
    expect(resolveSocialPostMedia).toHaveBeenCalledWith(input.postUrl, expect.anything())
  })

  it('is busy while another post read for the brand is running, and reads nothing', async () => {
    const fake = fakeService([{ data: { id: 'run-0', updated_at: new Date().toISOString() } }])
    expect(await savePostLinkAsSet(fake.client, input)).toMatchObject({ ok: false, failureReason: 'busy', httpStatus: 409 })
    expect(resolveSocialPostMedia).not.toHaveBeenCalled()
  })

  it('clears a read stopped mid-way long ago, then reads', async () => {
    resolveSocialPostMedia.mockResolvedValue(null)
    const fake = fakeService([{ data: { id: 'run-0', updated_at: new Date(Date.now() - 11 * 60_000).toISOString() } }, { data: { id: 'run-1' } }])
    await savePostLinkAsSet(fake.client, input)
    expect(fake.writes[0]).toEqual({ op: 'update', row: expect.objectContaining({ status: 'failed', failure_reason: 'abandoned' }) })
    expect(resolveSocialPostMedia).toHaveBeenCalled()
  })

  it('is busy when the brand\'s lock is held', async () => {
    withAdvisoryLock.mockResolvedValue({ acquired: false, reason: 'held' })
    expect(await savePostLinkAsSet(fakeService([]).client, input)).toMatchObject({ ok: false, failureReason: 'busy' })
    expect(resolveSocialPostMedia).not.toHaveBeenCalled()
  })
})
