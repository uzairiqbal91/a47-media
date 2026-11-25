/**
 * ENG-1142 — the ONE price module. Browser-safe: no imports, plain data and pure functions.
 *
 * Usage is counted in US cents ("usage cents"). An action's usage = what the vendor charges us
 * (tax included) × 2.25, rounded UP to a whole cent: {@link usageCents}. Every server charge and
 * every browser estimate must come from this file — never a hand-copied number.
 *
 * The integer columns that used to hold credits (`credits.balance`, `credit_transactions.amount`,
 * `ai_video_generations.credit_cost`, `credits_charged`, …) hold these cents now. Function names
 * elsewhere that still say "credits" (e.g. `calculateVideoCreditCost`) return cents and delegate
 * here.
 *
 * The SQL pins five prices itself (voice clone, Seedream edit, layer split, sound scenes, music);
 * the constants below MUST match `supabase/migrations/20261007_03_usage_rpcs_in_cents.sql`.
 */

/** Usage = vendor cost × this. Keeps 40% profit at our lowest plan rate (pricing doc, Oct 2026). */
export const USAGE_MARKUP = 2.25
/** cents per US dollar of vendor cost: 100 × {@link USAGE_MARKUP}. */
const CENTS_PER_COST_USD = 225

/**
 * Cents of usage for a vendor cost (tax included), rounded up. 0 or less → 0.
 * The cost is rounded to a micro-cent first so float noise (0.04 × 225 = 9.000000000000002)
 * never adds a cent.
 */
export function usageCents(costUsd: number): number {
  if (!Number.isFinite(costUsd) || costUsd <= 0) return 0
  return Math.ceil(Math.round(costUsd * CENTS_PER_COST_USD * 1e6) / 1e6)
}

/** "$0.42" — usage cents shown as dollars. */
export function formatUsageDollars(cents: number): string {
  const safe = Number.isFinite(cents) ? cents : 0
  const sign = safe < 0 ? '-' : ''
  return `${sign}$${(Math.abs(safe) / 100).toFixed(2)}`
}

// ── Plans and the weekly allowance ──────────────────────────────────────────────────────

export type UsagePlan = 'none' | 'free' | 'creator' | 'editor' | 'producer' | 'publisher'

/** Weekly usage per plan, in cents. Mirrors `usage_plan_limit_cents()` in SQL. */
export const PLAN_WEEKLY_LIMIT_CENTS: Record<UsagePlan, number> = {
  none: 0,
  free: 100,
  creator: 375,
  editor: 1025,
  producer: 2150,
  publisher: 6900,
}

/**
 * ENG-2254: a new free account's first week (its first 7-day window). Mirrors
 * `usage_free_limit_cents()` in supabase/migrations/20261122_03_free_first_week.sql; the database
 * sets it, the browser only reads `weeklyLimitCents`.
 */
export const FREE_FIRST_WEEK_CENTS = 300

/**
 * ENG-2275: a free week counts as used up once less than this is left, the price of the smallest
 * free video (MiniMax H3, 480p, 3 s; free-first-video.ts). Below it nothing a free user starts
 * with fits, and waiting for exactly 100% left them stuck at ~90% with no offer or email.
 * Mirrored by `usage_free_wall_cents()` in 20261123_04_free_wall_below_cheapest_video.sql; a test
 * keeps the three equal.
 */
export const FREE_WALL_CENTS = 37

/** The old-credit → cents rate used ONCE at the switch (migration 20261007_03, Stripe packs until step 4). */
export const CENTS_PER_OLD_CREDIT = 15
/** `usage_conversions.id` of the ×15 conversion. Its presence means the database counts in cents. */
export const USAGE_CONVERSION_ID = 'eng-1142-credits-x15'

// ── Vendor tax ──────────────────────────────────────────────────────────────────────────

/** BytePlus adds ~7.9% tax on top of its token price (Jul–Sep 2026 invoices). */
export const BYTEPLUS_TAX_MULTIPLIER = 1.079

// ── Video ───────────────────────────────────────────────────────────────────────────────

type SeedanceTokenRate = { withoutReferenceVideo: number; withReferenceVideo: number }

/**
 * ENG-1140: BytePlus invoice rates, USD per million tokens, for Seedance 2.0. A job WITHOUT a
 * reference video bills at the higher rate. Resolutions not listed use the 720p row.
 */
export const SEEDANCE_2_PROVIDER_USD_PER_MILLION_TOKENS: Record<string, Record<string, SeedanceTokenRate>> = {
  'seedance-2-0': {
    '720p': { withoutReferenceVideo: 7.0, withReferenceVideo: 4.3 },
    '1080p': { withoutReferenceVideo: 7.7, withReferenceVideo: 4.7 },
    '4k': { withoutReferenceVideo: 4.0, withReferenceVideo: 2.4 },
  },
  'seedance-2-0-fast': { '720p': { withoutReferenceVideo: 5.6, withReferenceVideo: 3.3 } },
  'seedance-2-0-mini': { '720p': { withoutReferenceVideo: 3.5, withReferenceVideo: 2.1 } },
  // Hidden 1.5 is priced on the 2.0 row so a stray job is never cheap.
  'seedance-1-5': {
    '720p': { withoutReferenceVideo: 7.0, withReferenceVideo: 4.3 },
    '1080p': { withoutReferenceVideo: 7.7, withReferenceVideo: 4.7 },
  },
}

