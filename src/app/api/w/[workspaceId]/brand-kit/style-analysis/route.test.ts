import { beforeEach, describe, expect, it, vi } from 'vitest'

const getUserMock = vi.fn()
const loadBrandIdentityMock = vi.fn()
const resolveCarouselStyleProfileMock = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: getUserMock } }),
}))

vi.mock('@/lib/brand/brand-identity', () => ({
  loadBrandIdentity: (...args: unknown[]) => loadBrandIdentityMock(...args),
}))

vi.mock('@/lib/content/carousel-style-profile', () => ({
  resolveCarouselStyleProfile: (...args: unknown[]) => resolveCarouselStyleProfileMock(...args),
}))

vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})

import { POST } from './route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'user-1'

const params = Promise.resolve({ workspaceId: WS })

beforeEach(() => {
  vi.clearAllMocks()
  getUserMock.mockResolvedValue({ data: { user: { id: USER } } })
})

function actorWith(client: unknown) {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    client,
    actorUserId: USER,
    workspaceId: WS,
    via: 'owner',
  } as never)
}

describe('POST brand-kit/style-analysis', () => {
  it('forces a valid style scan for the current workspace selection', async () => {
    const client = {}
    const identity = { workspaceId: WS, visualIdentity: {} }
    const profile = {
      layoutAnalysisVersion: 6,
      referenceSequence: [{ position: 1, archetypeId: 'cover', layout: {} }],
    }
    actorWith(client)
    loadBrandIdentityMock.mockResolvedValue(identity)
    resolveCarouselStyleProfileMock.mockResolvedValue(profile)

    const res = await POST(new Request('http://local.test'), { params })
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json).toEqual({ status: 'ready', profile })
    expect(loadBrandIdentityMock).toHaveBeenCalledWith(WS, client)
    expect(resolveCarouselStyleProfileMock).toHaveBeenCalledWith(identity, client, {
      force: true,
      requireValidAnalysis: true,
    })
  })

  it('fails closed when the selected style cannot produce valid layout analysis', async () => {
    actorWith({})
    loadBrandIdentityMock.mockResolvedValue({ workspaceId: WS, visualIdentity: {} })
    resolveCarouselStyleProfileMock.mockRejectedValue(new Error('No layout components detected'))

    const res = await POST(new Request('http://local.test'), { params })
    const json = await res.json()

    expect(res.status).toBe(422)
    expect(json).toEqual({
      status: 'failed',
      error: 'No layout components detected',
    })
  })

  it('does not scan without a signed-in user', async () => {
    getUserMock.mockResolvedValue({ data: { user: null } })

    const res = await POST(new Request('http://local.test'), { params })

    expect(res.status).toBe(401)
    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
    expect(resolveCarouselStyleProfileMock).not.toHaveBeenCalled()
  })
})
