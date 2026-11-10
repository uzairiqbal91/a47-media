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
import { fakeStore, USER, ID, GENERATION, type TestRow } from '@/lib/ai/__tests__/audio-scene-test-support'

const mocks = vi.hoisted(() => ({ store: null as unknown as ReturnType<typeof fakeStore>, snapshot: vi.fn(), cleanup: vi.fn(), rpc: vi.fn(), dispatch: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => mocks.store.client, createServiceClient: async () => ({ ...mocks.store.service, rpc: mocks.rpc }) }))
vi.mock('@/lib/ai/audio-scene-references', () => ({ AUDIO_SCENE_BUCKET: 'audio-scenes', resolveAndSnapshotAudioSceneInputs: mocks.snapshot, cleanupAudioSceneInputSnapshots: mocks.cleanup, AudioSceneReferenceError: class extends Error {} }))
vi.mock('@/lib/ai/audio-scene-dispatch', () => ({ dispatchAudioSceneGeneration: mocks.dispatch }))
import { GET, POST } from './route'

const config = { speechRate: 0, loudness: 0, pitch: 0, format: 'mp3', sampleRate: 44100 }
function body(patch: TestRow = {}) { return { generationId: GENERATION, sourceMode: 'text', promptParts: [{ type: 'text', text: 'Rain outside.' }], references: [], imageAssetId: null, requestedDurationSeconds: 30, config, ...patch } }
function post(value = body()) { return POST(new NextRequest('https://a47.test/api/audio-scenes', { method: 'POST', body: JSON.stringify(value) })) }
function row(patch: TestRow = {}) { return { id: GENERATION, publisher_id: USER, media_request_id: ID, source_mode: 'text', prompt: 'Rain outside.', prompt_parts: body().promptParts, reference_manifest: [], output_config: config, requested_duration_sec: 30, credits_charged: 1, credits_refunded: false, model: 'seed-audio-1.0', status: 'queued', output_duration_sec: null, created_at: '2026-09-15', completed_at: null, provider_request_id: 'private-provider', workflow_run_id: 'private-workflow', error_message: 'private-error', ...patch } }
beforeEach(() => {
  mocks.store = fakeStore(); mocks.store.tables.credits = [{ publisher_id: USER, balance: 100 }]
  mocks.snapshot.mockReset().mockResolvedValue({ safeManifest: [], snapshotPaths: [] }); mocks.cleanup.mockReset().mockResolvedValue(undefined)
  mocks.dispatch.mockReset().mockResolvedValue({ started: true, bound: true })
  mocks.rpc.mockReset().mockImplementation(async (_name, args) => {
    const accepted = row({ prompt: args.p_prompt, prompt_parts: args.p_prompt_parts, reference_manifest: args.p_reference_manifest, requested_duration_sec: args.p_requested_duration_sec, credits_charged: args.p_credits })
    mocks.store.tables.audio_scene_generations = [accepted]; mocks.store.tables.credits[0].balance = 100 - args.p_credits
    return { data: accepted, error: null }
  })
  vi.stubEnv('AUDIO_STUDIO_SOUND_SCENE_ENABLED', 'true')
  vi.stubEnv('AUDIO_STUDIO_IMAGE_MODE_ENABLED', 'false'); vi.stubEnv('AUDIO_STUDIO_TIMING_ENABLED', 'false')
})
it('blocks anonymous users before snapshots or charges', async () => {
  mocks.store.state.user = null; expect((await post()).status).toBe(401); expect((await GET()).status).toBe(401)
  vi.stubEnv('AUDIO_STUDIO_SOUND_SCENE_ENABLED', 'false'); mocks.store.state.user = USER
  expect((await post()).status).toBe(404); expect((await GET()).status).toBe(404)
  expect(mocks.snapshot).not.toHaveBeenCalled(); expect(mocks.rpc).not.toHaveBeenCalled()
})
it.each([
  { generationId: 'bad' }, { promptParts: [] }, { promptParts: [{ type: 'bad', text: 'rain' }] },
  { promptParts: [{ type: 'text', text: '' }] }, { promptParts: [{ type: 'text', text: 'a'.repeat(3001) }] },
  { promptParts: [{ type: 'text', text: '@Au' }, { type: 'text', text: 'dio1 hi' }] },
  { requestedDurationSeconds: 4 }, { requestedDurationSeconds: 121 }, { requestedDurationSeconds: 5.5 },
  ...['speechRate', 'loudness'].flatMap(key => [-51, 101, 0.5].map(value => ({ config: { ...config, [key]: value } }))),
  ...[-13, 13, 0.5].map(pitch => ({ config: { ...config, pitch } })),
  { config: { ...config, format: 'wav' } }, { config: { ...config, sampleRate: 48000 } },
  { imageAssetId: ID }, { sourceMode: 'image', imageAssetId: ID },
  { references: [{ referenceKey: `upload:${ID}`, clipStartSeconds: 0, clipDurationSeconds: 5 }] },
  { promptParts: [{ type: 'reference', referenceKey: `upload:${ID}` }] },
])('rejects malformed or unsupported request before snapshotting: %j', async patch => {
  expect((await post(body(patch))).status).toBe(400)
  expect(mocks.snapshot).not.toHaveBeenCalled(); expect(mocks.rpc).not.toHaveBeenCalled()
})
it('accepts a 100ms timing window only when the timing feature is enabled', async () => {
  const timed = body({ promptParts: [{ type: 'timing', startMilliseconds: 2200, endMilliseconds: 9000 }, { type: 'text', text: 'Rain' }] })
  expect((await post(timed)).status).toBe(400)
  expect(mocks.snapshot).not.toHaveBeenCalled(); expect(mocks.rpc).not.toHaveBeenCalled()
  vi.stubEnv('AUDIO_STUDIO_TIMING_ENABLED', 'true')
  expect((await post(timed)).status).toBe(202)
  expect(mocks.rpc).toHaveBeenCalledWith('create_audio_scene_generation', expect.objectContaining({ p_prompt_parts: timed.promptParts }))
})
it.each([
  { startMilliseconds: 2201, endMilliseconds: 9000 }, { startMilliseconds: 2200, endMilliseconds: 9001 },
  { startMilliseconds: 9000, endMilliseconds: 2200 }, { startMilliseconds: 0, endMilliseconds: 30_100 },
])('rejects invalid timing windows before charging: %j', timing => {
  vi.stubEnv('AUDIO_STUDIO_TIMING_ENABLED', 'true')
  return post(body({ promptParts: [{ type: 'timing', ...timing }, { type: 'text', text: 'Rain' }] })).then(response => {
    expect(response.status).toBe(400); expect(mocks.snapshot).not.toHaveBeenCalled(); expect(mocks.rpc).not.toHaveBeenCalled()
  })
})
it.each([5, 120])('accepts duration boundary %s and valid control boundaries', async seconds => {
  const response = await post(body({ requestedDurationSeconds: seconds, config: { ...config, speechRate: -50, loudness: 100, pitch: -12 } }))
  expect(response.status).toBe(202); expect(mocks.rpc).toHaveBeenCalledWith('create_audio_scene_generation', expect.objectContaining({ p_requested_duration_sec: seconds, p_credits: seconds, p_publisher_id: USER, p_provider_request_id: GENERATION }))
})
it('reserves the provider duration suffix before snapshotting', async () => {
  expect((await post(body({ promptParts: [{ type: 'text', text: 'x'.repeat(2972) }] }))).status).toBe(400)
  expect(mocks.snapshot).not.toHaveBeenCalled()
})
it('orders snapshots by first prompt appearance and renders server labels', async () => {
  const a = `upload:${ID}`, b = `voiceover:${GENERATION}`
  mocks.snapshot.mockResolvedValue({ safeManifest: [{ referenceKey: b, label: 'Narrator' }, { referenceKey: a, label: 'Rain' }], snapshotPaths: [] })
  const response = await post(body({ promptParts: [{ type: 'reference', referenceKey: b }, { type: 'text', text: ' with ' }, { type: 'reference', referenceKey: a }, { type: 'reference', referenceKey: b }], references: [a, b].map(referenceKey => ({ referenceKey, clipStartSeconds: 0, clipDurationSeconds: 5 })) }))
  expect(response.status).toBe(202)
  expect(mocks.snapshot.mock.calls[0][0].references.map((value: { referenceKey: string }) => value.referenceKey)).toEqual([b, a])
  expect(mocks.rpc.mock.calls[0][1].p_prompt).toBe('@Narrator with @Rain@Narrator')
  expect(mocks.snapshot.mock.invocationCallOrder[0]).toBeLessThan(mocks.rpc.mock.invocationCallOrder[0])
  expect(mocks.rpc.mock.invocationCallOrder[0]).toBeLessThan(mocks.dispatch.mock.invocationCallOrder[0])
})
it.each([-1, 31, 0])('rejects invalid reference clips %s before snapshots', async duration => {
  const referenceKey = `upload:${ID}`
  expect((await post(body({ promptParts: [{ type: 'reference', referenceKey }], references: [{ referenceKey, clipStartSeconds: 0, clipDurationSeconds: duration }] }))).status).toBe(400)
  expect(mocks.snapshot).not.toHaveBeenCalled()
})
it('rejects duplicate sources, more than three references, negative offsets, and mixed image/audio', async () => {
  const selection = { referenceKey: `upload:${ID}`, clipStartSeconds: 0, clipDurationSeconds: 5 }
  const promptParts = [{ type: 'reference', referenceKey: selection.referenceKey }]
  expect((await post(body({ promptParts, references: [selection, selection] }))).status).toBe(400)
  expect((await post(body({ promptParts, references: [{ ...selection, clipStartSeconds: -1 }] }))).status).toBe(400)
  const references = ['upload', 'voiceover', 'sound-scene', 'cloned-voice'].map(kind => ({ ...selection, referenceKey: `${kind}:${ID}` }))
  expect((await post(body({ references, promptParts: references.map(item => ({ type: 'reference', referenceKey: item.referenceKey })) }))).status).toBe(400)
  vi.stubEnv('AUDIO_STUDIO_IMAGE_MODE_ENABLED', 'true')
  expect((await post(body({ sourceMode: 'image', imageAssetId: ID, references: [selection], promptParts }))).status).toBe(400)
  expect(mocks.snapshot).not.toHaveBeenCalled()
})
it('rejects non-owned references without charging', async () => {
  const { AudioSceneReferenceError } = await import('@/lib/ai/audio-scene-references')
  mocks.snapshot.mockRejectedValue(new AudioSceneReferenceError())
  const response = await post(); expect(response.status).toBe(400); expect(mocks.rpc).not.toHaveBeenCalled()
})
it('returns current balance and removes only rejected snapshots for insufficient credits', async () => {
  const paths = [`${USER}/generations/${GENERATION}/inputs/0.mp3`]
  mocks.snapshot.mockResolvedValue({ safeManifest: [], snapshotPaths: paths })
  mocks.rpc.mockResolvedValue({ data: null, error: { message: 'Insufficient credits', code: 'P0001' } })
  mocks.store.tables.credits[0].balance = 0
  const response = await post(); expect(response.status).toBe(402); expect((await response.json()).balance).toBe(0)
  expect(mocks.cleanup).toHaveBeenCalledWith(USER, GENERATION, paths); expect(mocks.dispatch).not.toHaveBeenCalled()
})
it('retains snapshots when acceptance outcome is unknown', async () => {
  mocks.rpc.mockRejectedValue(new Error('lost response private detail'))
  const response = await post(); expect(response.status).toBe(503); expect(await response.text()).not.toContain('private detail')
  expect(mocks.cleanup).not.toHaveBeenCalled(); expect(mocks.dispatch).not.toHaveBeenCalled()
})
it('returns existing owned submissions without a second charge and conflicts on changed input', async () => {
  mocks.store.tables.audio_scene_generations = [row()]
  const replay = await post()
  expect(replay.status).toBe(200)
  expect((await replay.json()).replayed).toBe(true)
  expect((await post(body({ requestedDurationSeconds: 60 }))).status).toBe(409)
  expect(mocks.snapshot).not.toHaveBeenCalled(); expect(mocks.rpc).not.toHaveBeenCalled(); expect(mocks.dispatch).not.toHaveBeenCalled()
})
it.each([false, 'throw'])('returns queued 202 when immediate dispatch fails: %s', async failure => {
  if (failure === 'throw') mocks.dispatch.mockRejectedValue(new Error('private failure'))
  else mocks.dispatch.mockResolvedValue({ started: false, bound: null })
  const response = await post(); expect(response.status).toBe(202)
  const data = await response.json(); expect(data.balance).toBe(70); expect(data.generation.status).toBe('queued')
  expect(JSON.stringify(data)).not.toMatch(/private-|reference_manifest|provider_request|workflow_run|output_path/)
  expect(mocks.cleanup).not.toHaveBeenCalled()
})
it('lists only the newest 50 owned public rows and signs completed output for fifteen minutes', async () => {
  mocks.store.tables.audio_scene_generations = Array.from({ length: 52 }, (_, index) => row({ id: `id-${index}`, created_at: String(index).padStart(3, '0') }))
  const path = `${USER}/generations/${GENERATION}/output.mp3`
  mocks.store.tables.audio_scene_generations.push(row({ status: 'completed', output_path: path, created_at: '999' }), row({ publisher_id: ID, created_at: 'zzz' }))
  mocks.store.objects.set(`audio-scenes/${path}`, Buffer.from('output'))
  const response = await GET(); const data = await response.json()
  expect(data.generations).toHaveLength(50); expect(data.generations[0].id).toBe(GENERATION)
  expect(data.generations[1].id).toBe('id-51'); expect(mocks.store.signed).toEqual([{ bucket: 'audio-scenes', path, ttl: 900 }])
  expect(JSON.stringify(data)).not.toMatch(/private-|publisher_id|reference_manifest|workflow_run|output_path/)
  expect(response.headers.get('cache-control')).toContain('no-store')
})
it('rejects malformed JSON before snapshotting', async () => {
  const response = await POST(new NextRequest('https://a47.test', { method: 'POST', body: '{invalid' }))
  expect(response.status).toBe(400); expect(mocks.snapshot).not.toHaveBeenCalled(); expect(mocks.rpc).not.toHaveBeenCalled()
})
it('accepts gated image input with its inspected manifest and no audio selections', async () => {
  vi.stubEnv('AUDIO_STUDIO_IMAGE_MODE_ENABLED', 'true')
  const manifest = [{ kind: 'image', sourceId: ID, label: 'Street', mimeType: 'image/png', extension: 'png' }]
  mocks.snapshot.mockResolvedValue({ safeManifest: manifest, snapshotPaths: [`${USER}/generations/${GENERATION}/inputs/image.png`] })
  const response = await post(body({ sourceMode: 'image', imageAssetId: ID }))
  expect(response.status).toBe(202)
  expect(mocks.rpc).toHaveBeenCalledWith('create_audio_scene_generation', expect.objectContaining({ p_source_mode: 'image', p_reference_manifest: manifest }))
})
it('rejects a prompt expanded past 3000 characters by server labels and cleans unaccepted snapshots', async () => {
  const referenceKey = `upload:${ID}`
  const path = `${USER}/generations/${GENERATION}/inputs/0.mp3`
  mocks.snapshot.mockResolvedValue({ safeManifest: [{ referenceKey, label: 'L'.repeat(255) }], snapshotPaths: [path] })
  const response = await post(body({ promptParts: Array.from({ length: 12 }, () => ({ type: 'reference', referenceKey })), references: [{ referenceKey, clipStartSeconds: 0, clipDurationSeconds: 5 }] }))
  expect(response.status).toBe(400); expect(mocks.rpc).not.toHaveBeenCalled(); expect(mocks.cleanup).toHaveBeenCalledWith(USER, GENERATION, [path])
})
it('accepts all three references and the exact provider prompt boundary', async () => {
  const response = await post(body({ promptParts: [{ type: 'text', text: 'x'.repeat(2971) }] }))
  expect(response.status).toBe(202)
  const references = ['upload', 'voiceover', 'sound-scene'].map(kind => ({ referenceKey: `${kind}:${ID}`, clipStartSeconds: 0, clipDurationSeconds: 30 }))
  mocks.store.tables.audio_scene_generations = []
  mocks.snapshot.mockResolvedValue({ safeManifest: references.map(item => ({ ...item, label: 'Audio' })), snapshotPaths: [] })
  expect((await post(body({ references, promptParts: references.map(item => ({ type: 'reference', referenceKey: item.referenceKey })) }))).status).toBe(202)
})
it('compares repeat requests against ordered clips and handles database JSON key ordering', async () => {
  const a = { referenceKey: `upload:${ID}`, clipStartSeconds: 0, clipDurationSeconds: 5 }
  const b = { referenceKey: `sound-scene:${ID}`, clipStartSeconds: 1, clipDurationSeconds: 5 }
  const promptParts = [{ type: 'reference', referenceKey: b.referenceKey }, { type: 'reference', referenceKey: a.referenceKey }]
  mocks.store.tables.audio_scene_generations = [row({ prompt_parts: promptParts, reference_manifest: [b, a].map(item => ({ label: 'Label', kind: 'upload', ...item })), output_config: { format: 'mp3', sampleRate: 44100, pitch: 0, loudness: 0, speechRate: 0 } })]
  expect((await post(body({ promptParts, references: [a, b] }))).status).toBe(200)
  expect((await post(body({ promptParts, references: [a, { ...b, clipDurationSeconds: 6 }] }))).status).toBe(409)
  expect(mocks.rpc).not.toHaveBeenCalled(); expect(mocks.snapshot).not.toHaveBeenCalled()
})
it('retains snapshots on a returned transport error and an atomic ID conflict', async () => {
  mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'secret transport data', code: '' } })
  const response = await post(); expect(response.status).toBe(503); expect(await response.text()).not.toContain('secret')
  mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Sound Scene idempotency conflict', code: 'P0001' } })
  expect((await post()).status).toBe(409)
  expect(mocks.cleanup).not.toHaveBeenCalled(); expect(mocks.dispatch).not.toHaveBeenCalled()
})