/** Seedance output tokens per second of video: width × height × 24 fps / 1024. */
export const SEEDANCE_TOKENS_PER_SECOND: Record<string, number> = {
  '480p': 9_720,
  '720p': 21_600,
  '1080p': 48_600,
  '4k': 194_400,
}

/** Seedance 2.0 with a reference clip is billed on at least this many combined seconds. */
export const SEEDANCE_WITH_VIDEO_MINIMUM_COMBINED_SECONDS = 9

/** Seedance 2.0 family: cents for completion tokens at the invoice rate + tax. */
export function seedanceTokenCents(
  model: string,
  resolution: string,
  tokens: number,
  hasReferenceVideo: boolean,
): number | null {
  if (!Number.isFinite(tokens) || tokens <= 0) return null
  const rates = SEEDANCE_2_PROVIDER_USD_PER_MILLION_TOKENS[model]
  const rate = rates?.[resolution.toLowerCase()] ?? rates?.['720p']
  if (!rate) return null
  const usdPerMillion = hasReferenceVideo ? rate.withReferenceVideo : rate.withoutReferenceVideo
  return Math.max(1, usageCents(tokens * usdPerMillion * BYTEPLUS_TAX_MULTIPLIER / 1_000_000))
}

// Seedance 2.5 — BytePlus ModelArk pricing, 23 Sep 2026, USD per million tokens.
export type Seedance25InputTier = 'with-reference-video' | 'without-reference-video'
export type Seedance25BillableResolution = '480p' | '720p' | '1080p'

export const SEEDANCE_25_PROVIDER_USD_PER_MILLION_TOKENS: Record<Seedance25BillableResolution, Record<Seedance25InputTier, number>> = {
  '480p': { 'without-reference-video': 10.7, 'with-reference-video': 6.4 },
  '720p': { 'without-reference-video': 10.7, 'with-reference-video': 6.4 },
  '1080p': { 'without-reference-video': 11.7, 'with-reference-video': 7 },
}

/**
 * ENG-2134: Seedance 2.5 Flash (`dreamina-seedance-2-5-flash-261115`), BytePlus ModelArk pricing
 * page, 17 Nov 2026: $7.0 / $4.3 per million tokens at 480p and 720p. Flash has no 1080p; that row
 * repeats Seedance 2.5's dearer 1080p rate so a stray job is never cheap.
 */
export const SEEDANCE_25_FLASH_PROVIDER_USD_PER_MILLION_TOKENS: Record<Seedance25BillableResolution, Record<Seedance25InputTier, number>> = {
  '480p': { 'without-reference-video': 7.0, 'with-reference-video': 4.3 },
  '720p': { 'without-reference-video': 7.0, 'with-reference-video': 4.3 },
  '1080p': SEEDANCE_25_PROVIDER_USD_PER_MILLION_TOKENS['1080p'],
}

/** The models billed on Seedance 2.5 tokens: the same tiers, reservation, and reconcile. */
export type Seedance25Model = 'seedance-2-5' | 'seedance-2-5-flash'

export function isSeedance25Model(model: unknown): model is Seedance25Model {
  return model === 'seedance-2-5' || model === 'seedance-2-5-flash'
}

/** BytePlus USD per million tokens for a Seedance 2.5 model. Anything else uses Seedance 2.5's rates. */
export function seedance25TokenRates(model: unknown = 'seedance-2-5'): Record<Seedance25BillableResolution, Record<Seedance25InputTier, number>> {
  return model === 'seedance-2-5-flash' ? SEEDANCE_25_FLASH_PROVIDER_USD_PER_MILLION_TOKENS : SEEDANCE_25_PROVIDER_USD_PER_MILLION_TOKENS
}

/**
 * Tokens HELD per effective second before the job runs (the measured upper edge, with headroom
 * for 21:9). The token reconcile then settles down to the real count.
 */
export const SEEDANCE_25_RESERVATION_TOKENS_PER_SECOND: Record<Seedance25BillableResolution, number> = {
  '480p': 14_000,
  '720p': 22_000,
  '1080p': 65_000,
}

export function seedance25TokenCents(
  totalTokens: number,
  tier: Seedance25InputTier,
  resolution: Seedance25BillableResolution = '720p',
  model: Seedance25Model = 'seedance-2-5',
): number | null {
  if (!Number.isSafeInteger(totalTokens) || totalTokens <= 0) return null
  const usd = totalTokens * seedance25TokenRates(model)[resolution][tier] * BYTEPLUS_TAX_MULTIPLIER / 1_000_000
  return Math.max(1, usageCents(usd))
}

export function seedance25HoldCents(
  outputDurationSec: number,
  tier: Seedance25InputTier,
  referenceVideoDurationSec = 0,
  resolution: Seedance25BillableResolution = '720p',
  model: Seedance25Model = 'seedance-2-5',
): number {
  const outputSeconds = Number.isFinite(outputDurationSec) && outputDurationSec > 0 ? outputDurationSec : 0
  const inputSeconds = Number.isFinite(referenceVideoDurationSec) && referenceVideoDurationSec > 0 ? referenceVideoDurationSec : 0
  const effectiveSeconds = outputSeconds + (tier === 'with-reference-video' ? inputSeconds : 0)
  const reservedTokens = Math.ceil(effectiveSeconds * SEEDANCE_25_RESERVATION_TOKENS_PER_SECOND[resolution])
  return seedance25TokenCents(reservedTokens, tier, resolution, model) ?? 0
}

