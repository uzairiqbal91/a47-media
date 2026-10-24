import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { recordVideoGenerationCost, videoCostInput } from '../video-cost'

/**
 * ENG-1141 — one cost row per finished video, keyed on the generation id, recorded in the
 * background so the completion that called it is never delayed or failed by it.
 */
const SUPABASE_URL = 'https://example.supabase.co'

function clientWith(row: Record<string, unknown> | null): SupabaseClient {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data: row, error: null }),
  }
  return { from: () => query } as unknown as SupabaseClient
}

const BASE = {
  id: 'gen-1',
  provider: 'fal',
  model: 'kling-3-0',
  duration_sec: 10,
  options: { resolution: '1080p', generateAudio: true },
  client_workspace_id: '11111111-1111-4111-8111-111111111111',
  publisher_id: '22222222-2222-4222-8222-222222222222',
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201 })
  vi.stubGlobal('fetch', fetchMock)
  process.env.AI_USAGE_METER = 'on'
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key'
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.AI_USAGE_METER
  delete process.env.NEXT_PUBLIC_SUPABASE_URL
  delete process.env.SUPABASE_SERVICE_ROLE_KEY
})

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

describe('videoCostInput', () => {
  it('reads resolution, sound and the reference clip’s seconds from the stored options', () => {
    expect(videoCostInput({
      ...BASE,
      provider: 'byteplus',
      model: 'seedance-2-5',
      options: { resolution: '720p', generate_audio: false, references: [{ role: 'reference_video', durationSec: 6 }, { role: 'image' }] },
      billing_input_tier: 'with-reference-video',
    }, { tokens: 5000 })).toEqual({
      provider: 'byteplus',
      model: 'seedance-2-5',
      resolution: '720p',
      outputSeconds: 10,
      inputSeconds: 6,
      sound: false,
      tokens: 5000,
      seedance25Tier: 'with-reference-video',
    })
  })

  it('prefers the seconds the vendor reports', () => {
    expect(videoCostInput(BASE, { outputSeconds: 7 }).outputSeconds).toBe(7)
  })
})

describe('recordVideoGenerationCost', () => {
  it('writes one ledger row keyed on the generation, charged to its workspace and user', async () => {
    recordVideoGenerationCost(clientWith(BASE), 'gen-1')
    await settle()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const row = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string)
    expect(row).toMatchObject({
      provider: 'fal',
      operation: 'video_generation',
      external_id: 'gen-1',
      client_workspace_id: '11111111-1111-4111-8111-111111111111',
      actor_user_id: '22222222-2222-4222-8222-222222222222',
      basis: 'rate_table',
    })
    expect(row.cost_usd).toBeCloseTo(1.81, 6)
  })

  it('leaves a BytePlus video to its token reconcile when told to', async () => {
    recordVideoGenerationCost(clientWith({ ...BASE, provider: 'byteplus', model: 'seedance-2-0' }), 'gen-1', {}, { skipProvider: 'byteplus' })
    await settle()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('never throws when the row cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const broken = { from: () => { throw new Error('db down') } } as unknown as SupabaseClient
    expect(() => recordVideoGenerationCost(broken, 'gen-1')).not.toThrow()
    await settle()
    expect(fetchMock).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})
