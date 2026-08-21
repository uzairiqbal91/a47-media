import { afterEach, describe, expect, it, vi } from 'vitest'

const { getBucket, createClient } = vi.hoisted(() => ({
  getBucket: vi.fn(() => new Promise(() => {})),
  createClient: vi.fn(() => ({ storage: { getBucket } })),
}))

vi.mock('dotenv', () => ({ config: vi.fn() }))
vi.mock('@supabase/supabase-js', () => ({ createClient }))
vi.mock('../../src/lib/ai/ilmu-tts', () => ({ ilmuSynthesize: vi.fn() }))

afterEach(() => vi.unstubAllEnvs())

describe('stock voice sample seeder preflight', () => {
  it('rejects every enabled provider without an approved sample adapter before storage access', async () => {
    vi.stubEnv('SUPABASE_STAGING_URL', 'https://staging.example')
    vi.stubEnv('SUPABASE_STAGING_SERVICE_ROLE_KEY', 'test-key')
    vi.stubEnv('ILMU_API_KEY', 'test-key')

    const module = await import('../seed-stock-voice-samples') as Record<string, unknown>
    expect(module.assertEnabledProvidersHaveSampleAdapters).toEqual(expect.any(Function))

    const assertAdapters = module.assertEnabledProvidersHaveSampleAdapters as (
      models: Array<{ id: string; provider: string; available: boolean }>,
    ) => void
    expect(() => assertAdapters([{ id: 'ilmu-tts-v2', provider: 'ilmu', available: true }])).not.toThrow()
    expect(() => assertAdapters([{ id: 'qwen3-tts-flash', provider: 'dashscope', available: true }])).not.toThrow()
    expect(() => assertAdapters([{ id: 'future-tts', provider: 'future', available: true }]))
      .toThrow('No approved sample synthesizer for enabled provider: future')
    expect(getBucket).not.toHaveBeenCalled()
  })
})
