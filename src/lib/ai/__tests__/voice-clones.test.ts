import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  deriveCloneProviderName,
  deriveQwenAudioClonePrefix,
  isQwenAudioCloneCreationEnabled,
  mapStudioClonedVoice,
  VOICE_CLONE_COST,
} from '../voice-clones'

describe('voice clone contract', () => {
  // The price is NOT asserted as a literal here any more. It used to read `toBe(2)` while
  // `reserve_voice_clone_credits` refused below 5 and deducted 5 — the test pinned the lie, so the
  // quoted price and the charged price could drift with the suite green. The single authority is
  // `voice-clone-cost-matches-the-charge.test.ts`, which reads the migration.

  it('derives a legal stable provider name from at least 60 bits of clone identity', () => {
    const name = deriveCloneProviderName('123e4567-e89b-12d3-a456-426614174000')

    expect(name).toBe('a47_baLOwTUr4thA')
    expect(name).toMatch(/^[a-zA-Z0-9_]{16}$/)
    expect(deriveCloneProviderName('123e4567-e89b-12d3-a456-426614174001')).not.toBe(name)
  })

  it('rejects non-UUID identifiers instead of embedding arbitrary user text', () => {
    expect(() => deriveCloneProviderName('Maya voice ../../')).toThrow('valid UUID')
  })

  it('derives the compact Qwen-Audio prefix from a clone UUID', () => {
    const prefix = deriveQwenAudioClonePrefix('29e8c28f-00f2-4f1d-9f87-1e3466065d6d')

    expect(prefix).toMatch(/^a47[A-Za-z0-9]{7}$/)
    expect(prefix).toHaveLength(10)
  })

  it('enables Qwen-Audio clone creation only for an explicit true flag', () => {
    expect(isQwenAudioCloneCreationEnabled({
      QWEN_AUDIO_VOICE_CLONING_ENABLED: 'true',
    })).toBe(true)
    expect(isQwenAudioCloneCreationEnabled({
      QWEN_AUDIO_VOICE_CLONING_ENABLED: 'false',
    })).toBe(false)
  })

  it('keeps Qwen-Audio deployment status at the charge and recovery boundaries', () => {
    const migration = readFileSync(resolve(
      process.cwd(),
      'supabase/migrations/20260821001000_qwen_audio_voice_clone_adapter.sql',
    ), 'utf8')

    expect(migration).toMatch(/^BEGIN;/)
    expect(migration).toMatch(/COMMIT;\s*$/)
    expect(migration).toMatch(
      /CREATE OR REPLACE FUNCTION public\.commit_voice_clone_charge[\s\S]*?v_clone\.provider_adapter = 'qwen_audio'[\s\S]*?v_clone\.provider_status IS DISTINCT FROM 'ok'/,
    )
    expect(migration).toMatch(
      /CREATE OR REPLACE FUNCTION public\.complete_voice_clone_recovery[\s\S]*?v_clone\.provider_adapter = 'qwen_audio'[\s\S]*?v_clone\.provider_status IS DISTINCT FROM 'ok'/,
    )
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
      requiresStatusRefresh: false,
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
    expect(mapped.errorMessage).toBe(`You need ${VOICE_CLONE_COST} credits to create a voice.`)
  })
})
