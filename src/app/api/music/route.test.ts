// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'

// ENG-925: the external (review-only) gate is tested in __tests__/security/external-review-only.test.ts.
// Here the caller is a regular creator, so the gate lets them through without touching the stubs.
vi.mock('@/lib/workspace/mc-capability-gates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/mc-capability-gates')>()),
  forbidIfExternal: vi.fn(async () => null),
  forbidExternalUser: vi.fn(async () => null),
}))
import { NextRequest } from 'next/server'
import { fakeStore, GENERATION, USER, ID } from '@/lib/ai/__tests__/audio-scene-test-support'

const mocks = vi.hoisted(() => ({ store: null as unknown as ReturnType<typeof fakeStore>, rpc: vi.fn(), dispatch: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => mocks.store.client,
  createServiceClient: async () => ({ ...mocks.store.service, rpc: mocks.rpc }) }))
vi.mock('@/lib/ai/music-dispatch', () => ({ dispatchMusicGeneration: mocks.dispatch }))
import { GET, POST } from './route'

const outputPath = `${USER}/music/${GENERATION}/output.mp3`
const body = (patch: Record<string, unknown> = {}) => ({ generationId: GENERATION, trackType: 'song',
  length: 'full', brief: 'Bright indie pop', lyricMode: 'provided', providedLyrics: 'My own chorus', ...patch })
const post = (value: unknown = body()) => POST(new NextRequest('https://a47.test/api/music', {
  method: 'POST', body: JSON.stringify(value),
}))
const row = (patch: Record<string, unknown> = {}) => ({ id: GENERATION, publisher_id: USER,
  media_request_id: GENERATION, track_type: 'song', length: 'full', brief: 'Bright indie pop',
  lyric_mode: 'provided', provided_lyrics: 'My own chorus', generated_lyrics: null,
  model: 'lyria-3.5', credits_charged: 2, credits_refunded: false, status: 'queued',
  output_path: null, output_duration_sec: null, created_at: '2026-09-24T00:00:00Z',
  completed_at: null, interaction_id: 'private-google-id', workflow_run_id: 'private-workflow',
  ...patch })

beforeEach(() => {
  vi.stubEnv('AUDIO_STUDIO_MUSIC_ENABLED', 'true')
  vi.stubEnv('AUDIO_STUDIO_MUSIC_ALLOWLIST', USER)
  mocks.store = fakeStore()
  mocks.store.tables.credits = [{ publisher_id: USER, balance: 10 }]
  mocks.dispatch.mockReset().mockResolvedValue({ started: true, bound: true })
  mocks.rpc.mockReset().mockImplementation(async (_name, args) => {
    const created = row({ id: args.p_generation_id, publisher_id: args.p_publisher_id,
      track_type: args.p_track_type, length: args.p_length, brief: args.p_brief,
      lyric_mode: args.p_lyric_mode, provided_lyrics: args.p_provided_lyrics })
    mocks.store.tables.music_generations = [created]
    mocks.store.tables.credits[0].balance = 8
    return { data: created, error: null }
  })
})

it('requires an authenticated, enabled, allowlisted creator for POST', async () => {
  mocks.store.state.user = null
  expect((await post()).status).toBe(401)
  mocks.store.state.user = USER
  vi.stubEnv('AUDIO_STUDIO_MUSIC_ENABLED', 'false')
  expect((await post()).status).toBe(404)
  vi.stubEnv('AUDIO_STUDIO_MUSIC_ENABLED', 'true')
  vi.stubEnv('AUDIO_STUDIO_MUSIC_ALLOWLIST', ID)
  expect((await post()).status).toBe(404)
  expect(mocks.rpc).not.toHaveBeenCalled()
})

it.each([
  { generationId: 'bad' }, { length: 'other' }, { brief: ' ' }, { brief: 'x'.repeat(2001) },
  { trackType: 'background', lyricMode: 'provided' },
  { lyricMode: 'generated', providedLyrics: 'should be absent' },
  { lyricMode: 'provided', providedLyrics: null },
  { providedLyrics: 'x'.repeat(5001) }, { credits: 0 }, { model: 'lyria-3.5' },
])('rejects invalid or client-priced fields before charge: %j', async patch => {
  expect((await post(body(patch))).status).toBe(400)
  expect(mocks.rpc).not.toHaveBeenCalled()
})

it('charges from server-owned inputs and returns no private Google or storage data', async () => {
  const response = await post()
  expect(response.status).toBe(202)
  expect(mocks.rpc).toHaveBeenCalledWith('create_music_generation', {
    p_generation_id: GENERATION, p_publisher_id: USER, p_track_type: 'song',
    p_length: 'full', p_brief: 'Bright indie pop', p_lyric_mode: 'provided',
    p_provided_lyrics: 'My own chorus',
  })
  expect(mocks.dispatch).toHaveBeenCalledTimes(1)
  expect((await response.json()).balance).toBe(8)
  expect(await (await GET()).text()).not.toContain('private-google-id')
})

it('returns an identical prior submission without charging again and conflicts on changed lyrics', async () => {
  mocks.store.tables.music_generations = [row()]
  expect((await post()).status).toBe(200)
  expect((await post(body({ providedLyrics: 'Different chorus' }))).status).toBe(409)
  expect(mocks.rpc).not.toHaveBeenCalled()
})

it('holds an uncertain charge response for lookup instead of resubmitting', async () => {
  mocks.rpc.mockRejectedValue(new Error('private database timeout'))
  const response = await post()
  expect(response.status).toBe(503)
  expect(await response.text()).not.toContain('private database')
  expect(mocks.dispatch).not.toHaveBeenCalled()
})

it('returns 402 with the current balance when the atomic charge rejects', async () => {
  mocks.store.tables.credits[0].balance = 1
  mocks.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Insufficient credits' } })
  const response = await post()
  expect(response.status).toBe(402)
  expect((await response.json()).balance).toBe(1)
  expect(mocks.dispatch).not.toHaveBeenCalled()
})

it('accepts an instrumental clip with no lyrics fields', async () => {
  const response = await post(body({ trackType: 'background', length: 'clip',
    lyricMode: null, providedLyrics: null }))
  expect(response.status).toBe(202)
  expect(mocks.rpc).toHaveBeenCalledWith('create_music_generation', expect.objectContaining({
    p_track_type: 'background', p_length: 'clip', p_lyric_mode: null, p_provided_lyrics: null,
  }))
})

it('keeps owner reads available after the creation switch is disabled', async () => {
  mocks.store.tables.music_generations = [row({ status: 'completed', output_path: outputPath })]
  mocks.store.objects.set(`audio-scenes/${outputPath}`, Buffer.from('ID3audio'))
  vi.stubEnv('AUDIO_STUDIO_MUSIC_ENABLED', 'false')
  const response = await GET()
  expect(response.status).toBe(200)
  const value = await response.json()
  expect(value.generations[0].outputUrl).toContain(outputPath)
  expect(JSON.stringify(value)).not.toContain('private-google-id')
  expect(JSON.stringify(value)).not.toContain('output_path')
})

it('never signs a mismatched or foreign Music output path', async () => {
  mocks.store.tables.music_generations = [row({ status: 'completed', output_path: `${ID}/music/${GENERATION}/output.mp3` }),
    row({ id: ID, publisher_id: ID })]
  const response = await GET()
  expect((await response.json()).generations).toMatchObject([{ outputUrl: null }])
  expect(mocks.store.signed).toHaveLength(0)
})
