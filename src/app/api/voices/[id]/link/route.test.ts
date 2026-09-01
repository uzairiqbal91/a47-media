import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const voiceFilters: Array<[string, unknown]> = []
const brandUpdates: Record<string, unknown>[] = []
let voice: Record<string, unknown> | null = { id: 'clone-1', status: 'ready' }

function query(table: string) {
  const q: Record<string, unknown> = {}
  q.select = () => q
  q.eq = (column: string, value: unknown) => {
    if (table === 'cloned_voices') voiceFilters.push([column, value])
    return q
  }
  q.maybeSingle = async () => ({ data: table === 'cloned_voices' ? voice : { id: 'kit-1' }, error: null })
  q.single = q.maybeSingle
  q.update = (patch: Record<string, unknown>) => { brandUpdates.push(patch); return q }
  q.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve)
  return q
}

const service = { from: (table: string) => query(table) }

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: mockGetUser } }),
  createServiceClient: async () => service,
}))
vi.mock('@/lib/brand/personal-brand-kit', () => ({
  getOrCreatePersonalBrandKitId: async () => ({ ok: true, brandKitId: 'kit-1' }),
}))

import { PATCH } from './route'

function req(linked: unknown) {
  return { json: async () => ({ linked }) } as Request
}

beforeEach(() => {
  vi.clearAllMocks()
  voiceFilters.length = 0
  brandUpdates.length = 0
  voice = { id: 'clone-1', status: 'ready' }
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
})

describe('PATCH /api/voices/:id/link', () => {
  it('links only a ready clone owned by the actor through a service read', async () => {
    const response = await PATCH(req(true), { params: Promise.resolve({ id: 'clone-1' }) })
    expect(response.status).toBe(200)
    expect(voiceFilters).toEqual(expect.arrayContaining([
      ['id', 'clone-1'], ['publisher_id', 'user-1'], ['status', 'ready'],
    ]))
    expect(brandUpdates[0]).toMatchObject({ cloned_voice_id: 'clone-1' })
  })

  it.each(['registering', 'failed', 'deleting'])('rejects an owned %s clone', async (status) => {
    voice = null
    const response = await PATCH(req(true), { params: Promise.resolve({ id: 'clone-1' }) })
    expect(response.status).toBe(404)
    expect(voiceFilters).toContainEqual(['status', 'ready'])
    expect(brandUpdates).toHaveLength(0)
  })
})
