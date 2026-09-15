// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({ user: '11111111-1111-4111-8111-111111111111' as string | null, list: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user ? { id: mocks.user } : null }, error: null }) } }) }))
vi.mock('@/lib/ai/audio-scene-references', () => ({ AUDIO_SCENE_REFERENCE_QUERY_LIMIT: 100, listAudioSceneReferences: mocks.list }))
import { GET } from './route'
beforeEach(() => { mocks.user = '11111111-1111-4111-8111-111111111111'; mocks.list.mockReset().mockResolvedValue([]); vi.stubEnv('AUDIO_STUDIO_SOUND_SCENE_ENABLED', 'true'); vi.stubEnv('AUDIO_STUDIO_SOUND_SCENE_USERS', '*') })
it('requires authentication and the server feature gate', async () => {
  mocks.user = null
  expect((await GET(new NextRequest('https://a47.test'))).status).toBe(401)
  mocks.user = '11111111-1111-4111-8111-111111111111'; vi.stubEnv('AUDIO_STUDIO_SOUND_SCENE_ENABLED', 'false')
  expect((await GET(new NextRequest('https://a47.test'))).status).toBe(404)
  expect(mocks.list).not.toHaveBeenCalled()
})
it('caps queries and prevents signed preview response caching', async () => {
  const response = await GET(new NextRequest(`https://a47.test?q=${'x'.repeat(500)}`))
  expect(response.status).toBe(200); expect(mocks.list).toHaveBeenCalledWith(mocks.user, 'x'.repeat(100))
  expect(response.headers.get('cache-control')).toContain('no-store')
})
it('returns only safe errors', async () => {
  mocks.list.mockRejectedValue(new Error('secret storage token'))
  const response = await GET(new NextRequest('https://a47.test'))
  expect(response.status).toBe(500); expect(await response.text()).not.toContain('secret')
})
