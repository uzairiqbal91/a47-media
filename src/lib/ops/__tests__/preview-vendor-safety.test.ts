import { describe, expect, it } from 'vitest'
import {
  assertLiveVendorCallsAllowed,
  isVendorSandbox,
  presentLiveVendorKeys,
  previewCheckoutAllowed,
  previewVendorsMustMock,
  previewWalletSafe,
  PreviewVendorBlockedError,
  resolvePreviewVendorMode,
  stripeSecretMode,
} from '../preview-vendor-safety'

const BRANCH_PREVIEW = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'cursor/eng-725-x' }
const STAGING_DEMO = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging' }

describe('resolvePreviewVendorMode', () => {
  it('never mocks production, even when preview flags are set', () => {
    const env = {
      VERCEL_ENV: 'production',
      VERCEL_GIT_COMMIT_REF: 'main',
      PREVIEW_ALLOW_LIVE_VENDORS: 'true',
      PREVIEW_FORCE_VENDOR_MOCK: 'true',
    }
    expect(resolvePreviewVendorMode(env)).toBe('live')
    expect(previewVendorsMustMock(env)).toBe(false)
  })

  it('keeps the staging branch domain (stg.a47media.com) on live vendors', () => {
    expect(resolvePreviewVendorMode(STAGING_DEMO)).toBe('live')
    expect(resolvePreviewVendorMode({ ...STAGING_DEMO, PREVIEW_FORCE_VENDOR_MOCK: 'true' })).toBe('live')
    expect(resolvePreviewVendorMode({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main' })).toBe('live')
    expect(isVendorSandbox(STAGING_DEMO)).toBe(false)
  })

  it('mocks feature-branch previews by default', () => {
    expect(resolvePreviewVendorMode(BRANCH_PREVIEW)).toBe('mock')
    expect(previewVendorsMustMock(BRANCH_PREVIEW)).toBe(true)
  })

  it('allows an explicit live override on a branch preview', () => {
    const env = { ...BRANCH_PREVIEW, PREVIEW_ALLOW_LIVE_VENDORS: 'true' }
    expect(resolvePreviewVendorMode(env)).toBe('live-override')
    expect(previewVendorsMustMock(env)).toBe(false)
  })

  it('leaves local and development on the live path unless forced', () => {
    expect(resolvePreviewVendorMode({})).toBe('live')
    expect(resolvePreviewVendorMode({ VERCEL_ENV: 'development' })).toBe('live')
  })

  it('lets localhost proof force mock, and the live override cannot undo it', () => {
    expect(resolvePreviewVendorMode({ PREVIEW_FORCE_VENDOR_MOCK: 'true' })).toBe('mock')
    expect(resolvePreviewVendorMode({
      VERCEL_ENV: 'development',
      PREVIEW_FORCE_VENDOR_MOCK: 'true',
      PREVIEW_ALLOW_LIVE_VENDORS: 'true',
    })).toBe('mock')
  })

  it('does not treat the Vitest process as a preview deployment', () => {
    expect(resolvePreviewVendorMode({ ...BRANCH_PREVIEW, VITEST: 'true' })).toBe('live')
    expect(resolvePreviewVendorMode({
      ...BRANCH_PREVIEW,
      VITEST: 'true',
      PREVIEW_FORCE_VENDOR_MOCK: 'true',
    })).toBe('mock')
  })
})

describe('assertLiveVendorCallsAllowed', () => {
  it('throws on a mocked branch preview so a missed route cannot spend a wallet', () => {
    expect(() => assertLiveVendorCallsAllowed('byteplus', BRANCH_PREVIEW))
      .toThrow(PreviewVendorBlockedError)
    expect(() => assertLiveVendorCallsAllowed('byteplus', { PREVIEW_FORCE_VENDOR_MOCK: 'true' }))
      .toThrow(PreviewVendorBlockedError)
  })

  it('does not throw in production or on the staging demo', () => {
    expect(() => assertLiveVendorCallsAllowed('byteplus', { VERCEL_ENV: 'production' }))
      .not.toThrow()
    expect(() => assertLiveVendorCallsAllowed('byteplus', STAGING_DEMO)).not.toThrow()
  })
})

describe('stripeSecretMode / previewCheckoutAllowed', () => {
  it('classifies Stripe secret prefixes without leaking the key', () => {
    expect(stripeSecretMode(undefined)).toBe('unset')
    expect(stripeSecretMode('sk_test_abc')).toBe('test')
    expect(stripeSecretMode('sk_live_abc')).toBe('live')
    // ENG-1143: a restricted key carries its mode too (staging uses rk_test_).
    expect(stripeSecretMode('rk_test_abc')).toBe('test')
    expect(stripeSecretMode('rk_live_abc')).toBe('live')
    expect(stripeSecretMode('pk_test_abc')).toBe('unknown')
  })

  it('blocks live or missing Stripe on a branch preview unless explicitly allowed', () => {
    expect(previewCheckoutAllowed(BRANCH_PREVIEW)).toBe(false)
    expect(previewCheckoutAllowed({ ...BRANCH_PREVIEW, STRIPE_SECRET_KEY: 'sk_live_abc' })).toBe(false)
    expect(previewCheckoutAllowed({ ...BRANCH_PREVIEW, STRIPE_SECRET_KEY: 'sk_test_abc' })).toBe(true)
    expect(previewCheckoutAllowed({ ...BRANCH_PREVIEW, STRIPE_SECRET_KEY: 'rk_test_abc' })).toBe(true)
    expect(previewCheckoutAllowed({ ...BRANCH_PREVIEW, STRIPE_SECRET_KEY: 'rk_live_abc' })).toBe(false)
    expect(previewCheckoutAllowed({
      ...BRANCH_PREVIEW,
      STRIPE_SECRET_KEY: 'sk_live_abc',
      PREVIEW_ALLOW_LIVE_STRIPE: 'true',
    })).toBe(true)
  })

  it('blocks live Stripe on forced localhost proof', () => {
    expect(previewCheckoutAllowed({ PREVIEW_FORCE_VENDOR_MOCK: 'true' })).toBe(false)
    expect(previewCheckoutAllowed({
      PREVIEW_FORCE_VENDOR_MOCK: 'true',
      STRIPE_SECRET_KEY: 'sk_live_abc',
      PREVIEW_ALLOW_LIVE_STRIPE: 'true',
    })).toBe(false)
  })

  it('leaves production and the staging demo checkout unchanged', () => {
    expect(previewCheckoutAllowed({ VERCEL_ENV: 'production', STRIPE_SECRET_KEY: 'sk_live_abc' })).toBe(true)
    expect(previewCheckoutAllowed(STAGING_DEMO)).toBe(true)
  })
})

describe('wallet reporting', () => {
  it('lists present vendor key names, never values', () => {
    const keys = presentLiveVendorKeys({
      GEMINI_API_KEY: 'secret-value',
      FAL_KEY: '   ',
      OPENROUTER_API_KEY: 'or-key',
    })
    expect(keys).toEqual(['GEMINI_API_KEY', 'OPENROUTER_API_KEY'])
    expect(JSON.stringify(keys)).not.toContain('secret-value')
  })

  it('reports whether a generate here can reach a live wallet', () => {
    expect(previewWalletSafe({ ...BRANCH_PREVIEW, GEMINI_API_KEY: 'secret' })).toBe(true)
    expect(previewWalletSafe({
      ...BRANCH_PREVIEW,
      PREVIEW_ALLOW_LIVE_VENDORS: 'true',
      GEMINI_API_KEY: 'secret',
    })).toBe(false)
    expect(previewWalletSafe({ ...STAGING_DEMO, GEMINI_API_KEY: 'secret' })).toBe(false)
  })
})
