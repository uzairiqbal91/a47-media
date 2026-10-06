import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AI_VOICE_MODELS, DASHSCOPE_FLASH_TTS_MODEL, ILMU_TTS_MODEL } from '@/lib/ai/ai-voice-models'
import { redirect } from 'next/navigation'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const ownedPath = `${USER_ID}/clones/clone-1/original.wav`

type AudioGallery = {
  voiceover: {
    stockVoices: Array<Record<string, unknown>>
    initialClones: Array<Record<string, unknown>>
    initialGenerations: Array<Record<string, unknown>>
  }
  soundScene: { initialGenerations: Array<Record<string, unknown>> }
  music: { initialGenerations: Array<Record<string, unknown>> }
}

let studioProps: Record<string, unknown> | null = null
let audioProps: Record<string, unknown> | null = null
let galleryPromise: Promise<AudioGallery> | null = null
let sceneRows: Record<string, unknown>[] = []
let musicRows: Record<string, unknown>[] = []
let authenticated = true
const sceneQuery = { select: vi.fn(), eq: vi.fn(), neq: vi.fn(), order: vi.fn(), limit: vi.fn() }
const musicQuery = { select: vi.fn(), eq: vi.fn(), neq: vi.fn(), order: vi.fn(), limit: vi.fn() }
const createSignedUrl = vi.fn()
let generationRows: Record<string, unknown>[] = []
let sampleRows: Record<string, unknown>[] = []
let signedResult: { data: Array<{ path: string; signedUrl: string }> | null; error: unknown }
const cloneEq = vi.fn()
const createSignedUrls = vi.fn()
const storageFrom = vi.fn()
const createServiceClient = vi.fn()

function query(result: unknown) {
  const value = Promise.resolve(result)
  const builder: Record<string, unknown> = {
    select: vi.fn(() => builder),
    eq: vi.fn((...args: unknown[]) => {
      cloneEq(...args)
      return builder
    }),
    neq: vi.fn(() => builder),
    in: vi.fn(() => builder),
    order: vi.fn(() => builder),
    limit: vi.fn(() => builder),
    then: value.then.bind(value),
  }
  return builder
}

const cloneRows = [
  {
    id: 'clone-1',
    publisher_id: USER_ID,
    name: 'Maya',
    status: 'ready',
    ref_audio_path: ownedPath,
    ref_audio_bucket: 'voice-clone-samples',
    sample_duration_seconds: 24,
    credits_charged: 5,
    credits_refunded: false,
    error_code: null,
    error_message: 'provider raw detail',
    created_at: '2026-08-18T00:00:00.000Z',
    dashscope_voice_id: 'provider-secret',
    provider_adapter: 'qwen_audio',
    preferred_name: 'internal-name',
    ref_text: 'private transcript',
  },
  {
    id: 'clone-2',
    publisher_id: USER_ID,
    name: 'Creating',
    status: 'registering',
    ref_audio_path: 'someone-else/clones/clone-2/original.wav',
    sample_duration_seconds: null,
    credits_charged: 0,
    credits_refunded: false,
    error_code: null,
    created_at: '2026-08-18T00:01:00.000Z',
    provider_adapter: 'qwen_audio',
  },
  {
    id: 'clone-3',
    publisher_id: USER_ID,
    name: 'Failed',
    status: 'failed',
    ref_audio_path: null,
    sample_duration_seconds: 12,
    credits_charged: 5,
    credits_refunded: true,
    error_code: 'provider',
    created_at: '2026-08-18T00:02:00.000Z',
  },
]

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: authenticated ? { id: USER_ID } : null } })) },
    from: vi.fn((table: string) => {
      if (table === 'audio_scene_generations') {
        return query({ data: null, error: { code: '42501', message: 'permission denied for private scene columns' } })
      }
      return query({ data: table === 'ai_voice_generations' ? generationRows : [] })
    }),
  })),
  createServiceClient: (...args: unknown[]) => createServiceClient(...args),
}))

vi.mock('@/components/audio-studio/AudioStudio', () => ({
  AudioStudio: (props: { voiceover: Record<string, unknown>; galleryPromise?: Promise<AudioGallery> }) => {
    audioProps = props
    studioProps = props.voiceover
    galleryPromise = props.galleryPromise ?? null
    return <div data-testid="voice-studio" />
  },
}))

