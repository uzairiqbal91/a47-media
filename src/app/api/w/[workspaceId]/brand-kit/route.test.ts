import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockResolveActor = vi.fn()
const cloneFilters: Array<[string, unknown]> = []
let ownedClone: Record<string, unknown> | null = { id: 'clone-1' }

function makeQuery(table: string) {
  const q: Record<string, unknown> = {}
  q.select = () => q
  q.eq = (column: string, value: unknown) => {
    if (table === 'cloned_voices') cloneFilters.push([column, value])
    return q
  }
  q.or = () => q
  q.maybeSingle = async () => ({ data: table === 'cloned_voices' ? ownedClone : null, error: null })
  q.single = async () => {
    if (table === 'client_workspaces') return { data: { brand_kit_id: 'kit-1' }, error: null }
    if (table === 'brand_kits') return { data: { id: 'kit-1', colors: {}, templates: [], cloned_voice_id: 'clone-1' }, error: null }
    return { data: null, error: null }
  }
  q.update = () => q
  q.insert = () => q
  return q
}

const actorClient = {
  from: (table: string) => {
    if (table === 'cloned_voices') throw new Error('workspace actor client must not read raw cloned voices')
    return makeQuery(table)
  },
}
const serviceClient = { from: (table: string) => makeQuery(table) }

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: mockGetUser } }),
  createServiceClient: async () => serviceClient,
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (original) => ({
  ...(await original<typeof import('@/lib/workspace/resolve-workspace-actor')>()),
  resolveWorkspaceActor: (...args: unknown[]) => mockResolveActor(...args),
}))

import { POST } from './route'

const context = { params: Promise.resolve({ workspaceId: 'workspace-1' }) }
const request = (cloneId: string) => ({ json: async () => ({ cloned_voice_id: cloneId }) }) as never

beforeEach(() => {
  vi.clearAllMocks()
  cloneFilters.length = 0
  ownedClone = { id: 'clone-1' }
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
  mockResolveActor.mockResolvedValue({ ok: true, client: actorClient, actorUserId: 'user-1', workspaceId: 'workspace-1', via: 'owner' })
})

describe('workspace cloned voice link', () => {
  it('accepts only a ready clone owned by the workspace actor', async () => {
    const response = await POST(request('clone-1'), context)
    expect(response.status).toBe(200)
    expect(cloneFilters).toEqual(expect.arrayContaining([
      ['id', 'clone-1'], ['publisher_id', 'user-1'], ['status', 'ready'],
    ]))
  })

  it('rejects a non-ready clone without writing the brand kit', async () => {
    ownedClone = null
    const response = await POST(request('clone-1'), context)
    expect(response.status).toBe(400)
    expect(cloneFilters).toContainEqual(['status', 'ready'])
  })
})
