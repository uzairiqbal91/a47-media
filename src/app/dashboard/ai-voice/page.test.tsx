import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const ownedPath = `${USER_ID}/clones/clone-1/original.wav`

let studioProps: Record<string, unknown> | null = null
let signedResult: { data: Array<{ path: string; signedUrl: string }> | null; error: unknown }
const cloneEq = vi.fn()
const createSignedUrls = vi.fn()
const createServiceClient = vi.fn()

function query(result: unknown) {
  const value = Promise.resolve(result)
  const builder: Record<string, unknown> = {
    select: vi.fn(() => builder),
    eq: vi.fn((...args: unknown[]) => {
      cloneEq(...args)
      return builder
    }),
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
    sample_duration_seconds: 24,
    credits_charged: 5,
    credits_refunded: false,
    error_code: null,
    error_message: 'provider raw detail',
    created_at: '2026-08-18T00:00:00.000Z',
    dashscope_voice_id: 'provider-secret',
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
    from: vi.fn(() => query({ data: [] })),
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
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))

import AiVoicePage from './page'

describe('AI Voice server page clone loading', () => {
  beforeEach(() => {
    studioProps = null
    cloneEq.mockClear()
    createSignedUrls.mockReset()
    createServiceClient.mockReset()
    signedResult = { data: [{ path: ownedPath, signedUrl: 'https://signed.example/maya' }], error: null }
    createSignedUrls.mockImplementation(async () => signedResult)
    createServiceClient.mockResolvedValue({
      from: vi.fn((table: string) => query({ data: table === 'cloned_voices' ? cloneRows : [] })),
      storage: { from: vi.fn(() => ({ createSignedUrls })) },
    })
  })

  it('maps owned lifecycle rows to safe browser clones and signs only owner-prefixed paths', async () => {
    render(await AiVoicePage())
    expect(screen.getByTestId('voice-studio')).toBeInTheDocument()

    expect(studioProps?.stockVoices).toEqual(expect.any(Array))
    expect(studioProps).not.toHaveProperty('voices')

    expect(cloneEq).toHaveBeenCalledWith('publisher_id', USER_ID)
    expect(createSignedUrls).toHaveBeenCalledWith([ownedPath], 3600)
    expect(studioProps?.initialClones).toEqual([
      {
        id: 'clone-1', name: 'Maya', status: 'ready', sampleDurationSeconds: 24,
        sampleUrl: 'https://signed.example/maya', creditsCharged: 5, creditsRefunded: false,
        errorCode: null, errorMessage: null, createdAt: '2026-08-18T00:00:00.000Z',
      },
      {
        id: 'clone-2', name: 'Creating', status: 'registering', sampleDurationSeconds: null,
        sampleUrl: null, creditsCharged: 0, creditsRefunded: false,
        errorCode: null, errorMessage: null, createdAt: '2026-08-18T00:01:00.000Z',
      },
      {
        id: 'clone-3', name: 'Failed', status: 'failed', sampleDurationSeconds: 12,
        sampleUrl: null, creditsCharged: 5, creditsRefunded: true,
        errorCode: 'provider', errorMessage: 'The voice provider could not create this clone.',
        createdAt: '2026-08-18T00:02:00.000Z',
      },
    ])
    expect(JSON.stringify(studioProps?.initialClones)).not.toMatch(
      /dashscope|preferred_name|ref_audio_path|ref_text|provider raw detail|someone-else/,
    )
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
