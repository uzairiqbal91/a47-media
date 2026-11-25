import { beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-925: the external (review-only) gate is tested in __tests__/security/external-review-only.test.ts.
// Here the caller is a regular creator, so the gate lets them through without touching the stubs.
vi.mock('@/lib/workspace/mc-capability-gates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/mc-capability-gates')>()),
  forbidIfExternal: vi.fn(async () => null),
  forbidExternalUser: vi.fn(async () => null),
}))
import { NextRequest } from 'next/server'

const { getUser, from } = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser }, from }), createServiceClient: async () => ({}) }))
import { PATCH } from './route'
const id = '11111111-1111-4111-8111-111111111111'
const req = (body: unknown) => new NextRequest(`http://localhost/api/media-library/image/${id}/metadata`, { method: 'PATCH', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
const params = { params: Promise.resolve({ type: 'image', id }) }
beforeEach(() => { vi.clearAllMocks(); getUser.mockResolvedValue({ data: { user: { id: 'publisher-1' } }, error: null }) })
describe('PATCH /api/media-library/:type/:id/metadata', () => {
  it.each([['voiceover', 'ai_voice_generations'], ['sound-scene', 'audio_scene_generations'], ['music', 'music_generations'], ['story-voice', 'story_scenes'], ['reel-voice', 'ugc_reels']])('checks the %s owner in its server-selected table', async (audioSourceKind, table) => {
    const lookup: any = { select: vi.fn(() => lookup), eq: vi.fn(() => lookup), maybeSingle: vi.fn(async () => ({ data: null })) }
    from.mockReturnValue(lookup)
    const response = await PATCH(req({ isFavorite: true, audioSourceKind }), { params: Promise.resolve({ type: 'voice', id }) })
    expect(response.status).toBe(404)
    expect(from).toHaveBeenCalledWith(table)
    expect(lookup.eq).toHaveBeenCalledWith('publisher_id', 'publisher-1')
    expect(from).not.toHaveBeenCalledWith('media_asset_metadata')
  })
  it.each(['__proto__', 'constructor', 'credits', 'audio_scene_generations'])('rejects an unrecognized audio source %s', async (audioSourceKind) => {
    const response = await PATCH(req({ isFavorite: true, audioSourceKind }), { params: Promise.resolve({ type: 'voice', id }) })
    expect(response.status).toBe(400)
    expect(from).not.toHaveBeenCalled()
  })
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