/**
 * Per-second vendor cost (tax included) for the non-token video models, from the Oct 2026 price
 * list. Keys are lower-case resolutions. Kling has a with-sound row.
 */
export const VIDEO_COST_USD_PER_SECOND: Record<string, Record<string, number>> = {
  // The price basis, kept on purpose (Andre, 25 Nov, ENG-2361): Omni 1.2 costs us about 0.075, and users pay what they paid before.
  'gemini-omni-flash': { '720p': 0.109 },
  happyhorse: { '720p': 0.151, '1080p': 0.194 },
  // Wan 3.0 Prime (ENG-1729): Alibaba's Singapore list $0.14 / $0.28 × 1.08 tax. Was the
  // standard tier's $0.10 / $0.20. Wan 2.7 is hidden; priced on this row.
  wan: { '720p': 0.1512, '1080p': 0.3024 },
  kling: { '720p': 0.091, '1080p': 0.121, '4k': 0.454 },
  'kling-sound': { '720p': 0.136, '1080p': 0.181, '4k': 0.454 },
  'kling-3-0-turbo': { '720p': 0.121, '1080p': 0.151 },
  'kling-3-0-motion': { '720p': 0.136, '1080p': 0.181 },
  // MiniMax H3 Max on fal (ENG-1390): fal's list × 1.08 tax. fal lists $0.05 / $0.08 / $0.16 a
  // second at 480p / 768p / 1080p for text, image, and reference. The 8 Oct bill's $0.05 unit price
  // is the 480p base, not every resolution. The 35% sale on text and image (through 31 Oct 2026)
  // is not in this rate. Reference tokens over 4,096 ($0.02 per 1k) are not either: a quote
  // cannot count them.
  'minimax-h3': { '480p': 0.054, '768p': 0.0864, '1080p': 0.1728 },
}

/** Stamped on each H3 row. Bump this if the rate above changes. */
export const MINIMAX_H3_BILLING_POLICY = 'minimax-h3-fal-v3'

/** Genjutsu (Higgsfield) per SOURCE second, tax included. */
export const GENJUTSU_COST_USD_PER_SECOND: Record<'480p' | '720p' | '1080p', number> = {
  '480p': 0.318,
  '720p': 0.681,
  '1080p': 1.63,
}

/**
 * Genjutsu Light (ENG-1532) per SOURCE second. Higgsfield lists $0.05 / $0.10 / $0.20 per
 * billable second and bills output + input video seconds; the output is the source clip,
 * so each source second is billed twice. Higgsfield adds no tax.
 */
export const GENJUTSU_LIGHT_COST_USD_PER_SECOND: Record<'480p' | '720p' | '1080p', number> = {
  '480p': 0.10,
  '720p': 0.20,
  '1080p': 0.40,
}

export function genjutsuRateTable(model: string): Record<'480p' | '720p' | '1080p', number> {
  return model.startsWith('genjutsu-light') ? GENJUTSU_LIGHT_COST_USD_PER_SECOND : GENJUTSU_COST_USD_PER_SECOND
}

export function genjutsuCents(model: string, resolution: string, billedSeconds: number): number {
  const table = genjutsuRateTable(model)
  const rate = table[resolution.toLowerCase() as keyof typeof table] ?? table['720p']
  return usageCents(Math.max(0, billedSeconds) * rate)
}

/**
 * Seedance on Higgsfield / fal when our BytePlus face slots are full, per second, tax included.
 * 2.5 is the dearer of Higgsfield's 49.9¢ / $1.23 and fal's per-second estimate × 1.08
 * ($0.473 / $1.164 → 51.1¢ / $1.258), since one quote covers both (ENG-1390).
 */
export const SEEDANCE_OVERFLOW_COST_USD_PER_SECOND: Record<'seedance-2-0' | 'seedance-2-5', Record<string, number>> = {
  'seedance-2-0': { '720p': 0.3266, '1080p': 0.3266 },
  'seedance-2-5': { '720p': 0.511, '1080p': 1.258 },
}

/**
 * ENG-1390 — vendor list prices we have checked, USD per second BEFORE tax. The price-floor test
 * fails if the matching rate above drops below list × tax, which would charge under 2.25× cost.
 * Add a row whenever a rate is checked against a vendor's page or bill.
 */
