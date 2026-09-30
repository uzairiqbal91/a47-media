// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeStore, GENERATION, ID, USER } from './audio-scene-test-support'
const mocks = vi.hoisted(() => ({ store: null as unknown as ReturnType<typeof fakeStore> }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => mocks.store.client, createServiceClient: async () => mocks.store.service }))
vi.mock('../audio-scene-media', async importOriginal => ({
  ...await importOriginal<typeof import('../audio-scene-media')>(),
  inspectAudioSource: async (bytes: Buffer) => ({ mimeType: 'audio/mpeg', durationSeconds: 40, byteSize: bytes.length }),
  normalizeAudioReference: async (_bytes: Buffer, options: { clipDurationSeconds: number }) => ({ bytes: Buffer.from('ID3 normalized'), mimeType: 'audio/mpeg', durationSeconds: options.clipDurationSeconds, extension: 'mp3' }),
}))
import { cleanupAudioSceneInputSnapshots, listAudioSceneReferences, resolveAndSnapshotAudioSceneInputs } from '../audio-scene-references'

function seed() {
  const s = mocks.store
  s.tables.voice_samples = [{ id: ID, slug: 'ilmu-female-1', voice_label: 'Stock', storage_bucket: 'voice-samples', storage_path: 'stock.mp3' }]
  s.tables.cloned_voices = [{ id: ID, publisher_id: USER, name: 'Clone', status: 'ready', ref_audio_bucket: 'voice-clone-samples', ref_audio_path: `${USER}/clone.mp3`, sample_duration_seconds: 10 }]
  s.tables.audio_scene_assets = [{ id: ID, publisher_id: USER, kind: 'audio', display_name: 'Upload', storage_path: `${USER}/assets/${ID}/source.mp3`, duration_sec: 40, deleted_at: null }]
  s.tables.ai_voice_generations = [{ id: ID, publisher_id: USER, status: 'completed', input_text: 'Voiceover', storage_path: `${USER}/voice.mp3`, duration_sec: 20 }]
  s.tables.audio_scene_generations = [{ id: ID, publisher_id: USER, status: 'completed', prompt: 'Scene', output_path: `${USER}/scene.mp3`, output_duration_sec: 20 }]
  for (const path of ['voice-samples/stock.mp3', `voice-clone-samples/${USER}/clone.mp3`, `audio-scenes/${USER}/assets/${ID}/source.mp3`, `ai-voice/${USER}/voice.mp3`, `audio-scenes/${USER}/scene.mp3`]) s.objects.set(path, Buffer.from('ID3 sample'))
}
beforeEach(() => { mocks.store = fakeStore(); vi.stubGlobal('fetch', mocks.store.fetch); seed() })
describe('audio scene reference ownership', () => {
  it('uses persisted input_text for Voiceover discovery and snapshot labels', async () => {
    mocks.store.tables.ai_voice_generations[0].input_text = 'Zulu Voiceover'
    mocks.store.tables.ai_voice_generations.push({ id: GENERATION, publisher_id: USER, status: 'completed', input_text: 'Alpha Voiceover', storage_path: `${USER}/voice.mp3`, duration_sec: 20 })
    const options = await listAudioSceneReferences(USER, 'voiceover')
    expect(options.map(option => [option.referenceKey, option.label])).toEqual([
      [`voiceover:${GENERATION}`, 'Alpha Voiceover'],
      [`voiceover:${ID}`, 'Zulu Voiceover'],
    ])
    mocks.store.tables.ai_voice_generations.pop()
    const result = await resolveAndSnapshotAudioSceneInputs({ userId: USER, generationId: GENERATION, sourceMode: 'text', imageAssetId: null,
      references: [{ referenceKey: `voiceover:${ID}`, clipStartSeconds: 0, clipDurationSeconds: 10 }] })
    expect(result.safeManifest).toEqual([{ referenceKey: `voiceover:${ID}`, kind: 'voiceover', sourceId: ID, label: 'Zulu Voiceover', clipStartSeconds: 0, clipDurationSeconds: 10 }])
    expect(mocks.store.objects.get(`audio-scenes/${USER}/generations/${GENERATION}/inputs/0.mp3`)?.toString()).toBe('ID3 normalized')
  })
  it('lists all five source kinds in grouped order with brief signed previews', async () => {
    const options = await listAudioSceneReferences(USER, '')
    expect(options.map(option => option.kind)).toEqual(['stock-voice', 'cloned-voice', 'upload', 'voiceover', 'sound-scene'])
    expect(options.map(option => option.group)).toEqual(['My Voices', 'My Voices', 'Uploads', 'Previous Creations', 'Previous Creations'])
    expect(options[2].requiresClip).toBe(true)
    expect(mocks.store.signed.every(item => item.ttl === 300)).toBe(true)
    expect(mocks.store.signedBatches).toEqual(expect.arrayContaining([
      expect.objectContaining({ bucket: 'voice-samples', paths: ['stock.mp3'], ttl: 300 }),
      expect.objectContaining({ bucket: 'voice-clone-samples', paths: [`${USER}/clone.mp3`], ttl: 300 }),
      expect.objectContaining({ bucket: 'audio-scenes', paths: [`${USER}/assets/${ID}/source.mp3`, `${USER}/scene.mp3`], ttl: 300 }),
      expect.objectContaining({ bucket: 'ai-voice', paths: [`${USER}/voice.mp3`], ttl: 300 }),
    ]))
    expect(mocks.store.getUser).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(options)).not.toMatch(/storage_path|sourceBucket|voice_id/)
  })
  it('filters search and excludes missing, deleted, failed and non-owned sources', async () => {
    expect((await listAudioSceneReferences(USER, 'upload')).map(option => option.kind)).toEqual(['upload'])
    mocks.store.tables.audio_scene_assets[0].deleted_at = '2026-09-15'
    mocks.store.tables.ai_voice_generations[0].status = 'failed'
    mocks.store.tables.audio_scene_generations[0].publisher_id = GENERATION
    mocks.store.tables.cloned_voices[0].ref_audio_path = `${GENERATION}/stolen.mp3`
    mocks.store.objects.delete('voice-samples/stock.mp3')
    expect(await listAudioSceneReferences(USER, '')).toEqual([])
  })
  it('reauthenticates human actor even when supplied an owned user id', async () => {
    mocks.store.state.user = GENERATION
    await expect(listAudioSceneReferences(USER, '')).rejects.toThrow()
    await expect(resolveAndSnapshotAudioSceneInputs({ userId: USER, generationId: GENERATION, sourceMode: 'text', references: [], imageAssetId: null })).rejects.toThrow()
  })
  it('accepts a text scene when the caller already authorized this publisher', async () => {
    mocks.store.state.user = GENERATION
    const result = await resolveAndSnapshotAudioSceneInputs({ userId: USER, generationId: GENERATION, sourceMode: 'text', references: [], imageAssetId: null, actorAlreadyAuthorized: true })
    expect(result).toEqual({ safeManifest: [], snapshotPaths: [] })
  })
  it('snapshots unique sources in first appearance order and never copies client labels', async () => {
    const selections = [{ referenceKey: `upload:${ID}`, clipStartSeconds: 5, clipDurationSeconds: 20 }, { referenceKey: 'stock-voice:ilmu-female-1', clipStartSeconds: 0, clipDurationSeconds: 10 }]
    const result = await resolveAndSnapshotAudioSceneInputs({ userId: USER, generationId: GENERATION, sourceMode: 'text', references: [...selections, selections[0]], imageAssetId: null })
    expect(result.snapshotPaths).toEqual([`${USER}/generations/${GENERATION}/inputs/0.mp3`, `${USER}/generations/${GENERATION}/inputs/1.mp3`])
    expect(result.safeManifest[0]).toEqual({ referenceKey: `upload:${ID}`, kind: 'upload', sourceId: ID, label: 'Upload', clipStartSeconds: 5, clipDurationSeconds: 20 })
    expect(JSON.stringify(result.safeManifest)).not.toMatch(/https:|sourcePath|sourceBucket/)
    expect(mocks.store.objects.get(`audio-scenes/${result.snapshotPaths[0]}`)?.toString()).toBe('ID3 normalized')
  })
  it.each(['https://evil.test/a.mp3', 'stock-voice:voice_1', `upload:${GENERATION}`])('refuses arbitrary or unavailable key %s', async referenceKey => {
    await expect(resolveAndSnapshotAudioSceneInputs({ userId: USER, generationId: GENERATION, sourceMode: 'text', references: [{ referenceKey, clipStartSeconds: 0, clipDurationSeconds: 10 }], imageAssetId: null })).rejects.toThrow()
    expect(mocks.store.state.uploaded).toBe(0)
  })
  it('rejects mixed image/audio modes and more than three sources', async () => {
    const base = { userId: USER, generationId: GENERATION, sourceMode: 'text' as const, references: [], imageAssetId: ID }
    await expect(resolveAndSnapshotAudioSceneInputs(base)).rejects.toThrow()
    await expect(resolveAndSnapshotAudioSceneInputs({ ...base, sourceMode: 'image', references: [{ referenceKey: `upload:${ID}`, clipStartSeconds: 0, clipDurationSeconds: 1 }] })).rejects.toThrow()
    await expect(resolveAndSnapshotAudioSceneInputs({ ...base, imageAssetId: null, references: ['upload', 'cloned-voice', 'voiceover', 'sound-scene'].map(kind => ({ referenceKey: `${kind}:${ID}`, clipStartSeconds: 0, clipDurationSeconds: 1 })) })).rejects.toThrow()
  })
  it('cleans partial snapshots on failure and preserves snapshots of accepted jobs', async () => {
    mocks.store.state.uploadErrorAt = 1
    await expect(resolveAndSnapshotAudioSceneInputs({ userId: USER, generationId: GENERATION, sourceMode: 'text', imageAssetId: null, references: ['upload', 'voiceover'].map(kind => ({ referenceKey: `${kind}:${ID}`, clipStartSeconds: 0, clipDurationSeconds: 10 })) })).rejects.toThrow()
    expect(mocks.store.removed).toEqual([`audio-scenes/${USER}/generations/${GENERATION}/inputs/0.mp3`])
    mocks.store.tables.audio_scene_generations.push({ id: GENERATION, publisher_id: USER, status: 'queued' })
    await expect(cleanupAudioSceneInputSnapshots(USER, GENERATION, [`${USER}/generations/${GENERATION}/inputs/0.mp3`])).rejects.toThrow()
    expect(mocks.store.removed).toHaveLength(1)
  })
  it('rejects oversized storage reads before normalization', async () => {
    mocks.store.objects.set(`audio-scenes/${USER}/assets/${ID}/source.mp3`, Buffer.alloc(10 * 1024 * 1024 + 1))
    await expect(resolveAndSnapshotAudioSceneInputs({ userId: USER, generationId: GENERATION, sourceMode: 'text', imageAssetId: null, references: [{ referenceKey: `upload:${ID}`, clipStartSeconds: 0, clipDurationSeconds: 1 }] })).rejects.toThrow()
  })
  it('snapshots an owned image using its detected format', async () => {
    const row = mocks.store.tables.audio_scene_assets[0]
    row.kind = 'image'; row.storage_path = `${USER}/assets/${ID}/source.png`
    mocks.store.objects.set(`audio-scenes/${row.storage_path}`, Buffer.from('89504e470d0a1a0a', 'hex'))
    const result = await resolveAndSnapshotAudioSceneInputs({ userId: USER, generationId: GENERATION, sourceMode: 'image', imageAssetId: ID, references: [] })
    expect(result.snapshotPaths).toEqual([`${USER}/generations/${GENERATION}/inputs/image.png`])
    expect(result.safeManifest).toEqual([{ kind: 'image', sourceId: ID, label: 'Upload', mimeType: 'image/png', extension: 'png' }])
  })
  it('rejects conflicting duplicate clips and ranges beyond decoded duration', async () => {
    const selection = { referenceKey: `upload:${ID}`, clipStartSeconds: 0, clipDurationSeconds: 10 }
    const base = { userId: USER, generationId: GENERATION, sourceMode: 'text' as const, imageAssetId: null }
    await expect(resolveAndSnapshotAudioSceneInputs({ ...base, references: [selection, { ...selection, clipStartSeconds: 2 }] })).rejects.toThrow()
    await expect(resolveAndSnapshotAudioSceneInputs({ ...base, references: [{ ...selection, clipStartSeconds: 35 }] })).rejects.toThrow()
    expect(mocks.store.state.uploaded).toBe(0)
  })
  it('never overwrites a prior snapshot when the same generation is retried', async () => {
    const path = `audio-scenes/${USER}/generations/${GENERATION}/inputs/0.mp3`
    mocks.store.objects.set(path, Buffer.from('immutable original'))
    await expect(resolveAndSnapshotAudioSceneInputs({ userId: USER, generationId: GENERATION, sourceMode: 'text', imageAssetId: null, references: [{ referenceKey: `upload:${ID}`, clipStartSeconds: 0, clipDurationSeconds: 1 }] })).rejects.toThrow()
    expect(mocks.store.objects.get(path)?.toString()).toBe('immutable original')
    expect(mocks.store.removed).toEqual([])
  })
  it('caps catalogue output and only accepts scoped input paths for rejection cleanup', async () => {
    mocks.store.tables.audio_scene_assets = Array.from({ length: 60 }, (_, index) => ({ ...mocks.store.tables.audio_scene_assets[0], id: `22222222-2222-4222-8222-${String(index).padStart(12, '0')}` }))
    expect(await listAudioSceneReferences(USER, '')).toHaveLength(50)
    await expect(cleanupAudioSceneInputSnapshots(USER, GENERATION, [`${USER}/assets/${ID}/source.mp3`])).rejects.toThrow()
    expect(mocks.store.removed).toEqual([])
  })
})
