import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { getUser, from } = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser }, from }) }))
import { PATCH } from './route'
const id = '11111111-1111-4111-8111-111111111111'
const req = (body: unknown) => new NextRequest(`http://localhost/api/media-library/image/${id}/metadata`, { method: 'PATCH', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
const params = { params: Promise.resolve({ type: 'image', id }) }
beforeEach(() => { vi.clearAllMocks(); getUser.mockResolvedValue({ data: { user: { id: 'publisher-1' } }, error: null }) })
describe('PATCH /api/media-library/:type/:id/metadata', () => {
  it('rejects invalid types and payloads', async () => {
    expect((await PATCH(req({ isFavorite: true }), { params: Promise.resolve({ type: 'bad', id }) })).status).toBe(400)
    expect((await PATCH(req({ displayName: '' }), params)).status).toBe(400)
  })
  it('returns not found for a missing or not-owned generation', async () => {
    const lookup: any = { select: vi.fn(() => lookup), eq: vi.fn(() => lookup), maybeSingle: vi.fn(async () => ({ data: null })) }; from.mockReturnValue(lookup)
    expect((await PATCH(req({ isFavorite: true }), params)).status).toBe(404)
  })
  it('upserts normalized metadata for its owner', async () => {
    const lookup: any = { select: vi.fn(() => lookup), eq: vi.fn(() => lookup), maybeSingle: vi.fn(async () => ({ data: { id } })) }
    const metadata: any = { upsert: vi.fn(() => metadata), select: vi.fn(() => metadata), single: vi.fn(async () => ({ data: { display_name: 'Cover', is_favorite: true }, error: null })) }
    from.mockImplementation((table: string) => table === 'ai_image_generations' ? lookup : metadata)
    const response = await PATCH(req({ displayName: '  Cover  ', isFavorite: true }), params)
    expect(response.status).toBe(200); expect(lookup.eq).toHaveBeenNthCalledWith(1, 'id', id); expect(lookup.eq).toHaveBeenNthCalledWith(2, 'publisher_id', 'publisher-1'); expect(metadata.upsert).toHaveBeenCalledWith(expect.objectContaining({ publisher_id: 'publisher-1', display_name: 'Cover', is_favorite: true }), { onConflict: 'publisher_id,media_type,generation_id' })
  })
})