export const CHECKED_VENDOR_LIST_PRICES: ReadonlyArray<{
  table: 'video' | 'seedance-overflow'
  key: string
  resolution: string
  listUsdPerSecond: number
  tax: number
  source: string
}> = [
  { table: 'video', key: 'minimax-h3', resolution: '480p', listUsdPerSecond: 0.05, tax: 1.08, source: 'fal.ai/models/minimax/h3-max, 19 Oct 2026' },
  { table: 'video', key: 'minimax-h3', resolution: '768p', listUsdPerSecond: 0.08, tax: 1.08, source: 'fal.ai/models/minimax/h3-max, 19 Oct 2026' },
  { table: 'video', key: 'minimax-h3', resolution: '1080p', listUsdPerSecond: 0.16, tax: 1.08, source: 'fal.ai/models/minimax/h3-max, 19 Oct 2026' },
  { table: 'video', key: 'wan', resolution: '720p', listUsdPerSecond: 0.14, tax: 1.08, source: 'alibabacloud.com/help/en/model-studio/wan3-0-video-prime (Singapore), 27 Oct 2026' },
  { table: 'video', key: 'wan', resolution: '1080p', listUsdPerSecond: 0.28, tax: 1.08, source: 'alibabacloud.com/help/en/model-studio/wan3-0-video-prime (Singapore), 27 Oct 2026' },
  { table: 'seedance-overflow', key: 'seedance-2-5', resolution: '720p', listUsdPerSecond: 0.473, tax: 1.08, source: 'fal.ai/models/bytedance/seedance-2.5 per-second estimate, 19 Oct 2026' },
  { table: 'seedance-overflow', key: 'seedance-2-5', resolution: '1080p', listUsdPerSecond: 1.164, tax: 1.08, source: 'fal.ai/models/bytedance/seedance-2.5 per-second estimate, 19 Oct 2026' },
]

export function seedanceOverflowCents(model: string, durationSec: number, resolution: string): number {
  // ENG-2134: a Flash face overflow runs on Higgsfield / fal's Seedance 2.5, so it is quoted at 2.5's rate.
  const table = SEEDANCE_OVERFLOW_COST_USD_PER_SECOND[isSeedance25Model(model) ? 'seedance-2-5' : 'seedance-2-0']
  const rate = table[resolution.toLowerCase()] ?? table['720p']
  return Math.max(1, usageCents(Math.max(0, durationSec) * rate))
}

function videoRateKey(model: string, generateAudio: boolean | undefined): string | null {
  if (model === 'gemini-omni-flash') return model
  if (model.startsWith('happyhorse')) return 'happyhorse'
  if (model.startsWith('wan')) return 'wan'
  if (model === 'kling-3-0-turbo' || model === 'kling-3-0-motion') return model
  if (model.startsWith('kling')) return generateAudio === false ? 'kling' : 'kling-sound'
  if (model.startsWith('minimax-h3')) return 'minimax-h3'
  return null
}

export interface VideoUsageInput {
  model: string
  durationSec: number
  resolution: string
  /** Seconds of a reference clip the vendor also bills (Seedance 2.0, Wan 3.0 / HappyHorse R2V). */
  inputVideoSec?: number
  /** Kling only: sound costs ~50% more. Unknown is priced WITH sound so a hold is never short. */
  generateAudio?: boolean
}

/**
 * The usage, in cents, of one video at submission (the hold). Seedance 2.5 is priced by
 * {@link seedance25HoldCents} (its token reservation); Genjutsu by {@link genjutsuCents}.
 */
export function videoUsageCents(input: VideoUsageInput): number {
  const model = typeof input.model === 'string' ? input.model : ''
  const duration = Number.isFinite(input.durationSec) && input.durationSec > 0 ? input.durationSec : 0
  const resolution = (input.resolution || '720p').toLowerCase()
  const inputSeconds = Number.isFinite(input.inputVideoSec) && (input.inputVideoSec ?? 0) > 0 ? input.inputVideoSec as number : 0

  if (isSeedance25Model(model)) {
    const tier: Seedance25InputTier = inputSeconds > 0 ? 'with-reference-video' : 'without-reference-video'
    const res = (['480p', '720p', '1080p'].includes(resolution) ? resolution : '720p') as Seedance25BillableResolution
    return seedance25HoldCents(duration, tier, inputSeconds, res, model)
  }
  if (model in SEEDANCE_2_PROVIDER_USD_PER_MILLION_TOKENS) {
    const tokensPerSecond = SEEDANCE_TOKENS_PER_SECOND[resolution] ?? SEEDANCE_TOKENS_PER_SECOND['720p']
    if (inputSeconds > 0) {
      const combined = Math.max(duration + inputSeconds, SEEDANCE_WITH_VIDEO_MINIMUM_COMBINED_SECONDS)
      return seedanceTokenCents(model, resolution, combined * tokensPerSecond, true) ?? 0
    }
    return seedanceTokenCents(model, resolution, duration * tokensPerSecond, false) ?? 0
  }
  if (model.startsWith('genjutsu')) return genjutsuCents(model, resolution, duration)

  const key = videoRateKey(model, input.generateAudio)
  const table = key ? VIDEO_COST_USD_PER_SECOND[key] : undefined
  // Unknown model: price it like the dearest 720p row we sell rather than for free.
  const rate = table?.[resolution] ?? table?.['720p'] ?? VIDEO_COST_USD_PER_SECOND['kling-sound']['720p']
  // Reference clips on Wan / HappyHorse R2V are billed on clip seconds + new seconds.
  const billedSeconds = duration + (key === 'wan' || key === 'happyhorse' ? inputSeconds : 0)
  return usageCents(billedSeconds * rate)
}

// ── Video upscale (Topaz) ───────────────────────────────────────────────────────────────

