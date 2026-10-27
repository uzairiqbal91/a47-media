import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('social vendor switch', () => {
  it('keeps Post for Me when Postiz env is unset', async () => {
    vi.stubEnv('POSTIZ_BASE_URL', '')
    vi.stubEnv('POSTIZ_API_KEY', '')
    vi.stubEnv('POSTFORME_API_KEY', 'pfm-key')
    const { activeSocialVendor, isPostizConfigured } = await import('../social-vendor')
    expect(isPostizConfigured()).toBe(false)
    expect(activeSocialVendor()).toBe('postforme')
  })

  it('uses Postiz when both self-host env vars are set', async () => {
    vi.stubEnv('POSTIZ_BASE_URL', 'https://postiz.example.com/api/public/v1/')
    vi.stubEnv('POSTIZ_API_KEY', 'postiz-key')
    const { activeSocialVendor, isPostizConfigured, postizBaseUrl } = await import('../social-vendor')
    expect(isPostizConfigured()).toBe(true)
    expect(activeSocialVendor()).toBe('postiz')
    expect(postizBaseUrl()).toBe('https://postiz.example.com/api/public/v1')
  })

  it('refuses Postiz Cloud hostnames', async () => {
    const { assertPostizSelfHosted } = await import('../social-vendor')
    expect(() => assertPostizSelfHosted('https://api.postiz.com/public/v1')).toThrow(/self-hosted/)
    expect(() => assertPostizSelfHosted('https://app.postiz.com/api/public/v1')).toThrow(/self-hosted/)
  })
})
