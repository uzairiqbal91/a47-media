// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { fakeStore, USER, ID, GENERATION } from '@/lib/ai/__tests__/audio-scene-test-support'
const mocks = vi.hoisted(() => ({ store: null as unknown as ReturnType<typeof fakeStore> }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => mocks.store.client, createServiceClient: async () => mocks.store.service }))
vi.mock('@/lib/ai/audio-scene-references', () => ({ AUDIO_SCENE_BUCKET: 'audio-scenes' }))
import { DELETE, GET } from './route'
const prefix = `${USER}/generations/${GENERATION}`
const request = new NextRequest('https://a47.test/api/audio-scenes')
const context = { params: Promise.resolve({ id: GENERATION }) }
beforeEach(() => {
  mocks.store = fakeStore()
  mocks.store.tables.audio_scene_generations = [{ id: GENERATION, publisher_id: USER, media_request_id: ID, status: 'completed', prompt: 'Rain', requested_duration_sec: 30, credits_charged: 1, credits_refunded: false, source_mode: 'text', model: 'seed-audio-1.0', created_at: '2026-09-15', completed_at: '2026-09-15', output_duration_sec: 30, output_path: `${prefix}/output.mp3`, reference_manifest: [{ sourceId: ID }], error_message: 'secret provider URL', workflow_run_id: 'secret' }]
  mocks.store.tables.media_generation_requests = [{ id: ID, publisher_id: USER, kind: 'audio_scene' }, { id: USER, publisher_id: ID, kind: 'audio_scene' }]
  mocks.store.objects.set(`audio-scenes/${prefix}/output.mp3`, Buffer.from('output'))
  vi.stubEnv('AUDIO_STUDIO_SOUND_SCENE_ENABLED', 'true'); vi.stubEnv('AUDIO_STUDIO_SOUND_SCENE_USERS', USER)
})
it.each([GET, DELETE])('requires auth, feature access, valid ID and ownership', async handler => {
  mocks.store.state.user = null; expect((await handler(request, context)).status).toBe(401)
  mocks.store.state.user = USER; vi.stubEnv('AUDIO_STUDIO_SOUND_SCENE_USERS', ID); expect((await handler(request, context)).status).toBe(404)
  vi.stubEnv('AUDIO_STUDIO_SOUND_SCENE_USERS', USER); expect((await handler(request, { params: Promise.resolve({ id: '../other' }) })).status).toBe(400)
  mocks.store.tables.audio_scene_generations[0].publisher_id = ID; expect((await handler(request, context)).status).toBe(404)
  expect(mocks.store.signed).toEqual([]); expect(mocks.store.removed).toEqual([])
})
it('refreshes a completed generation with a fifteen-minute signed output and no private fields', async () => {
  const response = await GET(request, context); const data = await response.json()
  expect(response.status).toBe(200); expect(data.generation.outputUrl).toContain('https://storage.test/')
  expect(mocks.store.signed).toEqual([{ bucket: 'audio-scenes', path: `${prefix}/output.mp3`, ttl: 900 }])
  expect(JSON.stringify(data)).not.toMatch(/secret|output_path|reference_manifest|workflow_run|publisher_id/)
  expect(response.headers.get('cache-control')).toContain('no-store')
})
it('never signs a completed output outside the owned generation', async () => {
  mocks.store.tables.audio_scene_generations[0].output_path = `${USER}/assets/${ID}/source.mp3`
  const response = await GET(request, context)
  expect(response.status).toBe(200); expect((await response.json()).generation.outputUrl).toBeNull(); expect(mocks.store.signed).toEqual([])
})
it.each(['queued', 'generating', 'indeterminate', 'failed'])('refuses deletion of %s while charge or outcome remains unsettled', async status => {
  mocks.store.tables.audio_scene_generations[0].status = status
  expect((await DELETE(request, context)).status).toBe(409)
  expect(mocks.store.tables.audio_scene_generations).toHaveLength(1); expect(mocks.store.removed).toEqual([])
})
it.each(['completed', 'failed'])('deletes only the generation prefix, owned metadata and settled %s row', async status => {
  Object.assign(mocks.store.tables.audio_scene_generations[0], { status, credits_refunded: status === 'failed' })
  mocks.store.objects.set(`audio-scenes/${prefix}/inputs/0.mp3`, Buffer.from('snapshot'))
  mocks.store.objects.set(`audio-scenes/${USER}/assets/${ID}/source.mp3`, Buffer.from('source'))
  mocks.store.objects.set(`audio-scenes/${USER}/generations/${ID}/output.mp3`, Buffer.from('other'))
  const response = await DELETE(request, context); expect(response.status).toBe(200)
  expect(mocks.store.tables.audio_scene_generations).toEqual([])
  expect(mocks.store.tables.media_generation_requests).toEqual([{ id: ID, publisher_id: USER, kind: 'audio_scene', prompt: '', negative_prompt: null, settings: {} }, { id: USER, publisher_id: ID, kind: 'audio_scene' }])
  expect(mocks.store.removed.sort()).toEqual([`audio-scenes/${prefix}/inputs/0.mp3`, `audio-scenes/${prefix}/output.mp3`])
  expect(mocks.store.objects.has(`audio-scenes/${USER}/assets/${ID}/source.mp3`)).toBe(true)
})
it('keeps the row discoverable when storage cleanup fails', async () => {
  mocks.store.state.removeError = true
  const response = await DELETE(request, context); expect(response.status).toBe(500)
  expect(await response.text()).not.toContain('private storage'); expect(mocks.store.tables.audio_scene_generations).toHaveLength(1)
})
it('does not sign active output or error details', async () => {
  mocks.store.tables.audio_scene_generations[0].status = 'indeterminate'
  const response = await GET(request, context); const data = await response.json()
  expect(data.generation.outputUrl).toBeNull(); expect(data.generation.errorMessage).toBe('Audio generation is still being checked.')
  expect(mocks.store.signed).toEqual([])
})
it('preserves unrelated billing metadata if the generation request owner differs', async () => {
  mocks.store.tables.media_generation_requests[0].publisher_id = ID
  const response = await DELETE(request, context)
  expect(response.status).toBe(200)
  expect(mocks.store.tables.media_generation_requests[0]).toEqual({ id: ID, publisher_id: ID, kind: 'audio_scene' })
})