/**
 * ENG-1250 — Topaz bills its own credits: $0.10 each on the Developer plan (500 a month). The
 * account is billed in Malaysia, so we self-account 8% service tax on it (Andre to confirm on the
 * ticket). A job's price is its quote's LOWER bound (what Topaz bills) × these × 2.25.
 */
export const TOPAZ_USD_PER_CREDIT = 0.1
export const TOPAZ_TAX_MULTIPLIER = 1.08

/** Vendor cost (tax included) of a Topaz job billed `credits`. */
export function topazCostUsd(credits: number): number {
  if (!Number.isFinite(credits) || credits <= 0) return 0
  return Math.ceil(credits) * TOPAZ_USD_PER_CREDIT * TOPAZ_TAX_MULTIPLIER
}

export function topazUpscaleCents(credits: number): number {
  return usageCents(topazCostUsd(credits))
}

// ── Video reframe (Luma Ray 3.2 Reframe on fal) ─────────────────────────────────────────

/**
 * ENG-1249 — fal bills Luma Reframe $0.03 a unit per output second: 720p is 4 units, 1080p 12
 * (fal pricing API, 2026-10-18). The output is as long as the source, and a started second is a
 * whole one. Crop and follow is our own ffmpeg work and free.
 */
export const LUMA_REFRAME_USD_PER_SECOND: Record<'720p' | '1080p', number> = {
  '720p': 0.12,
  '1080p': 0.36,
}

/** Vendor cost of one AI fill reframe of a `seconds`-long clip. */
export function lumaReframeCostUsd(resolution: '720p' | '1080p', seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0
  return Math.ceil(seconds - 1e-6) * LUMA_REFRAME_USD_PER_SECOND[resolution]
}

/** 720p: 10 s = $2.70. 1080p: 10 s = $8.10. */
export function lumaReframeCents(resolution: '720p' | '1080p', seconds: number): number {
  return usageCents(lumaReframeCostUsd(resolution, seconds))
}

// ── Background removal (fal BiRefNet) ───────────────────────────────────────────────────

/**
 * ENG-1495 — fal bills BiRefNet per compute second (plus fal's 8% tax) and reports no
 * per-request cost, so a run is priced from this rate table BEFORE it starts and never settled
 * afterwards. Calibrated from fal's usage API on 21 Oct 2026 (staging runs):
 *   photo 1024×1024, Standard: 0.75 compute s × $0.000575
 *   video 8 s 1080p 24 fps (192 frames), Standard: 64 compute s × $0.00111111 (≈ 0.33 s a frame)
 * High (2048) is not measured yet: ×4 the pixels, priced at ×3.5 the compute until it is.
 */
export const BIREFNET_PHOTO_USD_PER_COMPUTE_SECOND = 0.000575
export const BIREFNET_VIDEO_USD_PER_COMPUTE_SECOND = 0.00111111
export const BIREFNET_TAX_MULTIPLIER = 1.08

export type BackgroundRemovalQuality = 'standard' | 'high'

export const BIREFNET_PHOTO_COMPUTE_SECONDS: Record<BackgroundRemovalQuality, number> = { standard: 1, high: 3.5 }
/** Video: compute seconds per frame, plus a small start-up and encode overhead per run. */
export const BIREFNET_VIDEO_COMPUTE_SECONDS_PER_FRAME: Record<BackgroundRemovalQuality, number> = { standard: 0.34, high: 1.2 }
export const BIREFNET_VIDEO_OVERHEAD_SECONDS = 2

export type BackgroundRemovalPriceInput =
  | { kind: 'image'; quality: BackgroundRemovalQuality }
  | { kind: 'video'; quality: BackgroundRemovalQuality; durationSec: number; frameRate: number }

/** Vendor cost (tax included) of one background removal run. */
export function backgroundRemovalCostUsd(input: BackgroundRemovalPriceInput): number {
  if (input.kind === 'image') {
    return BIREFNET_PHOTO_COMPUTE_SECONDS[input.quality] * BIREFNET_PHOTO_USD_PER_COMPUTE_SECOND * BIREFNET_TAX_MULTIPLIER
  }
  const frames = Math.ceil(Math.max(0, input.durationSec) * Math.max(0, input.frameRate))
  const computeSeconds = frames * BIREFNET_VIDEO_COMPUTE_SECONDS_PER_FRAME[input.quality] + BIREFNET_VIDEO_OVERHEAD_SECONDS
  return computeSeconds * BIREFNET_VIDEO_USD_PER_COMPUTE_SECOND * BIREFNET_TAX_MULTIPLIER
}

export function backgroundRemovalCents(input: BackgroundRemovalPriceInput): number {
  return Math.max(1, usageCents(backgroundRemovalCostUsd(input)))
}

// ── Images ──────────────────────────────────────────────────────────────────────────────

/** Fixed-price image models: vendor cost per image, tax included. */
export const IMAGE_COST_USD: Record<string, number> = {
  seedream: 0.038,
  'seedream-pro': 0.1,
  'seedream-5-5': 0.038, // ENG-2140 — $0.035 list for a 2K image × BytePlus tax
  'nano-banana-pro': 0.161,
  'nano-banana-flash': 0.072,
}

