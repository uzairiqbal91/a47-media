import { describe, it, expect, vi, beforeEach } from 'vitest'

const getUserMock = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: getUserMock } }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
const loadTodayViewMock = vi.fn()
vi.mock('@/lib/editorial/today-view', () => ({ loadTodayView: (...a: unknown[]) => loadTodayViewMock(...a) }))
const storyThumbnailsMock = vi.fn()
vi.mock('@/lib/content/source-image', () => ({ storyThumbnails: (...a: unknown[]) => storyThumbnailsMock(...a) }))

import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { GET } from '../route'

const WS = '11111111-1111-1111-1111-111111111111'
const params = Promise.resolve({ workspaceId: WS })
const req = (url = `https://x/api/w/${WS}/today/pictures`) => ({ nextUrl: new URL(url) }) as never
const item = (kind: string, position: number, url: string | null) => ({ kind, position, sources: url ? [{ url }] : [] })

beforeEach(() => {
  vi.clearAllMocks()
  getUserMock.mockResolvedValue({ data: { user: { id: 'u1' } } })
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: {} as never, workspace: { id: WS } as never, workspaceId: WS, actorUserId: 'u1', via: 'owner' })
  storyThumbnailsMock.mockResolvedValue({ 'https://a.com/1': 'https://cdn/1.jpg' })
})

describe('GET /today/pictures (ENG-1486)', () => {
  it('refuses a signed-out caller before reading anything', async () => {
    getUserMock.mockResolvedValue({ data: { user: null } })
    expect((await GET(req(), { params })).status).toBe(401)
    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
  })

  it('refuses a non-member with the workspace gate', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' })
    expect((await GET(req(), { params })).status).toBe(403)
    expect(storyThumbnailsMock).not.toHaveBeenCalled()
  })

  it('looks up the first source of each pick, then each backup, and nothing else', async () => {
    loadTodayViewMock.mockResolvedValue({
      today: {
        items: [
          item('backup', 1, 'https://b.com/1'),
          item('rejected', 1, 'https://r.com/1'),
          item('pick', 2, 'https://a.com/2'),
          item('pick', 1, 'https://a.com/1'),
          item('parked', 1, 'https://p.com/1'),
          item('pick', 3, null),
        ],
      },
    })
    const res = await GET(req(), { params })
    expect(storyThumbnailsMock).toHaveBeenCalledWith(['https://a.com/1', 'https://a.com/2', 'https://b.com/1'])
    expect(await res.json()).toEqual({ pictures: { 'https://a.com/1': 'https://cdn/1.jpg' } })
  })

  it('answers with no pictures, not an error, when the view cannot be read', async () => {
    loadTodayViewMock.mockRejectedValue(new Error('db down'))
    const res = await GET(req(), { params })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ pictures: {} })
  })
})
