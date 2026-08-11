export type Seedance25InputTier = 'with-reference-video' | 'without-reference-video'

export const SEEDANCE_25_PRICING_POLICY_VERSION = 'seedance-2-5-v1'

const PROVIDER_USD_PER_MILLION_TOKENS: Record<Seedance25InputTier, number> = {
  'without-reference-video': 10.7,
  'with-reference-video': 6.4,
}

// 25% margin at the lowest supported realized credit value ($0.167).
const MAX_PROVIDER_USD_PER_CREDIT = 0.12525
// Upper edge of the paid six-case envelope, rounded upward for reservation.
const RESERVATION_TOKENS_PER_EFFECTIVE_SECOND = 22_000

export function parseSeedance25TotalTokens(payload: unknown): number | undefined {
  if (!payload || typeof payload !== 'object') return undefined
  const usage = (payload as Record<string, unknown>).usage
  if (!usage || typeof usage !== 'object') return undefined
  const value = (usage as Record<string, unknown>).total_tokens
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : undefined
}

export function calculateSeedance25FinalCredits(
  totalTokens: number,
  tier: Seedance25InputTier,
): number | null {
  if (!Number.isSafeInteger(totalTokens) || totalTokens <= 0) return null
  const providerUsd = totalTokens * PROVIDER_USD_PER_MILLION_TOKENS[tier] / 1_000_000
  return Math.ceil(providerUsd / MAX_PROVIDER_USD_PER_CREDIT)
}

export function calculateSeedance25ReservationCredits(
  outputDurationSec: number,
  tier: Seedance25InputTier,
  referenceVideoDurationSec = 0,
): number {
  const outputSeconds = Number.isFinite(outputDurationSec) && outputDurationSec > 0
    ? outputDurationSec
    : 0
  const inputSeconds = Number.isFinite(referenceVideoDurationSec) && referenceVideoDurationSec > 0
    ? referenceVideoDurationSec
    : 0
  const effectiveSeconds = outputSeconds + (tier === 'with-reference-video' ? inputSeconds : 0)
  const reservedTokens = Math.ceil(effectiveSeconds * RESERVATION_TOKENS_PER_EFFECTIVE_SECOND)
  return calculateSeedance25FinalCredits(reservedTokens, tier) ?? 0
}