/**
 * GPT images (Flare and its siblings) are charged at the EXACT OpenRouter cost × 2.25. This is
 * the ceiling held before the call (vendor cost); the unused part is returned after it.
 * Flare medium measured ~4.8–6¢; a high-quality GPT image ~31¢ (ENG-1140).
 */
export const GPT_IMAGE_HOLD_COST_USD: Record<'low' | 'medium' | 'high', number> = {
  low: 0.12,
  medium: 0.12,
  high: 0.45,
}

export function isExactCostImageModel(model: string): boolean {
  return model.startsWith('gpt-image')
}

/** Cents held (exact-cost models) or charged (fixed models) for one image. */
export function imageUsageCents(model: string, quality?: string | null): number {
  if (isExactCostImageModel(model)) {
    const q = quality === 'high' ? 'high' : quality === 'low' ? 'low' : 'medium'
    return usageCents(GPT_IMAGE_HOLD_COST_USD[q])
  }
  return usageCents(IMAGE_COST_USD[model] ?? IMAGE_COST_USD['nano-banana-pro'])
}

/** Typical usage of one Flare image (help text and estimates; the charge is exact). */
export const FLARE_TYPICAL_COST_USD = 0.06

/** Seedream targeted edit — pinned in SQL (`queue_seedream_image_edit`). 9.7¢ × 2.25. */
export const SEEDREAM_EDIT_CENTS = 22
/**
 * Layer split: BytePlus bills each layer by its size — 2.25¢ up to 2.61 MP, 4.5¢ above — plus
 * ~8% tax. Usage per layer = that × 2.25: 6¢ (small) or 11¢ (large). The hold covers five LARGE
 * layers (55¢, pinned in SQL `reserve_image_layer_credits`); the settle never goes above it.
 */
export const SEEDREAM_LAYER_VENDOR_TAX = 1.08
export const SEEDREAM_LAYER_COST_USD = { small: 0.0225, large: 0.045 } as const
export const SEEDREAM_LAYER_CENTS_PER_LAYER = usageCents(SEEDREAM_LAYER_COST_USD.small * SEEDREAM_LAYER_VENDOR_TAX)
export const SEEDREAM_LAYER_LARGE_CENTS_PER_LAYER = usageCents(SEEDREAM_LAYER_COST_USD.large * SEEDREAM_LAYER_VENDOR_TAX)
export const SEEDREAM_LAYER_RESERVE_CENTS = 5 * SEEDREAM_LAYER_LARGE_CENTS_PER_LAYER

/** Usage for a split, from each layer's vendor cost before tax (never above the hold). */
export function seedreamLayerCentsForCosts(layerCostsUsd: number[]): number {
  const cents = layerCostsUsd.reduce((sum, cost) => sum + usageCents(cost * SEEDREAM_LAYER_VENDOR_TAX), 0)
  return Math.min(SEEDREAM_LAYER_RESERVE_CENTS, Math.max(1, cents))
}

/** Usage for `layerCount` small layers (estimates; the charge uses the real sizes). */
export function seedreamLayerCents(layerCount: number, size: 'small' | 'large' = 'small'): number {
  const layers = Number.isFinite(layerCount) && layerCount > 0 ? Math.ceil(layerCount) : 1
  return seedreamLayerCentsForCosts(Array.from({ length: layers }, () => SEEDREAM_LAYER_COST_USD[size]))
}

// ── Audio ───────────────────────────────────────────────────────────────────────────────

/** Voiceover, any voice: 2.1¢ per 1,000 characters (about a minute). */
export const VOICEOVER_COST_USD_PER_1000_CHARS = 0.021

/** Floor of 1 cent so a short line is never free. */
export function voiceoverCents(characterCount: number): number {
  const chars = Number.isFinite(characterCount) && characterCount > 0 ? characterCount : 0
  return Math.max(1, usageCents(chars * VOICEOVER_COST_USD_PER_1000_CHARS / 1000))
}

/** Voice clone — priced on value, pinned in SQL (`reserve_voice_clone_credits`). */
export const VOICE_CLONE_CENTS = 75
/** Music — pinned in SQL (`create_music_generation`): 4.3¢ / 8.6¢ × 2.25. */
export const MUSIC_CENTS: Record<'clip' | 'full', number> = { clip: 10, full: 20 }
/** Sound scenes — 1 cent a second (0.3¢ × 2.25 rounded up), min 1. Pinned in SQL. */
export const SOUND_SCENE_CENTS_PER_SECOND = 1

export function soundSceneCents(seconds: number): number {
  return Math.max(1, Math.ceil(seconds) * SOUND_SCENE_CENTS_PER_SECOND)
}

// ── Text / LLM calls charged at exact cost ─────────────────────────────────────────────

/** Video prompt Enhance (Opus, up to 2,000 tokens out + web context): ceiling held, exact cost settled. */
export const VIDEO_ENHANCE_HOLD_COST_USD = 0.12
export const VIDEO_ENHANCE_HOLD_CENTS = usageCents(VIDEO_ENHANCE_HOLD_COST_USD)
/**
 * Power Studio prompt chat: ceiling held per message, exact cost settled. Sized for the worst
 * message the route allows — up to 4,096 output tokens plus an 800-token clip watch on a long
 * conversation — not the typical one (the price list's 1–20¢ cost). Opus-class models are on the
 * top tier. The unused part always comes back.
 */
