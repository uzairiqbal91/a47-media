import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AI_VOICE_MODELS, DASHSCOPE_FLASH_TTS_MODEL, ILMU_TTS_MODEL } from '@/lib/ai/ai-voice-models'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const ownedPath = `${USER_ID}/clones/clone-1/original.wav`

let studioProps: Record<string, unknown> | null = null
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
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: USER_ID } } })) },
    from: vi.fn((table: string) => query({ data: table === 'ai_voice_generations' ? generationRows : [] })),
  })),
  createServiceClient: (...args: unknown[]) => createServiceClient(...args),
}))

vi.mock('@/components/ai-voice/VoiceStudio', () => ({
  VoiceStudio: (props: Record<string, unknown>) => {
    studioProps = props
    return <div data-testid="voice-studio" />
  },
}))

vi.mock('@/components/shared/LowCreditBanner', () => ({ LowCreditBanner: () => null }))
vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
  usePathname: vi.fn(() => '/dashboard/ai-voice'),
}))

import AiVoicePage from './page'

describe('AI Voice server page clone loading', () => {
  beforeEach(() => {
    studioProps = null
    generationRows = []
    sampleRows = [
      {
        provider: 'ilmu', model: ILMU_TTS_MODEL, voice_id: 'voice_1',
        public_url: 'https://example/ilmu.mp3',
      },
      {
        provider: 'dashscope', model: DASHSCOPE_FLASH_TTS_MODEL, voice_id: 'Neil',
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
      from: vi.fn((table: string) => query({
        data: table === 'cloned_voices' ? cloneRows : table === 'voice_samples' ? sampleRows : [],
      })),
      storage: { from: storageFrom.mockImplementation(() => ({ createSignedUrls })) },
    })
  })

  it('passes provider-neutral metadata and previews when both provider fixtures are enabled', async () => {
    const dashscope = AI_VOICE_MODELS[DASHSCOPE_FLASH_TTS_MODEL]
    dashscope.available = true
    try {
      render(await AiVoicePage())

      expect(studioProps?.stockVoices).toEqual(expect.arrayContaining([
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
    expect(studioProps?.initialClones).toEqual([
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
    expect(JSON.stringify(studioProps?.initialClones)).not.toMatch(
      /dashscope|provider_adapter|qwen_audio|preferred_name|ref_audio_path|ref_text|provider raw detail|someone-else/,
    )
  })

  it('signs a provable legacy sample from its recorded legacy bucket during the compatible rollout', async () => {
    const first = cloneRows[0]
    const originalBucket = first.ref_audio_bucket
    first.ref_audio_bucket = 'voice-samples'
    try {
      render(await AiVoicePage())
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

    const generation = (studioProps?.initialGenerations as Array<Record<string, unknown>>)[0]
    expect(generation.audio_format).toBe('wav')
    expect(generation).not.toHaveProperty('storage_path')
    expect(JSON.stringify(studioProps?.initialGenerations)).not.toContain(`${USER_ID}/generation-1.wav`)
  })

  it('uses a null preview when private sample signing fails', async () => {
    signedResult = { data: null, error: new Error('signing unavailable') }

    render(await AiVoicePage())

    expect((studioProps?.initialClones as Array<{ sampleUrl: string | null }>)[0].sampleUrl).toBeNull()
    expect(JSON.stringify(studioProps?.initialClones)).not.toContain(ownedPath)
  })

  it('keeps the page safe when private sample signing throws', async () => {
    createSignedUrls.mockRejectedValueOnce(new Error(`failed for ${ownedPath}`))

    render(await AiVoicePage())

    expect((studioProps?.initialClones as Array<{ sampleUrl: string | null }>)[0].sampleUrl).toBeNull()
    expect(JSON.stringify(studioProps?.initialClones)).not.toContain(ownedPath)
  })
})
