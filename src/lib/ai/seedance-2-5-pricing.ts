export type Seedance25InputTier = 'with-reference-video' | 'without-reference-video'
export type Seedance25BillableResolution = '480p' | '720p' | '1080p'

export const SEEDANCE_25_PRICING_POLICY_VERSION = 'seedance-2-5-v1'
/** 1080p token rate. 480p and 720p stay on {@link SEEDANCE_25_PRICING_POLICY_VERSION}. */
export const SEEDANCE_25_1080P_POLICY_VERSION = 'seedance-2-5-1080p-v1'

// BytePlus ModelArk pricing, 23 Sep 2026. USD per million tokens.
// 480p and 720p share a rate. 1080p is higher. Draft previews are billed as normal 480p.
const PROVIDER_USD_PER_MILLION_TOKENS: Record<Seedance25BillableResolution, Record<Seedance25InputTier, number>> = {
  '480p': { 'without-reference-video': 10.7, 'with-reference-video': 6.4 },
  '720p': { 'without-reference-video': 10.7, 'with-reference-video': 6.4 },
  '1080p': { 'without-reference-video': 11.7, 'with-reference-video': 7 },
}

// 25% margin at the lowest supported realized credit value ($0.167).
const MAX_PROVIDER_USD_PER_CREDIT = 0.12525
// 720p is the measured upper edge of the paid six-case envelope.
// 480p and 1080p scale that edge by pixel area and add headroom for 21:9.
const RESERVATION_TOKENS_PER_EFFECTIVE_SECOND: Record<Seedance25BillableResolution, number> = {
  '480p': 14_000,
  '720p': 22_000,
  '1080p': 65_000,
}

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
 * {@link SEEDANCE_25_PRICING_POLICY_VERSION}.
 */
export function seedance25PolicyVersionForResolution(resolution: unknown): string {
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

/** ENG-1141 — what BytePlus bills for a Seedance 2.5 job's tokens, BEFORE tax. */
export function seedance25ProviderUsd(
  totalTokens: number,
  tier: Seedance25InputTier,
  resolution: Seedance25BillableResolution = '720p',
): number | null {
  if (!Number.isSafeInteger(totalTokens) || totalTokens <= 0) return null
  return totalTokens * PROVIDER_USD_PER_MILLION_TOKENS[resolution][tier] / 1_000_000
}

export function calculateSeedance25FinalCredits(
  totalTokens: number,
  tier: Seedance25InputTier,
  resolution: Seedance25BillableResolution = '720p',
): number | null {
  const providerUsd = seedance25ProviderUsd(totalTokens, tier, resolution)
  return providerUsd === null ? null : Math.ceil(providerUsd / MAX_PROVIDER_USD_PER_CREDIT)
}

export function calculateSeedance25ReservationCredits(
  outputDurationSec: number,
  tier: Seedance25InputTier,
  referenceVideoDurationSec = 0,
  resolution: Seedance25BillableResolution = '720p',
): number {
  const outputSeconds = Number.isFinite(outputDurationSec) && outputDurationSec > 0
    ? outputDurationSec
    : 0
  const inputSeconds = Number.isFinite(referenceVideoDurationSec) && referenceVideoDurationSec > 0
    ? referenceVideoDurationSec
    : 0
  const effectiveSeconds = outputSeconds + (tier === 'with-reference-video' ? inputSeconds : 0)
  const reservedTokens = Math.ceil(effectiveSeconds * RESERVATION_TOKENS_PER_EFFECTIVE_SECOND[resolution])
  return calculateSeedance25FinalCredits(reservedTokens, tier, resolution) ?? 0
}