export const PROMPT_CHAT_HOLD_COST_USD: Record<'standard' | 'top', number> = {
  standard: 0.25,
  top: 0.45,
}

// ── Mission Control tools (the actor pays) ─────────────────────────────────────────────

/** Trend scan: one live search, measured up to 4.3¢. */
export const TREND_SCAN_CENTS = usageCents(0.043)
/** Read a social account: one Apify listing, ~10¢ (ceiling $0.15 enforced by the reader). */
export const READ_SOCIAL_ACCOUNT_CENTS = usageCents(0.1)
/** Read one social post: up to 5¢. */
export const READ_SOCIAL_POST_CENTS = usageCents(0.05)
/** Watch a video: ~15¢. The whole price of an upload or social clip, and of YouTube up to 10 minutes. */
export const WATCH_VIDEO_CENTS = usageCents(0.15)
/**
 * ENG-1953 (Andre, 14 Nov, option A): a YouTube watch costs us about 1.3¢ a minute, so the flat price
 * lost money past ~26 minutes. {@link WATCH_VIDEO_CENTS} covers the first 10 minutes, then each started
 * minute after that adds 3¢ (about 1.3¢ at the usual 2.25× markup). No length cap beyond the watch's own.
 */
export const WATCH_VIDEO_BASE_SECONDS = 10 * 60
export const WATCH_VIDEO_EXTRA_MINUTE_CENTS = 3

/** A YouTube watch's price for its length. An unknown length is the base price (Ken, 18 Nov). */
export function watchVideoCents(durationSeconds: number | null | undefined): number {
  if (typeof durationSeconds !== 'number' || !Number.isFinite(durationSeconds) || durationSeconds <= WATCH_VIDEO_BASE_SECONDS) {
    return WATCH_VIDEO_CENTS
  }
  const extraMinutes = Math.ceil((durationSeconds - WATCH_VIDEO_BASE_SECONDS) / 60)
  return WATCH_VIDEO_CENTS + extraMinutes * WATCH_VIDEO_EXTRA_MINUTE_CENTS
}

/** The most one watch can cost: YouTube at its 2½-hour limit (`MAX_YOUTUBE_SECONDS` in watch-video.ts). */
export const WATCH_VIDEO_MAX_CENTS = watchVideoCents(150 * 60)
/**
 * ENG-1918 — ceiling held before `check_ad` calls the video model. The review may read the file
 * twice, and one watch is priced at $0.15 of vendor cost, so the hold is two of those. The unused
 * part is returned after the call. The charge never goes above the hold.
 */
export const AD_REVIEW_HOLD_COST_USD = 0.3
export const AD_REVIEW_HOLD_CENTS = usageCents(AD_REVIEW_HOLD_COST_USD)
/**
 * ENG-1936 (Andre, 5 Nov: "Yes, ~90¢ per ask") — stills found in a video from chat: up to 6 crisp
 * frames, each a 4 s section at ~6.5¢, plus the shot map (~0.3¢). Missing stills are refunded pro rata.
 */
export const VIDEO_STILLS_CENTS = usageCents(0.4)
/**
 * ENG-1941 (Andre, 6 Nov: "Raise to $1.50 per ask") — stills from "the part where they talk about X":
 * the video's transcript is read and the part found first (~10–30¢ on a long video). $1.50 for 6.
 */
export const VIDEO_STILLS_TOPIC_CENTS = usageCents(2 / 3)
/**
 * ENG-1925 — a watch that fell back to TEXT ONLY (a Facebook post caption, or a YouTube video's
 * captions from Monid): the video itself was never watched. Charged at the full watch price up
 * front like every watch, then the difference is refunded on the same charge ref.
 * Andre, 10 Nov ("Proceed with C: 21¢"): the ~9¢ caption fallback cost (Facebook scraper fees)
 * at the usual markup, so 21¢ is kept and 13¢ of the 34¢ watch is refunded.
 */
export const WATCH_VIDEO_NOT_WATCHED_CENTS = usageCents(0.09)
/** Read an image or attachment: ~0.5¢ of vision. */
export const READ_IMAGE_CENTS = usageCents(0.005)
/** Research a topic, asked for on its own: ~10¢ of search. */
export const RESEARCH_TOPIC_CENTS = usageCents(0.1)

// ── Mission Control pieces (price list; charged from pricing step 5 — help and quotes only) ──

/** Usage of one finished piece, by format. A carousel adds {@link CAROUSEL_SLIDE_CENTS} a slide. */
export const PIECE_CENTS: Record<'text' | 'graphic' | 'carousel' | 'audio' | 'video', number> = {
  text: 54,
  graphic: 68,
  carousel: 65,
  /** + the voiceover rate. */
  audio: 55,
  /** The script; the video and voiceover rates come on top. */
  video: 55,
}
/** ENG-1808 (Andre, 1 Nov) — 23¢, from 16¢: measured costs (ENG-1141) put 7- and 10-slide carousels at 1.8×; 23¢ reaches 2.25× at every size. */
export const CAROUSEL_SLIDE_CENTS = 23
/**
 * ENG-1182 — a reel made in chat (search, watch, choose, make), priced like a video piece: Andre's
 * written OK, 9 Oct. The tool is offered only where CHAT_REELS_ENABLED is on. Refunded in full when
 * no reel comes of it.
 */
