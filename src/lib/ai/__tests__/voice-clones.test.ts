import { describe, expect, it } from 'vitest'
import {
  deriveCloneProviderName,
  mapStudioClonedVoice,
  VOICE_CLONE_COST,
} from '../voice-clones'

describe('voice clone contract', () => {
  it('charges five credits', () => expect(VOICE_CLONE_COST).toBe(5))

  it('derives a legal stable provider name from at least 60 bits of clone identity', () => {
    const name = deriveCloneProviderName('123e4567-e89b-12d3-a456-426614174000')

    expect(name).toBe('a47_baLOwTUr4thA')
    expect(name).toMatch(/^[a-zA-Z0-9_]{16}$/)
    expect(deriveCloneProviderName('123e4567-e89b-12d3-a456-426614174001')).not.toBe(name)
  })

  it('rejects non-UUID identifiers instead of embedding arbitrary user text', () => {
    expect(() => deriveCloneProviderName('Maya voice ../../')).toThrow('valid UUID')
  })

  it('maps a server row without exposing provider identifiers, paths, or raw errors', () => {
    const rawRow = {
      id: 'clone-1',
      name: 'Maya',
      status: 'failed',
      sample_duration_seconds: 24.5,
      credits_charged: 5,
      credits_refunded: true,
      error_code: 'provider',
      created_at: '2026-08-18T00:00:00.000Z',
      dashscope_voice_id: 'provider-secret-id',
      preferred_name: 'provider_internal_name',
      ref_audio_path: 'publisher/private-sample.wav',
      ref_text: 'non-null transcript that must remain server-local',
      error_message: 'provider-secret-id failed at publisher/private-sample.wav',
    } as const

    const mapped = mapStudioClonedVoice(rawRow, 'https://signed.example/sample')

    expect(mapped).toEqual({
      id: 'clone-1',
      name: 'Maya',
      status: 'failed',
      sampleDurationSeconds: 24.5,
      sampleUrl: 'https://signed.example/sample',
      creditsCharged: 5,
      creditsRefunded: true,
      errorCode: 'provider',
      errorMessage: 'The voice provider could not create this clone.',
      createdAt: '2026-08-18T00:00:00.000Z',
    })
    expect(JSON.stringify(mapped)).not.toContain('provider-secret-id')
    expect(JSON.stringify(mapped)).not.toContain('private-sample.wav')
    expect(JSON.stringify(mapped)).not.toContain('non-null transcript')
  })

  it('keeps the deletion claim state non-ready and safe for clients', () => {
    const mapped = mapStudioClonedVoice({
      id: 'clone-2',
      name: 'Old voice',
      status: 'deleting',
      sample_duration_seconds: null,
      credits_charged: 5,
      credits_refunded: false,
      error_code: null,
      created_at: '2026-08-18T00:00:00.000Z',
    }, null)

    expect(mapped.status).toBe('deleting')
    expect(mapped.errorMessage).toBeNull()
  })

  it('maps insufficient credit to controlled consumer copy', () => {
    const mapped = mapStudioClonedVoice({
      id: 'clone-3',
      name: 'Maya',
      status: 'failed',
      sample_duration_seconds: 24,
      credits_charged: 0,
      credits_refunded: false,
      error_code: 'insufficient_credits',
      created_at: '2026-08-18T00:00:00.000Z',
    }, null)

    expect(mapped.errorCode).toBe('insufficient_credits')
    expect(mapped.errorMessage).toBe('You need 5 credits to create a voice.')
  })
})
