import {
  isSeedance25Model,
  seedance25HoldCents,
  seedance25TokenCents,
  seedance25TokenRates,
  type Seedance25BillableResolution,
  type Seedance25InputTier,
  type Seedance25Model,
} from '@/lib/usage/prices'

export type { Seedance25BillableResolution, Seedance25InputTier, Seedance25Model }
export { isSeedance25Model }

export const SEEDANCE_25_PRICING_POLICY_VERSION = 'seedance-2-5-v1'
/** 1080p token rate. 480p and 720p stay on {@link SEEDANCE_25_PRICING_POLICY_VERSION}. */
export const SEEDANCE_25_1080P_POLICY_VERSION = 'seedance-2-5-1080p-v1'
/** ENG-2134: Seedance 2.5 Flash, 480p and 720p (one token rate; no 1080p). */
export const SEEDANCE_25_FLASH_POLICY_VERSION = 'seedance-2-5-flash-v1'

// Rates and the reservation edge live in `@/lib/usage/prices` (ENG-1142: usage cents).

export function seedance25ResolutionForPolicy(version: string | null | undefined): Seedance25BillableResolution {
  return version === SEEDANCE_25_1080P_POLICY_VERSION ? '1080p' : '720p'
}

/** Registry resolution → the rate table. Unknown values stay on the 720p hold. */
export function seedance25BillableResolution(resolution: unknown): Seedance25BillableResolution {
  const value = typeof resolution === 'string' ? resolution.toLowerCase() : ''
  if (value === '480p' || value === '720p' || value === '1080p') return value
  return '720p'
}

/**
 * 1080p settles on its own token rate. 480p and 720p share a rate, so both stay on
 * {@link SEEDANCE_25_PRICING_POLICY_VERSION}. Flash has one rate and its own version.
 */
export function seedance25PolicyVersionForResolution(resolution: unknown, model: unknown = 'seedance-2-5'): string {
  if (model === 'seedance-2-5-flash') return SEEDANCE_25_FLASH_POLICY_VERSION
  return seedance25BillableResolution(resolution) === '1080p'
    ? SEEDANCE_25_1080P_POLICY_VERSION
    : SEEDANCE_25_PRICING_POLICY_VERSION
}

export function parseSeedance25TotalTokens(payload: unknown): number | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const usage = (payload as Record<string, unknown>).usage
  if (!usage || typeof usage !== 'object') return undefined
  const value = (usage as Record<string, unknown>).total_tokens
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : undefined
}

/** What BytePlus bills for a Seedance 2.5 job's tokens, BEFORE tax (cost recording). */
export function seedance25ProviderUsd(
  totalTokens: number,
  tier: Seedance25InputTier,
  resolution: Seedance25BillableResolution = '720p',
  model: Seedance25Model = 'seedance-2-5',
): number | null {
  if (!Number.isSafeInteger(totalTokens) || totalTokens <= 0) return null
  return totalTokens * seedance25TokenRates(model)[resolution][tier] / 1_000_000
}

/** ENG-1142: the exact usage, in US cents, of a finished job's total tokens (rate + BytePlus tax, × 2.25). */
export function calculateSeedance25FinalCredits(
  totalTokens: number,
  tier: Seedance25InputTier,
  resolution: Seedance25BillableResolution = '720p',
  model: Seedance25Model = 'seedance-2-5',
): number | null {
  return seedance25TokenCents(totalTokens, tier, resolution, model)
}

/** ENG-1142: the usage HOLD, in US cents, at the reservation token edge; reconcile settles down. */
export function calculateSeedance25ReservationCredits(
  outputDurationSec: number,
  tier: Seedance25InputTier,
  referenceVideoDurationSec = 0,
  resolution: Seedance25BillableResolution = '720p',
  model: Seedance25Model = 'seedance-2-5',
): number {
  return seedance25HoldCents(outputDurationSec, tier, referenceVideoDurationSec, resolution, model)
}
