/**
 * ENG-725 — Branch previews share production vendor keys today. Studio generate
 * must not call those wallets unless an operator explicitly opts in.
 *
 * Sandbox (mock) applies to:
 * - Vercel branch previews, except the long-lived `staging` / `main` branches.
 *   `stg.a47media.com` is the `staging` branch domain, so it runs with
 *   VERCEL_ENV=preview and must stay on live vendors.
 * - Any other process that sets PREVIEW_FORCE_VENDOR_MOCK=true (localhost proof).
 *
 * Production and the `staging` / `main` branches ignore every PREVIEW_* flag.
 */

export const LIVE_VENDOR_ENV_KEYS = [
  'ARK_API_KEYS',
  'ARK_API_KEY',
  'BYTEPLUS_MODELARK_API_KEY',
  'BYTEPLUS_API_KEY',
  'BYTEPLUS_SEED_AUDIO_API_KEY',
  'DASHSCOPE_API_KEY',
  'ELEVENLABS_API_KEY',
  'FAL_KEY',
  'GEMINI_API_KEY',
  'ILMU_API_KEY',
  'KLING_API_KEY',
  'OPENROUTER_API_KEY',
  'TOPAZ_API_KEY',
] as const

const LIVE_VENDOR_BRANCHES = new Set(['staging', 'main'])

export type PreviewVendorMode = 'live' | 'mock' | 'live-override'
export type StripeSecretMode = 'unset' | 'test' | 'live' | 'unknown'

export type EnvRecord = Record<string, string | undefined>

function automatedTest(env: EnvRecord): boolean {
  return env.VITEST === 'true' || env.NODE_ENV === 'test'
}

function liveDeployment(env: EnvRecord): boolean {
  if (env.VERCEL_ENV === 'production') return true
  return LIVE_VENDOR_BRANCHES.has(env.VERCEL_GIT_COMMIT_REF?.trim() ?? '')
}

function forcedMock(env: EnvRecord): boolean {
  return env.PREVIEW_FORCE_VENDOR_MOCK === 'true'
}

/** A deployment whose vendor wallets and Stripe must be sandboxed. */
export function isVendorSandbox(env: EnvRecord = process.env): boolean {
  if (liveDeployment(env)) return false
  if (forcedMock(env)) return true
  // Vitest inherits the host VERCEL_ENV; only an explicit force mocks it.
  if (automatedTest(env)) return false
  return env.VERCEL_ENV === 'preview'
}

export function resolvePreviewVendorMode(env: EnvRecord = process.env): PreviewVendorMode {
  if (!isVendorSandbox(env)) return 'live'
  if (!forcedMock(env) && env.PREVIEW_ALLOW_LIVE_VENDORS === 'true') return 'live-override'
  return 'mock'
}

export function previewVendorsMustMock(env: EnvRecord = process.env): boolean {
  return resolvePreviewVendorMode(env) === 'mock'
}

export class PreviewVendorBlockedError extends Error {
  constructor(public readonly vendor: string) {
    super(`Preview vendor calls are mocked; live ${vendor} is blocked`)
    this.name = 'PreviewVendorBlockedError'
  }
}

export function assertLiveVendorCallsAllowed(
  vendor: string,
  env: EnvRecord = process.env,
): void {
  if (!previewVendorsMustMock(env)) return
  throw new PreviewVendorBlockedError(vendor)
}

export function presentLiveVendorKeys(env: EnvRecord = process.env): string[] {
  return LIVE_VENDOR_ENV_KEYS.filter((key) => Boolean(env[key]?.trim()))
}

export function stripeSecretMode(
  key: string | undefined = process.env.STRIPE_SECRET_KEY,
): StripeSecretMode {
  if (!key?.trim()) return 'unset'
  // ENG-1143: restricted keys (rk_) carry the same mode prefix as secret keys (sk_).
  if (key.startsWith('sk_test_') || key.startsWith('rk_test_')) return 'test'
  if (key.startsWith('sk_live_') || key.startsWith('rk_live_')) return 'live'
  return 'unknown'
}

export function previewCheckoutAllowed(env: EnvRecord = process.env): boolean {
  if (!isVendorSandbox(env)) return true
  if (!forcedMock(env) && env.PREVIEW_ALLOW_LIVE_STRIPE === 'true') return true
  return stripeSecretMode(env.STRIPE_SECRET_KEY) === 'test'
}

/** True when a Studio generate here cannot reach a live vendor wallet. */
export function previewWalletSafe(env: EnvRecord = process.env): boolean {
  return previewVendorsMustMock(env) || presentLiveVendorKeys(env).length === 0
}
