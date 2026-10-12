import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { createClient } from '@/lib/supabase/server'
import { loadSavedRecreation } from '../saved-recreation-server'

const state = vi.hoisted(() => ({ rows: {} as Record<string, Array<Record<string, unknown>>>, reads: [] as Array<{ table: string; filters: Array<[string, unknown]>; columns: string }>, available: true }))
const USER = '11111111-1111-4111-8111-111111111111'
const ID = '22222222-2222-4222-8222-222222222222'
function from(table: string) {
  const read = { table, filters: [] as Array<[string, unknown]>, columns: '' }
  state.reads.push(read)
  const builder = {
    select(columns: string) { read.columns = columns; return builder },
    eq(key: string, value: unknown) { read.filters.push([key, value]); return builder },
    is(key: string, value: unknown) { read.filters.push([key, value]); return builder },
    async maybeSingle() { return { data: state.rows[table]?.find(row => read.filters.every(([key, value]) => (row[key] ?? null) === value)) ?? null, error: null } },
  }
  return builder
}
const service = { from, storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: 'https://signed.test/owned-image' } }) }) } }
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: async () => service }))
vi.mock('@/lib/storage/studio-signed-playback', () => ({ withStudioVideoPlayback: async (_s: unknown, _u: unknown, rows: unknown) => rows, studioObjectPathFromPublicUrl: (url: string) => url.split('/ai-generated-images/')[1], studioSignedResponseUrl: async () => 'https://signed.test/original-reference' }))
vi.mock('@/lib/ai/byteplus-library', () => ({ withPortraitReferencePreviews: async (_s: unknown, rows: unknown) => rows }))
vi.mock('@/lib/ai/audio-scene-references', () => ({ AUDIO_SCENE_BUCKET: 'audio-scenes', isOwnedAudioSceneAssetPath: () => true, availableAudioSceneReferenceKeys: async (_s: unknown, _u: unknown, keys: string[]) => state.available ? keys : [] }))
const client = { from } as unknown as Awaited<ReturnType<typeof createClient>>
beforeEach(() => { state.rows = {}; state.reads = []; state.available = true; vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co') })
afterEach(() => vi.unstubAllEnvs())

describe('saved creation settings reads', () => {
  it('loads an old image by identity with original references and batch count, without a history limit or generation request', async () => {
    state.rows.ai_image_generations = [{ id: ID, publisher_id: USER, prompt: 'Original', negative_prompt: 'No text', model: 'seedream-5-0-260128', size: '2K', quality: null, reference_image_url: `https://project.supabase.co/storage/v1/object/public/ai-generated-images/${USER}/original.png`, media_request_id: ID, deleted_at: null, image_url: 'https://finished.test/output.png' }]
    state.rows.media_generation_requests = [{ id: ID, publisher_id: USER, kind: 'image', settings: { imageCount: 3 } }]
    const result = await loadSavedRecreation(client, { id: USER }, 'image', ID)
    expect(result.recreation).toMatchObject({ kind: 'image', prompt: 'Original', negativePrompt: 'No text', model: 'seedream', size: '2K', count: 3, references: ['https://signed.test/original-reference'] })
    expect(JSON.stringify(result)).not.toContain('finished.test')
    expect(state.reads[0].filters).toContainEqual(['id', ID])
    expect(state.reads[0].filters).toContainEqual(['publisher_id', USER])
    expect(state.reads[0].filters).toContainEqual(['deleted_at', null])
  })
  it.each(['other owner', 'deleted'] as const)('rejects an image with %s without revealing its settings', async reason => {
    state.rows.ai_image_generations = [{ id: ID, publisher_id: reason === 'other owner' ? ID : USER, deleted_at: reason === 'deleted' ? '2026-01-01' : null, prompt: 'Private original' }]
    expect((await loadSavedRecreation(client, { id: USER }, 'image', ID)).recreation).toBeNull()
  })
  it('rejects malformed identifiers before querying', async () => {
    expect((await loadSavedRecreation(client, { id: USER }, 'voiceover', 'not-a-uuid')).error).toBeTruthy()
    expect(state.reads).toHaveLength(0)
  })
  it('restores sound-scene structured inputs and tuning without exposing private row fields', async () => {
    const referenceKey = `upload:${ID}`
    state.rows.audio_scene_generations = [{ id: ID, publisher_id: USER, prompt: 'Rain with audio', source_mode: 'text', requested_duration_sec: 45, prompt_parts: [{ type: 'reference', referenceKey }, { type: 'timing', startMilliseconds: 2000, endMilliseconds: 12000 }], reference_manifest: [{ referenceKey, label: 'Rain', clipStartSeconds: 1, clipDurationSeconds: 3, sourcePath: 'private-source' }], output_config: { speechRate: 10, loudness: -5, pitch: 2, format: 'mp3', sampleRate: 44100 }, provider_request_id: 'private-provider' }]
    const result = await loadSavedRecreation(client, { id: USER }, 'sound-scene', ID)
    expect(result.recreation).toMatchObject({ durationSeconds: 45, promptParts: [{ type: 'reference', referenceKey }, { type: 'timing', startMilliseconds: 2000, endMilliseconds: 12000 }], references: [{ referenceKey, clipStartSeconds: 1, clipDurationSeconds: 3 }], config: { speechRate: 10, loudness: -5, pitch: 2 } })
    expect(JSON.stringify(result)).not.toContain('private-')
    state.available = false
    expect((await loadSavedRecreation(client, { id: USER }, 'sound-scene', ID)).recreation).toBeNull()
  })
  it('restores image-mode audio from an owned undeleted asset', async () => {
    state.rows.audio_scene_generations = [{ id: ID, publisher_id: USER, prompt: 'Rain in this image', source_mode: 'image', requested_duration_sec: 31, prompt_parts: [{ type: 'text', text: 'Rain in this image' }], reference_manifest: [{ kind: 'image', sourceId: ID, label: 'Forest' }], output_config: { speechRate: 0, loudness: 0, pitch: 0, format: 'mp3', sampleRate: 44100 } }]
    state.rows.audio_scene_assets = [{ id: ID, publisher_id: USER, kind: 'image', deleted_at: null, storage_path: 'private-coordinate', display_name: 'Forest' }]
    const result = await loadSavedRecreation(client, { id: USER }, 'sound-scene', ID)
    expect(result.recreation).toMatchObject({ sourceMode: 'image', imageAsset: { id: ID, displayName: 'Forest', previewUrl: 'https://signed.test/owned-image' } })
    expect(JSON.stringify(result)).not.toContain('private-coordinate')
    state.rows.audio_scene_assets[0].deleted_at = '2026-01-01'
    expect((await loadSavedRecreation(client, { id: USER }, 'sound-scene', ID)).recreation).toBeNull()
  })
  it('restores supplied music lyrics and original voice identity', async () => {
    state.rows.music_generations = [{ id: ID, publisher_id: USER, brief: 'My song', track_type: 'song', length: 'full', lyric_mode: 'provided', provided_lyrics: 'My words' }]
    state.rows.ai_voice_generations = [{ id: ID, publisher_id: USER, input_text: 'Original script', model: 'ilmu-tts-v2', voice_id: 'voice_1' }]
    expect((await loadSavedRecreation(client, { id: USER }, 'music', ID)).recreation).toMatchObject({ brief: 'My song', length: 'full', providedLyrics: 'My words' })
    expect((await loadSavedRecreation(client, { id: USER }, 'voiceover', ID)).recreation).toMatchObject({ script: 'Original script', model: 'ilmu-tts-v2', voiceId: 'voice_1' })
  })
  it('restores a private asset portrait through its signed owned original upload', async () => {
    const signed = `https://project.supabase.co/storage/v1/object/sign/ai_videos/${USER}/uploads/portrait.png?token=fresh`
    state.rows.ai_video_generations = [{ id: ID, publisher_id: USER, prompt: 'Original portrait animation', negative_prompt: 'No logos', model: 'seedance-2-0', options: { ratio: '9:16', duration: 8, references: [{ type: 'image', role: 'reference_image', url: 'asset://private-portrait', previewPath: `${USER}/uploads/portrait.png`, previewUrl: signed, fileName: 'portrait.png' }] } }]
    const result = await loadSavedRecreation(client, { id: USER }, 'video', ID)
    expect(result.recreation).toMatchObject({ kind: 'video', draft: { model: 'seedance-2-0', negativePrompt: 'No logos', options: { references: [{ type: 'image', role: 'reference_image', url: signed, fileName: 'portrait.png' }] } } })
    expect(JSON.stringify(result)).not.toMatch(/asset:\/\/|previewPath/)
  })
})
