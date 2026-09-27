// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { fakeStore, GENERATION, USER, ID } from '@/lib/ai/__tests__/audio-scene-test-support'

const mocks = vi.hoisted(() => ({ store: null as unknown as ReturnType<typeof fakeStore> }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => mocks.store.client,
  createServiceClient: async () => mocks.store.service }))
import { DELETE, GET } from './route'

const path = `${USER}/music/${GENERATION}/output.mp3`
const context = { params: Promise.resolve({ id: GENERATION }) }
const request = new NextRequest(`https://a47.test/api/music/${GENERATION}`)
const row = (patch: Record<string, unknown> = {}) => ({ id: GENERATION, publisher_id: USER,
  media_request_id: GENERATION, track_type: 'song', length: 'clip', brief: 'Piano song',
  lyric_mode: 'generated', provided_lyrics: null, generated_lyrics: '[Verse]\nHello',
  model: 'lyria-3-clip-preview', credits_charged: 1, credits_refunded: false,
  status: 'completed', output_path: path, output_duration_sec: 30,
  created_at: '2026-09-24', completed_at: '2026-09-24', ...patch })

beforeEach(() => {
  mocks.store = fakeStore()
  mocks.store.tables.music_generations = [row()]
  mocks.store.tables.media_generation_requests = [{ id: GENERATION, publisher_id: USER,
    kind: 'music', prompt: 'Piano song', settings: {} }]
  mocks.store.objects.set(`audio-scenes/${path}`, Buffer.from('ID3audio'))
  vi.stubEnv('AUDIO_STUDIO_MUSIC_ENABLED', 'false')
})

it('allows an owner to fetch a finished track while Music creation is off', async () => {
  const response = await GET(request, context)
  expect(response.status).toBe(200)
  expect((await response.json()).generation.outputUrl).toContain(path)
})

it('hides another owner’s row', async () => {
  mocks.store.state.user = ID
  expect((await GET(request, context)).status).toBe(404)
  expect((await DELETE(request, context)).status).toBe(404)
})

it.each(['queued', 'generating', 'indeterminate'])('refuses deletion while %s', async status => {
  mocks.store.tables.music_generations[0].status = status
  expect((await DELETE(request, context)).status).toBe(409)
  expect(mocks.store.removed).toHaveLength(0)
})

it('deletes completed output, scrubs browser metadata, and retains charge identity', async () => {
  const response = await DELETE(request, context)
  expect(response.status).toBe(200)
  expect(mocks.store.removed).toEqual([`audio-scenes/${path}`])
  expect(mocks.store.tables.music_generations).toHaveLength(0)
  expect(mocks.store.tables.media_generation_requests[0].prompt).toBe('')
})

it('deletes a failed refunded row without touching unrelated storage', async () => {
  mocks.store.tables.music_generations[0] = row({ status: 'failed', credits_refunded: true, output_path: null })
  expect((await DELETE(request, context)).status).toBe(200)
  expect(mocks.store.removed).toHaveLength(0)
})
