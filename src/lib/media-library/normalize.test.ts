import { describe, expect, it } from 'vitest'
import { mergeMediaItems, normalizeImage, normalizeVideo, normalizeVoice, normalizeSoundScene, normalizeMusic } from './normalize'

describe('media-library normalization', () => {
  it('maps Music to Audio without exposing storage details or inventing lyrics', () => {
    const row = { id: 'music-1', brief: 'Gentle piano', track_type: 'background', length: 'clip', created_at: '2026-09-24T00:00:00Z', status: 'completed', output_path: 'private/path.mp3', output_duration_sec: 29, credits_charged: 1, generated_lyrics: null, provided_lyrics: null, model: 'lyria-3-clip-preview' }
    const item = normalizeMusic(row, null, 'https://signed.example/track')
    expect(item).toMatchObject({ key: 'voice:music:music-1', type: 'voice', audioSourceKind: 'music', provider: 'google', prompt: 'Gentle piano', mediaUrl: 'https://signed.example/track', musicLyrics: null })
    expect(JSON.stringify(item)).not.toContain('private/path.mp3')
  })
  it('keeps sound scenes distinct from voiceovers and exposes only signed output', () => {
    const row = { id: 'scene-1', prompt: 'Rain on a tin roof', created_at: '2026-09-15T00:00:00Z', status: 'completed', requested_duration_sec: 31, output_duration_sec: 32.5, credits_charged: 2, credits_refunded: false, model: 'seed-audio-1.0', output_storage_path: 'private/path.mp3' }
    expect(normalizeSoundScene(row, null, 'https://signed.example/scene')).toMatchObject({ key: 'voice:sound-scene:scene-1', type: 'voice', audioSourceKind: 'sound-scene', provider: 'byteplus', modelLabel: 'Seed Audio 1.0', prompt: 'Rain on a tin roof', requestedDurationSeconds: 31, durationSeconds: 32.5, creditsCharged: 2, refunded: false, mediaUrl: 'https://signed.example/scene' })
    expect(normalizeSoundScene(row, null, null).mediaUrl).toBeNull()
    expect(normalizeVoice(row, null, null).audioSourceKind).toBe('voiceover')
  })
  it('normalizes every generation type with deterministic keys and metadata', () => {
    expect(normalizeImage({ id: 'image-1', prompt: 'A bright city skyline at sunset', created_at: '2026-08-01T00:00:00Z', status: 'completed', image_url: 'image.png' }, { display_name: 'Cover', is_favorite: true })).toMatchObject({ key: 'image:image-1', title: 'Cover', isFavorite: true, mediaUrl: 'image.png' })
    expect(normalizeVideo({ id: 'video-1', publisher_id: 'publisher-1', prompt: 'A calm ocean', created_at: '2026-08-02T00:00:00Z', status: 'failed', video_url: null, duration_sec: 8, credits_refunded: true, provider: 'byteplus', queue_position: 2, error_message: 'Generation timed out' }, { display_name: 'Campaign cut', is_favorite: true })).toMatchObject({ key: 'video:video-1', title: 'Campaign cut', status: 'failed', refunded: true, durationSeconds: 8, provider: 'byteplus', queuePosition: 2, errorMessage: 'Generation timed out', ownerId: 'publisher-1' })
    expect(normalizeVideo({ id: 'video-2', prompt: 'No owner', created_at: '2026-08-02T00:00:00Z', status: 'completed', video_url: null, duration_sec: null, credits_refunded: false }, null).ownerId).toBeUndefined()
    expect(normalizeVideo({ id: 'video-3', prompt: 'Boat', created_at: '2026-08-02T00:00:00Z', status: 'completed', video_url: 'https://media.example/boat.mp4', options: { references: [{ type: 'video', url: 'https://media.example/clip.mp4' }] } }, null).posterUrl).toBeNull()
    expect(normalizeVideo({ id: 'video-4', prompt: 'Beach', created_at: '2026-08-02T00:00:00Z', status: 'completed', video_url: 'https://media.example/beach.mp4', options: { firstFrameUrl: 'https://media.example/beach.jpg' } }, null).posterUrl).toBe('https://media.example/beach.jpg')
    expect(normalizeVoice({ id: 'voice-1', input_text: 'A daily news briefing', created_at: '2026-08-03T00:00:00Z', status: 'failed', duration_sec: 12, credits_refunded: true, error_message: 'That script took too long to synthesise. Try splitting it into shorter pieces.' }, null, 'signed.mp3')).toMatchObject({ key: 'voice:voice-1', mediaUrl: 'signed.mp3', errorMessage: 'That script took too long to synthesise. Try splitting it into shorter pieces.' })
  })

  it('offers social posting only for completed personal creator generations', () => {
    const row = { id: 'v', publisher_id: 'owner', client_workspace_id: null, status: 'completed', created_at: '2026-10-09T00:00:00Z' }
    expect(normalizeVideo(row, null).socialEligible).toBe(true)
    for (const changed of [{ client_workspace_id: 'workspace' }, { status: 'processing' }, { seedance_draft_role: 'preview' }, { publisher_id: undefined }, { client_workspace_id: undefined }]) {
      expect(normalizeVideo({ ...row, ...changed }, null).socialEligible).toBe(false)
    }
    const item = normalizeVideo({ ...row, creator_video_social_drafts: { generation_id: 'v' }, creator_video_social_posts: [{ platform: 'instagram', status: 'completed', url: 'https://instagram.com/reel/test' }] }, null)
    expect(item.social).toEqual({ hasDraft: true, posts: [{ platform: 'instagram', status: 'completed', url: 'https://instagram.com/reel/test' }] })
  })

  it('uses a truncated source title and merges newest first', () => {
    const item = normalizeImage({ id: 'one', prompt: 'a'.repeat(130), created_at: '2026-08-01T00:00:00Z', status: 'completed', image_url: null }, null)
    expect(item.title).toBe(`${'a'.repeat(77)}…`)
    expect(mergeMediaItems([item, normalizeVideo({ id: 'two', prompt: 'later', created_at: '2026-08-02T00:00:00Z', status: 'completed', video_url: null, duration_sec: null, credits_refunded: false }, null)]).map(x => x.id)).toEqual(['two', 'one'])
  })

  it('stores PostgREST offset timestamps as UTC Z so mixed pages sort stably', () => {
    expect(normalizeImage({ id: 'image-1', prompt: 'Skyline', created_at: '2026-08-01T00:00:00.123456+00:00', status: 'completed', image_url: null }, null).createdAt).toBe('2026-08-01T00:00:00.123456Z')
  })

  it.each([
    ['stock', { model: 'ilmu-tts-v2', voice_id: 'voice_1', voice_label: 'Malaysian Female' }, { modelLabel: 'ILMU TTS v2', provider: 'ilmu', voiceLabel: 'Malaysian Female' }],
    ['clone', { model: 'qwen3-tts-vc-2026-01-22', voice_id: 'clone-id', voice_label: 'Maya' }, { modelLabel: 'Qwen Voice Clone', provider: 'qwen', voiceLabel: 'Maya' }],
    ['legacy', { model: 'unknown-provider-model', voice_id: 'private-provider-id', voice_label: null }, { modelLabel: 'Voice model', provider: null, voiceLabel: 'Legacy voice' }],
  ])('normalizes safe %s voice display metadata without exposing provider ids', (_kind, fields, expected) => {
    const item = normalizeVoice({ id: 'voice-1', input_text: 'Briefing', created_at: '2026-08-03T00:00:00Z', status: 'completed', ...fields }, null, 'signed.mp3')

    expect(item).toMatchObject(expected)
    expect(JSON.stringify({ modelLabel: item.modelLabel, voiceLabel: item.voiceLabel })).not.toContain('private-provider-id')
  })
})
