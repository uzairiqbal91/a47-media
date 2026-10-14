import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/workspace/mc-capability-gates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/mc-capability-gates')>()),
  forbidIfExternal: vi.fn(async () => null),
}))

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  row: vi.fn(),
  eq: vi.fn(),
  copy: vi.fn(),
  normalize: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => {
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => { mocks.eq(column, value); return query },
    maybeSingle: () => mocks.row(),
  }
  return {
    createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
    createServiceClient: vi.fn(async () => ({
      from: () => query,
      storage: { from: () => ({ copy: mocks.copy }) },
    })),
  }
})

vi.mock('@/lib/ai/normalize-reference-video', () => ({
  normalizeOwnedReferenceVideo: mocks.normalize,
}))

import { POST } from './route'

const call = () => POST(new Request('http://localhost/api/v1/ai-videos/vid-1/extend-source', { method: 'POST' }), {
  params: Promise.resolve({ id: 'vid-1' }),
})

const finished = { id: 'vid-1', publisher_id: 'user-1', status: 'completed', storage_path: 'user-1/vid-1.mp4', storage_provider: 'supabase' }

describe('POST /api/v1/ai-videos/[id]/extend-source', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    mocks.copy.mockResolvedValue({ error: null })
    mocks.normalize.mockResolvedValue({ url: 'https://cdn/user-1/uploads/extend-vid-1.mp4', width: 1280, height: 720, durationSec: 8, normalized: false })
  })

  it('refuses a signed-out caller', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } })
    expect((await call()).status).toBe(401)
  })

  it('only looks up the caller’s own video', async () => {
    mocks.row.mockResolvedValue({ data: null })
    expect((await call()).status).toBe(404)
    expect(mocks.eq).toHaveBeenCalledWith('publisher_id', 'user-1')
    expect(mocks.copy).not.toHaveBeenCalled()
  })

  it('refuses a video that has not finished', async () => {
    mocks.row.mockResolvedValue({ data: { ...finished, status: 'processing' } })
    expect((await call()).status).toBe(409)
    expect(mocks.copy).not.toHaveBeenCalled()
  })

  it('refuses a stored path outside the caller’s folder', async () => {
    mocks.row.mockResolvedValue({ data: { ...finished, storage_path: 'other-user/vid-1.mp4' } })
    expect((await call()).status).toBe(409)
    expect(mocks.copy).not.toHaveBeenCalled()
  })

  it('copies the video into the caller’s uploads and returns its measured length', async () => {
    mocks.row.mockResolvedValue({ data: finished })
    const res = await call()
    expect(res.status).toBe(200)
    expect(mocks.copy).toHaveBeenCalledWith('user-1/vid-1.mp4', 'user-1/uploads/extend-vid-1.mp4')
    expect(mocks.normalize).toHaveBeenCalledWith('user-1/uploads/extend-vid-1.mp4')
    expect(await res.json()).toEqual({ url: 'https://cdn/user-1/uploads/extend-vid-1.mp4', durationSec: 8 })
  })

  it('reuses an earlier copy of the same video', async () => {
    mocks.row.mockResolvedValue({ data: finished })
    mocks.copy.mockResolvedValue({ error: { message: 'The resource already exists' } })
    expect((await call()).status).toBe(200)
  })

  it('refuses a clip Seedance cannot extend', async () => {
    mocks.row.mockResolvedValue({ data: finished })
    mocks.normalize.mockResolvedValue({ url: 'https://cdn/x.mp4', width: 1280, height: 720, durationSec: 45, normalized: false })
    const res = await call()
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/between 4 and 30/)
  })
})
