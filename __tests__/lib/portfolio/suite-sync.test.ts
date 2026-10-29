/**
 * ENG-1783 (round 2) — Creative Suite showcase videos reach a47media.com/showcase by themselves: only
 * approved ones, each once, a few per run. A regenerated video replaces its copy in place; an
 * un-approved one is taken down, files and all; a broken one stops after 3 tries without holding up
 * the rest; a failed copy leaves no public files. The public list shows a Suite copy only while that
 * exact video is approved.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  processVideo: vi.fn(),
  insertPortfolioPiece: vi.fn(),
  createServiceClient: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/portfolio/media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/portfolio/media')>()),
  processVideo: mocks.processVideo,
}))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }))
vi.mock('@/lib/portfolio/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/portfolio/store')>()),
  insertPortfolioPiece: mocks.insertPortfolioPiece,
}))

import { syncSuitePieces, SUITE_WORK_TYPE } from '@/lib/portfolio/suite-sync'
import { listPortfolioPieces } from '@/lib/portfolio/store'

const URL = (id: string, v = 1) => `https://x.supabase.co/storage/v1/object/public/ai_videos/showcase/${id}-v${v}.mp4`

interface Tables {
  intake: { id: string; title?: string; owned_video_url: string | null }[]
  pieces: Record<string, unknown>[]
  skips?: Record<string, unknown>[]
  intakeError?: string
}

/** A small stand-in for the Supabase client that records writes. */
function fakeService(tables: Tables) {
  const writes = { updates: [] as unknown[], deletes: [] as string[], upserts: [] as unknown[], removed: [] as string[][] }
  const from = (table: string) => {
    const rows = table === 'showcase_intake' ? tables.intake : table === 'portfolio_suite_sync_skips' ? (tables.skips ?? []) : tables.pieces
    const answer = () => (table === 'showcase_intake' && tables.intakeError ? { data: null, error: { message: tables.intakeError } } : { data: rows, error: null })
    const chain: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'in', 'order', 'not']) chain[m] = () => chain
    chain.then = (resolve: (v: unknown) => unknown) => resolve(answer())
    chain.update = (payload: unknown) => ({ eq: async () => (writes.updates.push(payload), { error: null }) })
    chain.delete = () => ({ eq: async (_c: string, v: string) => (writes.deletes.push(`${table}:${v}`), { error: null }) })
    chain.upsert = async (payload: unknown) => (writes.upserts.push(payload), { error: null })
    return chain
  }
  const storage = {
    from: () => ({
      download: async () => ({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null }),
      remove: async (paths: string[]) => (writes.removed.push(paths), { error: null }),
    }),
  }
  return { from, storage, writes }
}

const processed = (id: string) => ({ kind: 'video', mediaPath: `pieces/${id}/full.mp4`, loopPath: `pieces/${id}/loop.mp4`, posterPath: `pieces/${id}/poster.jpg`, width: 1080, height: 1920, durationSeconds: 8 })

