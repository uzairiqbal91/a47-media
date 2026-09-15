// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { fakeStore, GENERATION, ID, USER } from '@/lib/ai/__tests__/audio-scene-test-support'
const mocks = vi.hoisted(() => ({ store: null as unknown as ReturnType<typeof fakeStore> }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => mocks.store.client, createServiceClient: async () => mocks.store.service }))
import { POST } from './route'
import { DELETE } from './[id]/route'
function request(file: File, fields: Record<string, string> = {}) {
  const body = new FormData(); body.append('file', file)
  Object.entries(fields).forEach(([key, value]) => body.append(key, value))
  return new NextRequest('https://a47.test/api/audio-scenes/assets', { method: 'POST', body })
}
const png = () => new File([Buffer.from('89504e470d0a1a0a', 'hex')], 'picture.png', { type: 'audio/mpeg' })
beforeEach(() => {
  mocks.store = fakeStore()
  vi.stubEnv('AUDIO_STUDIO_SOUND_SCENE_ENABLED', 'true'); vi.stubEnv('AUDIO_STUDIO_SOUND_SCENE_USERS', '*'); vi.stubEnv('AUDIO_STUDIO_IMAGE_MODE_ENABLED', 'true')
})
describe('audio scene upload and delete routes', () => {
  it('authenticates and gates before consuming the request body', async () => {
    const req = request(png()); const read = vi.spyOn(req, 'formData')
    mocks.store.state.user = null
    expect((await POST(req)).status).toBe(401); expect(read).not.toHaveBeenCalled(); expect(req.bodyUsed).toBe(false)
    mocks.store.state.user = USER; vi.stubEnv('AUDIO_STUDIO_SOUND_SCENE_ENABLED', 'false')
    expect((await POST(req)).status).toBe(404); expect(req.bodyUsed).toBe(false)
  })
  it('inspects bytes rather than browser MIME and creates a private image asset', async () => {
    const response = await POST(request(png()))
    expect(response.status).toBe(201)
    const { asset } = await response.json()
    expect(asset).toMatchObject({ kind: 'image', mimeType: 'image/png', displayName: 'picture.png' })
    const row = mocks.store.tables.audio_scene_assets[0]
    expect(row.publisher_id).toBe(USER)
    expect(row.storage_path).toBe(`${USER}/assets/${asset.id}/source.png`)
    expect(JSON.stringify(asset)).not.toMatch(/storage_path|publisher_id/)
  })
  it('requires audio consent and complete valid PCM fields, then retains the full normalized source', async () => {
    const file = () => new File([Buffer.alloc(40 * 16000)], 'sample.pcm')
    expect((await POST(request(file()))).status).toBe(400)
    expect((await POST(request(file(), { consentConfirmed: 'true' }))).status).toBe(400)
    const response = await POST(request(file(), { consentConfirmed: 'true', sampleRate: '8000', channels: '1', bitsPerSample: '16' }))
    expect(response.status).toBe(201)
    const { asset } = await response.json()
    expect(asset.mimeType).toBe('audio/mpeg'); expect(asset.durationSeconds).toBeGreaterThan(39)
    expect(mocks.store.tables.audio_scene_assets[0].audio_consent_at).toBeTruthy()
  })
  it('rejects oversized and malformed multipart data safely', async () => {
    const huge = request(new File([Buffer.alloc(10 * 1024 * 1024 + 1)], 'large.mp3'))
    expect((await POST(huge)).status).toBe(413)
    const invalid = await POST(request(new File(['https://internal/private'], 'fake.mp3'), { consentConfirmed: 'true' }))
    expect(invalid.status).toBe(400)
    expect(await invalid.text()).not.toMatch(/internal|ffmpeg|\/tmp/)
    const double = new FormData(); double.append('file', png()); double.append('file', png())
    expect((await POST(new NextRequest('https://a47.test', { method: 'POST', body: double }))).status).toBe(400)
  })
  it('does not let a PCM extension bypass its mandatory format descriptor', async () => {
    const disguised = new File([Buffer.from('89504e470d0a1a0a', 'hex')], 'sample.pcm')
    expect((await POST(request(disguised))).status).toBe(400)
    expect(mocks.store.objects.size).toBe(0)
  })
  it('removes the uploaded object if its database insert fails', async () => {
    mocks.store.state.insertError = true
    const result = await POST(request(png()))
    expect(result.status).toBe(500); expect(mocks.store.objects.size).toBe(0); expect(mocks.store.removed).toHaveLength(1)
    expect(await result.text()).not.toContain('private db detail')
  })
  it('soft deletes only the owned asset and never generation snapshots', async () => {
    const path = `${USER}/assets/${ID}/source.mp3`
    const snapshot = `${USER}/generations/${GENERATION}/inputs/0.mp3`
    mocks.store.tables.audio_scene_assets = [{ id: ID, publisher_id: USER, storage_path: path, deleted_at: null }]
    mocks.store.objects.set(`audio-scenes/${path}`, Buffer.from('sample')); mocks.store.objects.set(`audio-scenes/${snapshot}`, Buffer.from('snapshot'))
    const response = await DELETE(new NextRequest('https://a47.test'), { params: Promise.resolve({ id: ID }) })
    expect(response.status).toBe(200); expect(mocks.store.tables.audio_scene_assets[0].deleted_at).toBeTruthy()
    expect(mocks.store.objects.has(`audio-scenes/${snapshot}`)).toBe(true)
    expect(mocks.store.removed).toEqual([`audio-scenes/${path}`])
  })
  it('refuses another owner or a corrupted storage path', async () => {
    mocks.store.tables.audio_scene_assets = [{ id: ID, publisher_id: GENERATION, storage_path: `${GENERATION}/assets/${ID}/source.mp3` }]
    expect((await DELETE(new NextRequest('https://a47.test'), { params: Promise.resolve({ id: ID }) })).status).toBe(404)
    mocks.store.tables.audio_scene_assets[0].publisher_id = USER
    expect((await DELETE(new NextRequest('https://a47.test'), { params: Promise.resolve({ id: ID }) })).status).toBe(404)
    expect(mocks.store.removed).toEqual([])
  })
})