export const CHAT_REEL_CENTS = PIECE_CENTS.video

/** ENG-1195 — a roundup is charged per story (Andre, 9 Oct: each story is its own search and watch). */
export function chatReelCents(stories: number): number {
  return CHAT_REEL_CENTS * Math.max(1, Math.floor(stories))
}

/** The most one make_reel call can charge: a roundup of 4 stories (`ROUNDUP_MAX_STORIES`). */
export const CHAT_REEL_MAX_CENTS = chatReelCents(4)
/**
 * ENG-1269 (V5) — a style-matched video (ENG-1264) is charged per VIDEO page: a reel is one, a carousel
 * one per page that shows a clip (its cover included); photo and text pages are free. Andre's written
 * OK, 13 Oct. Held for the most video pages it could have when the tool starts, settled down once to
 * the pages it ends with.
 */
export const STYLED_VIDEO_PAGE_CENTS = PIECE_CENTS.video
/** The most video pages one styled video can have: an Instagram carousel holds 10 items. */
export const STYLED_VIDEO_MAX_VIDEO_PAGES = 10
export function styledVideoCents(videoPages: number): number {
  return STYLED_VIDEO_PAGE_CENTS * Math.min(STYLED_VIDEO_MAX_VIDEO_PAGES, Math.max(1, Math.floor(videoPages)))
}
export const STYLED_VIDEO_MAX_CENTS = styledVideoCents(STYLED_VIDEO_MAX_VIDEO_PAGES)
/** A chat message or scheduled agent run: exact cost × 2.25, about this much typically. */
export const CHAT_MESSAGE_TYPICAL_CENTS = 22
/**
 * Morning editorial run including its two trend scans: 88¢, the measured median of 40 production
 * runs, 8–14 Oct (ENG-1141; Andre, 15 Oct). Busy watch-list workspaces run up to $1.37.
 */
export const MORNING_RUN_CENTS = usageCents(0.88)
/** ENG-1144 — a morning video reel (repost and trim a clip): up to 1.6¢ measured. */
export const REEL_CENTS = usageCents(0.016)
/** ENG-1144 — brand research or a brand-kit re-run: up to 50¢ (its built-in cap). The first is free. */
export const BRAND_RESEARCH_CENTS = usageCents(0.5)
/** ENG-1144 — the most one piece can use: a 20-slide carousel (an audio piece tops out lower). The tool quote. */
export const PIECE_MAX_QUOTE_CENTS = PIECE_CENTS.carousel + 20 * CAROUSEL_SLIDE_CENTS

/**
 * ENG-1541 — a Make-it-mine round of five style sets (Andre, 22 Oct 2026).
 *
 * Prototype vendor cost, about $1.15: planning 35¢, twenty Flare slides 67¢, checks 9¢, reading
 * the reference 5¢. Those parts sum to $1.16. Usage is that cost × {@link USAGE_MARKUP}, rounded
 * up, about $2.60. A redo of one set is about 20¢ of vendor cost, $0.45 of usage. The figures
 * here are the hold. The charge settles to the exact cost × 2.25 afterwards.
 */
export const STYLE_SET_ROUND_SIZE = 5
/** Carousel rounds per brand per week. A redo of one set does not count. */
export const STYLE_ROUNDS_PER_BRAND_PER_WEEK = 3
/**
 * ENG-1759 — reel rounds have their own safety ceiling and no longer share the 3 above (Andre,
 * 28 Oct). The price is the real brake; 10 only stops a runaway loop (each round reads its
 * examples through Apify and holds a server for minutes).
 */
export const REEL_ROUNDS_PER_BRAND_PER_WEEK = 10
export type StyleRoundKind = 'image_carousel' | 'reel'
export function styleRoundsPerWeek(kind: StyleRoundKind): number {
  return kind === 'reel' ? REEL_ROUNDS_PER_BRAND_PER_WEEK : STYLE_ROUNDS_PER_BRAND_PER_WEEK
}
export const STYLE_ROUND_COST_USD = {
  planning: 0.35,
  flareSlides: 0.67,
  checks: 0.09,
  referenceRead: 0.05,
} as const
export const STYLE_ROUND_COST_TOTAL_USD =
  STYLE_ROUND_COST_USD.planning
  + STYLE_ROUND_COST_USD.flareSlides
  + STYLE_ROUND_COST_USD.checks
  + STYLE_ROUND_COST_USD.referenceRead
/** About $0.20 of vendor cost to paint one set again. */
export const STYLE_REDO_COST_USD = 0.20

/** Usage held for one set in a fresh round, before that set is painted. */
export function styleSetHoldCents(): number {
  return usageCents(STYLE_ROUND_COST_TOTAL_USD / STYLE_SET_ROUND_SIZE)
}

/** Usage held for a redo of one set. */
export function styleRedoHoldCents(): number {
  return usageCents(STYLE_REDO_COST_USD)
}

/** Five set-holds. A few cents above the round's own usageCents because each hold rounds up. */
export function styleRoundHoldCents(): number {
  return styleSetHoldCents() * STYLE_SET_ROUND_SIZE
}