describe('syncSuitePieces', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.processVideo.mockImplementation(async (_s: unknown, id: string) => processed(id))
    mocks.insertPortfolioPiece.mockResolvedValue('inserted')
  })

  it('copies approved Suite videos that are not on the showcase yet, labelled "AI video"', async () => {
    const service = fakeService({
      intake: [
        { id: 'a', title: 'Pink Drift', owned_video_url: URL('a') },
        { id: 'b', title: 'Sushi Bistro', owned_video_url: URL('b') },
      ],
      pieces: [{ id: 'pa', source_intake_id: 'a', source_video_url: URL('a'), media_path: 'm', loop_path: 'l', poster_path: 'p' }],
    })
    const result = await syncSuitePieces(service as never, { limit: 3 })
    expect(result).toMatchObject({ added: ['b'], replaced: [], removed: [], failed: [], waiting: 0 })
    expect(mocks.insertPortfolioPiece).toHaveBeenCalledWith(
      service,
      expect.objectContaining({ title: 'Sushi Bistro', work_type: SUITE_WORK_TYPE, source_intake_id: 'b', source_video_url: URL('b'), description: '' }),
    )
  })

  it('takes a few per run and says how many wait', async () => {
    const intake = ['a', 'b', 'c', 'd'].map((id) => ({ id, title: id, owned_video_url: URL(id) }))
    const result = await syncSuitePieces(fakeService({ intake, pieces: [] }) as never, { limit: 2 })
    expect(result.added).toEqual(['a', 'b'])
    expect(result.waiting).toBe(2)
  })

  it('replaces the copy of a regenerated video in place and removes the old files', async () => {
    const service = fakeService({
      intake: [{ id: 'a', title: 'Pink Drift', owned_video_url: URL('a', 2) }],
      pieces: [{ id: 'pa', source_intake_id: 'a', source_video_url: URL('a', 1), media_path: 'old/full.mp4', loop_path: 'old/loop.mp4', poster_path: 'old/poster.jpg' }],
    })
    const result = await syncSuitePieces(service as never, { limit: 3 })
    expect(result.replaced).toEqual(['a'])
    expect(mocks.insertPortfolioPiece).not.toHaveBeenCalled()
    expect(service.writes.updates[0]).toMatchObject({ source_video_url: URL('a', 2) })
    expect(service.writes.removed).toContainEqual(['old/full.mp4', 'old/loop.mp4', 'old/poster.jpg'])
  })

  it('takes down an un-approved copy, row and files', async () => {
    const service = fakeService({
      intake: [],
      pieces: [{ id: 'pa', source_intake_id: 'a', source_video_url: URL('a'), media_path: 'x/full.mp4', loop_path: 'x/loop.mp4', poster_path: 'x/poster.jpg' }],
    })
    const result = await syncSuitePieces(service as never, { limit: 3 })
    expect(result.removed).toEqual(['a'])
    expect(service.writes.deletes).toContain('portfolio_pieces:pa')
    expect(service.writes.removed).toContainEqual(['x/full.mp4', 'x/loop.mp4', 'x/poster.jpg'])
  })

  it('records a failure, cleans up its files, and stops trying a video after 3 failures', async () => {
    mocks.processVideo.mockRejectedValueOnce(new Error('ffmpeg broke'))
    const service = fakeService({ intake: [{ id: 'y', title: 'breaks', owned_video_url: URL('y') }], pieces: [] })
    const result = await syncSuitePieces(service as never, { limit: 3 })
    expect(result.failed).toEqual(['y'])
    expect(service.writes.upserts[0]).toMatchObject({ intake_id: 'y', video_url: URL('y'), attempts: 1 })
    // The failed copy's own files are removed: nothing it half-saved stays public.
    expect(service.writes.removed).toHaveLength(1)
    expect(service.writes.removed[0].map((p) => p.split('/').pop())).toEqual(['full.mp4', 'loop.mp4', 'poster.jpg'])

    const old = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
    const blocked = fakeService({
      intake: [
        { id: 'y', title: 'breaks', owned_video_url: URL('y') },
        { id: 'z', title: 'fine', owned_video_url: URL('z') },
      ],
      pieces: [],
      skips: [{ intake_id: 'y', video_url: URL('y'), attempts: 3, last_tried_at: old }],
    })
    const next = await syncSuitePieces(blocked as never, { limit: 1 })
    expect(next.added).toEqual(['z'])
  })

  it('tries a failed video again once it is regenerated', async () => {
    const old = new Date().toISOString()
    const service = fakeService({
      intake: [{ id: 'y', title: 'fixed', owned_video_url: URL('y', 2) }],
      pieces: [],
      skips: [{ intake_id: 'y', video_url: URL('y', 1), attempts: 3, last_tried_at: old }],
    })
    expect((await syncSuitePieces(service as never, { limit: 3 })).added).toEqual(['y'])
  })

  it('does nothing where the Suite showcase does not exist', async () => {
    const result = await syncSuitePieces(fakeService({ intake: [], pieces: [], intakeError: 'relation "showcase_intake" does not exist' }) as never, { limit: 3 })
    expect(result.added).toEqual([])
    expect(result.removed).toEqual([])
    expect(result.error).toContain('does not exist')
    expect(mocks.processVideo).not.toHaveBeenCalled()
  })
})

describe('listPortfolioPieces', () => {
  const row = (id: string, source: string | null, video: string | null = null) => ({
    id, slug: id, title: id, description: '', work_type: '', kind: 'video', media_path: 'm', loop_path: 'l', poster_path: 'p',
    width: 1, height: 1, duration_seconds: null, position: 0, is_visible: true, is_star: false, created_at: '',
    source_intake_id: source, source_video_url: video,
  })

  it('shows a Suite copy only while that exact video is approved on Showcase review', async () => {
    mocks.createServiceClient.mockResolvedValue(
      fakeService({
        intake: [{ id: 'still', owned_video_url: URL('still') }, { id: 'regen', owned_video_url: URL('regen', 2) }],
        pieces: [row('upload', null), row('p1', 'still', URL('still')), row('p2', 'gone', URL('gone')), row('p3', 'regen', URL('regen', 1))],
      }),
    )
    expect((await listPortfolioPieces({ visibleOnly: true })).map((p) => p.id)).toEqual(['upload', 'p1'])
    const all = await listPortfolioPieces({ visibleOnly: false })
    expect(all.map((p) => [p.id, p.suiteStatus])).toEqual([['upload', null], ['p1', 'approved'], ['p2', 'not_approved'], ['p3', 'not_approved']])
  })

  it('hides Suite copies when approvals cannot be read, and tells staff why', async () => {
    mocks.createServiceClient.mockResolvedValue(fakeService({ intake: [], pieces: [row('upload', null), row('p1', 'still', URL('still'))], intakeError: 'down' }))
    expect((await listPortfolioPieces({ visibleOnly: true })).map((p) => p.id)).toEqual(['upload'])
    expect((await listPortfolioPieces({ visibleOnly: false })).find((p) => p.id === 'p1')?.suiteStatus).toBe('unknown')
  })
})