vi.mock('@/components/shared/LowCreditBanner', () => ({ LowCreditBanner: () => <aside>Low credit banner</aside> }))
vi.mock('next/navigation', () => ({
  redirect: vi.fn(() => { throw new Error('redirect') }),
  usePathname: vi.fn(() => '/dashboard/ai-voice'),
}))

import AiVoicePage from './page'

async function loadedGallery(): Promise<AudioGallery> {
  if (!galleryPromise) throw new Error('AudioStudio did not receive galleryPromise')
  return galleryPromise
}

describe('AI Voice server page clone loading', () => {
  beforeEach(() => {
    authenticated = true
    audioProps = null
    galleryPromise = null
    sceneRows = []
    musicRows = []
    vi.stubEnv('AUDIO_STUDIO_SOUND_SCENE_ENABLED', 'false')
    vi.stubEnv('AUDIO_STUDIO_MUSIC_ENABLED', 'false')
    vi.stubEnv('AUDIO_STUDIO_MUSIC_ALLOWLIST', '')
    Object.values(sceneQuery).forEach(mock => mock.mockClear())
    Object.values(musicQuery).forEach(mock => mock.mockClear())
    createSignedUrl.mockReset().mockResolvedValue({ data: { signedUrl: 'https://signed.example/scene' }, error: null })
    studioProps = null
    generationRows = []
    sampleRows = [
      {
        provider: 'ilmu', model: ILMU_TTS_MODEL, voice_id: 'voice_1',
        public_url: 'https://example/ilmu.mp3',
      },
      {
        provider: 'dashscope', model: 'qwen3-tts-instruct-flash', voice_id: 'Neil',
        public_url: 'https://example/neil.wav',
      },
      // A bare voice-id join would overwrite the approved ILMU preview with this
      // row from another provider/model. The page must join on all three fields.
      {
        provider: 'dashscope', model: ILMU_TTS_MODEL, voice_id: 'voice_1',
        public_url: 'https://example/collision.wav',
      },
    ]
    cloneEq.mockClear()
    createSignedUrls.mockReset()
    storageFrom.mockReset()
    createServiceClient.mockReset()
    signedResult = { data: [{ path: ownedPath, signedUrl: 'https://signed.example/maya' }], error: null }
    createSignedUrls.mockImplementation(async () => signedResult)
    createServiceClient.mockResolvedValue({
      from: vi.fn((table: string) => {
        if (table === 'audio_scene_generations') {
          const builder = query({ data: sceneRows, error: null })
          for (const key of ['select', 'eq', 'neq', 'order', 'limit'] as const) {
            builder[key] = (...args: unknown[]) => { sceneQuery[key](...args); return builder }
          }
          return builder
        }
        if (table === 'music_generations') {
          const builder = query({ data: musicRows, error: null })
          for (const key of ['select', 'eq', 'neq', 'order', 'limit'] as const) {
            builder[key] = (...args: unknown[]) => { musicQuery[key](...args); return builder }
          }
          return builder
        }
        return query({ data: table === 'cloned_voices' ? cloneRows : table === 'voice_samples' ? sampleRows : [] })
      }),
      storage: { from: storageFrom.mockImplementation(() => ({ createSignedUrls, createSignedUrl })) },
    })
  })

  it('redirects unauthenticated users before loading private data', async () => {
    authenticated = false
    await expect(AiVoicePage()).rejects.toThrow('redirect')
    expect(redirect).toHaveBeenCalledWith('/auth')
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('loads the newest 50 owned scenes despite authenticated column grants and safely signs only completed output', async () => {
    vi.stubEnv('AUDIO_STUDIO_SOUND_SCENE_ENABLED', 'true')
    const base = {
      publisher_id: USER_ID, prompt: 'Rain', requested_duration_sec: 30, output_duration_sec: 29,
      credits_charged: 1, credits_refunded: false, source_mode: 'text', model: 'seed-audio-1.0',
      created_at: '2026-09-15T00:00:00Z', completed_at: null, error_code: null,
      error_message: 'private provider message', provider_request_id: 'private-id',
    }
    sceneRows = [
      { ...base, id: 'scene-1', status: 'completed', output_path: `${USER_ID}/generations/scene-1/output.mp3` },
      { ...base, id: 'scene-2', status: 'generating', output_path: `${USER_ID}/generations/scene-2/output.mp3` },
    ]
    render(await AiVoicePage())
    const gallery = await loadedGallery()
    expect(sceneQuery.eq).toHaveBeenCalledWith('publisher_id', USER_ID)
    expect(sceneQuery.neq).not.toHaveBeenCalled()
    expect(sceneQuery.order).toHaveBeenCalledWith('created_at', { ascending: false })
    expect(sceneQuery.limit).toHaveBeenCalledWith(50)
    expect(createSignedUrl).toHaveBeenCalledExactlyOnceWith(`${USER_ID}/generations/scene-1/output.mp3`, 900)
    expect(audioProps?.feature).toEqual({ soundScene: true, imageMode: false, timing: false })
    expect(gallery.soundScene).toEqual({ initialGenerations: [
      expect.objectContaining({ id: 'scene-1', outputUrl: 'https://signed.example/scene' }),
      expect.objectContaining({ id: 'scene-2', outputUrl: null }),
    ] })
    expect(JSON.stringify(gallery.soundScene)).not.toMatch(/output_path|provider_request_id|private provider message/)
    expect(screen.getByText('Low credit banner')).toBeVisible()
  })

  it('does not load Sound Scenes for users outside the cohort', async () => {
    render(await AiVoicePage())
    expect(sceneQuery.select).not.toHaveBeenCalled()
    expect(audioProps?.feature).toEqual({ soundScene: false, imageMode: false, timing: false })
    expect(audioProps?.soundScene).toEqual({ initialGenerations: [] })
  })

  it('loads only owned Music rows for the allowlist and passes a safe signed result', async () => {
    vi.stubEnv('AUDIO_STUDIO_MUSIC_ENABLED', 'true')
    vi.stubEnv('AUDIO_STUDIO_MUSIC_ALLOWLIST', USER_ID)
    musicRows = [{
      id: 'music-1', publisher_id: USER_ID, track_type: 'background', length: 'clip',
      brief: 'Gentle piano', lyric_mode: null, provided_lyrics: null, generated_lyrics: null,
      model: 'lyria-3-clip-preview', status: 'completed', credits_charged: 1,
      credits_refunded: false, output_duration_seconds: 30,
      output_path: `${USER_ID}/music/music-1/output.mp3`,
      created_at: '2026-09-24T00:00:00Z', completed_at: '2026-09-24T00:01:00Z',
      provider_interaction_id: 'secret-interaction', error_code: null, error_message: null,
    }]
    render(await AiVoicePage())
    const gallery = await loadedGallery()
    expect(musicQuery.eq).toHaveBeenCalledWith('publisher_id', USER_ID)
    expect(musicQuery.neq).not.toHaveBeenCalled()
    expect(musicQuery.limit).toHaveBeenCalledWith(50)
    expect(audioProps?.music).toMatchObject({ enabled: true })
    expect(gallery.music.initialGenerations).toEqual([
      expect.objectContaining({ id: 'music-1', outputUrl: expect.any(String) }),
    ])
    expect(JSON.stringify(gallery.music)).not.toMatch(/output_path|provider_interaction_id|secret-interaction/)
  })

  it('does not query Music when the rollout is disabled', async () => {
    render(await AiVoicePage())
    expect(musicQuery.select).not.toHaveBeenCalled()
    expect(audioProps?.music).toEqual({ enabled: false, initialGenerations: [] })
  })

  it('passes legacy DashScope previews to the current matching stock voice', async () => {
    const dashscope = AI_VOICE_MODELS[DASHSCOPE_FLASH_TTS_MODEL]
    dashscope.available = true
    try {
      render(await AiVoicePage())
      const gallery = await loadedGallery()

      expect(gallery.voiceover.stockVoices).toEqual(expect.arrayContaining([
        expect.objectContaining({
          id: 'voice_1', provider: 'ilmu', providerLabel: 'ILMU',
          languageOrCharacter: 'Bahasa Melayu, English, and code-switched Manglish',
          sampleUrl: 'https://example/ilmu.mp3',
        }),
        expect.objectContaining({
          id: 'Neil', provider: 'dashscope', providerLabel: 'DashScope Qwen',
          languageOrCharacter: 'English', sampleUrl: 'https://example/neil.wav',
        }),
      ]))
    } finally {
      dashscope.available = false
    }
  })

  it('omits DashScope voices and previews while the provider is unavailable', async () => {
    render(await AiVoicePage())

    expect(studioProps?.stockVoices).toEqual(expect.not.arrayContaining([
      expect.objectContaining({ provider: 'dashscope' }),
    ]))
  })

  it('maps owned lifecycle rows to safe browser clones and signs only owner-prefixed paths', async () => {
    render(await AiVoicePage())
    const gallery = await loadedGallery()
    expect(screen.getByTestId('voice-studio')).toBeInTheDocument()
    expect(screen.getByTestId('voice-studio').parentElement).toHaveClass(
      'lg:flex',
      'lg:h-full',
      'lg:min-h-0',
      'lg:flex-col',
    )

    expect(studioProps?.stockVoices).toEqual(expect.any(Array))
    expect(studioProps).not.toHaveProperty('voices')

    expect(cloneEq).toHaveBeenCalledWith('publisher_id', USER_ID)
    expect(createSignedUrls).toHaveBeenCalledWith([ownedPath], 3600)
    expect(storageFrom).toHaveBeenCalledWith('voice-clone-samples')
    expect(gallery.voiceover.initialClones).toEqual([
      {
        id: 'clone-1', name: 'Maya', status: 'ready', sampleDurationSeconds: 24,
        sampleUrl: 'https://signed.example/maya', creditsCharged: 5, creditsRefunded: false,
        errorCode: null, errorMessage: null, createdAt: '2026-08-18T00:00:00.000Z', requiresStatusRefresh: false,
      },
      {
        id: 'clone-2', name: 'Creating', status: 'registering', sampleDurationSeconds: null,
        sampleUrl: null, creditsCharged: 0, creditsRefunded: false,
        errorCode: null, errorMessage: null, createdAt: '2026-08-18T00:01:00.000Z', requiresStatusRefresh: true,
      },
      {
        id: 'clone-3', name: 'Failed', status: 'failed', sampleDurationSeconds: 12,
        sampleUrl: null, creditsCharged: 5, creditsRefunded: true,
        errorCode: 'provider', errorMessage: 'The voice provider could not create this clone.',
        createdAt: '2026-08-18T00:02:00.000Z', requiresStatusRefresh: false,
      },
    ])
    expect(JSON.stringify(gallery.voiceover.initialClones)).not.toMatch(
      /dashscope|provider_adapter|qwen_audio|preferred_name|ref_audio_path|ref_text|provider raw detail|someone-else/,
    )
  })

  it('signs a provable legacy sample from its recorded legacy bucket during the compatible rollout', async () => {
    const first = cloneRows[0]
    const originalBucket = first.ref_audio_bucket
    first.ref_audio_bucket = 'voice-samples'
    try {
      render(await AiVoicePage())
      await loadedGallery()
      expect(storageFrom).toHaveBeenCalledWith('voice-samples')
      expect(createSignedUrls).toHaveBeenCalledWith([ownedPath], 3600)
    } finally {
      first.ref_audio_bucket = originalBucket
    }
  })

  it('maps generated audio to a safe format hint without passing its private storage path to the browser', async () => {
    generationRows = [{
      id: 'generation-1',
      model: 'ilmu-tts-v2',
      voice_id: 'voice_1',
      voice_label: 'Female 1',
      input_text: 'Hello',
      word_count: 1,
      credits_charged: 1,
      credits_refunded: false,
      status: 'completed',
      storage_path: `${USER_ID}/generation-1.wav`,
      duration_sec: 1,
      error_code: null,
      error_message: null,
      created_at: '2026-08-18T00:00:00.000Z',
      completed_at: '2026-08-18T00:00:01.000Z',
    }]

    render(await AiVoicePage())
    const gallery = await loadedGallery()

    const generation = gallery.voiceover.initialGenerations[0]
    expect(generation.audio_format).toBe('wav')
    expect(generation).not.toHaveProperty('storage_path')
    expect(JSON.stringify(gallery.voiceover.initialGenerations)).not.toContain(`${USER_ID}/generation-1.wav`)
  })

  it('uses a null preview when private sample signing fails', async () => {
    signedResult = { data: null, error: new Error('signing unavailable') }

    render(await AiVoicePage())
    const gallery = await loadedGallery()

    expect(gallery.voiceover.initialClones[0].sampleUrl).toBeNull()
    expect(JSON.stringify(gallery.voiceover.initialClones)).not.toContain(ownedPath)
  })

  it('keeps the page safe when private sample signing throws', async () => {
    createSignedUrls.mockRejectedValueOnce(new Error(`failed for ${ownedPath}`))

    render(await AiVoicePage())
    const gallery = await loadedGallery()

    expect(gallery.voiceover.initialClones[0].sampleUrl).toBeNull()
    expect(JSON.stringify(gallery.voiceover.initialClones)).not.toContain(ownedPath)
  })
})
