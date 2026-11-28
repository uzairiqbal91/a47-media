/**
 * ENG-1141 — the one rate table: what each vendor charges us per unit, and the tax it adds.
 *
 * Every figure a cost row records INCLUDES tax: BytePlus adds 7.9%, Alibaba (DashScope), Google
 * (Gemini) and fal add 8%. OpenRouter is not here — its calls carry OpenRouter's own returned cost,
 * already final. Everyone else (Higgsfield, Tavily, ILMU, Kling direct) is charged at list price.
 *
 * Where a vendor reports usage (Seedance tokens) the cost is computed from it with the rates the
 * credit maths already uses (`ai-video-models.ts`, `seedance-2-5-pricing.ts`, `seedance-face-route.ts`,
 * `seedream-layer-pricing.ts`) — imported, never copied. Everything else is price × quantity from the
 * price list (7 Oct 2026). That list's "Our cost" column already includes tax, so those rates are
 * written as `ourCost / tax`: the recorded figure then reproduces the list exactly.
 */
import {
  BYTEPLUS_TAX_MULTIPLIER,
  SEEDANCE_WITH_VIDEO_PROVIDER_USD_PER_COMBINED_SECOND,
  WAN3_PROVIDER_USD_PER_COMBINED_SECOND,
  seedance2ProviderUsdFromTokens,
} from '@/lib/ai/ai-video-models'
import {
  isSeedance25Model,
  seedance25BillableResolution,
  seedance25ProviderUsd,
  type Seedance25InputTier,
} from '@/lib/ai/seedance-2-5-pricing'
import { SEEDANCE_25_FLASH_PROVIDER_USD_PER_MILLION_TOKENS, SEEDANCE_TOKENS_PER_SECOND } from '@/lib/usage/prices'
import { falSeedanceProviderUsd } from '@/lib/ai/seedance-face-route'
import { priceSeedreamLayerBundle } from '@/lib/ai/seedream-layer-pricing'

export { BYTEPLUS_TAX_MULTIPLIER }

/** Alibaba Cloud (DashScope), Google (Gemini, Lyria) and fal each add 8% on their invoices. */
export const ALIBABA_TAX_MULTIPLIER = 1.08
export const GOOGLE_TAX_MULTIPLIER = 1.08
export const FAL_TAX_MULTIPLIER = 1.08

export type CostVendor =
  | 'byteplus'
  | 'dashscope'
  | 'google'
  | 'fal'
  | 'kling'
  | 'higgsfield'
  | 'tavily'
  | 'ilmu'

export const TAX_MULTIPLIER: Record<CostVendor, number> = {
  byteplus: BYTEPLUS_TAX_MULTIPLIER,
  dashscope: ALIBABA_TAX_MULTIPLIER,
  google: GOOGLE_TAX_MULTIPLIER,
  fal: FAL_TAX_MULTIPLIER,
  kling: 1,
  higgsfield: 1,
  tavily: 1,
  ilmu: 1,
}

/** One priced amount: the USD including tax, and whether it came from the vendor's own usage. */
export interface PricedCost {
  costUsd: number
  basis: 'reported' | 'rate_table'
}

/** Pre-tax USD → recorded USD, rounded to the ledger's six decimals. */
export function withTax(vendor: CostVendor, preTaxUsd: number): number {
  return Number((preTaxUsd * TAX_MULTIPLIER[vendor]).toFixed(6))
}

const listFromOurCost = (ourCostUsd: number, tax: number) => ourCostUsd / tax

// ─── Video, USD per second before tax ───────────────────────────────────────────────────────────

type PerSecond = Partial<Record<string, number>>

/** Seedance on BytePlus WITHOUT a reference clip, when the job's tokens could not be read. */
const SEEDANCE_PER_SECOND: Record<string, PerSecond> = {
  'seedance-2-5': {
    '480p': listFromOurCost(0.112, BYTEPLUS_TAX_MULTIPLIER),
    '720p': listFromOurCost(0.249, BYTEPLUS_TAX_MULTIPLIER),
    '1080p': listFromOurCost(0.614, BYTEPLUS_TAX_MULTIPLIER),
  },
  'seedance-2-0': {
    '720p': listFromOurCost(0.163, BYTEPLUS_TAX_MULTIPLIER),
    '1080p': listFromOurCost(0.404, BYTEPLUS_TAX_MULTIPLIER),
    '4k': listFromOurCost(0.839, BYTEPLUS_TAX_MULTIPLIER),
  },
}

/** Seedance 2.5 with a reference clip, per combined (clip + new) second. */
const SEEDANCE_25_WITH_VIDEO_PER_SECOND: PerSecond = {
  '720p': listFromOurCost(0.149, BYTEPLUS_TAX_MULTIPLIER),
  '1080p': listFromOurCost(0.367, BYTEPLUS_TAX_MULTIPLIER),
}

/** ENG-2134: Seedance 2.5 Flash per second before tax, from its token rate (480p / 720p only). */
const flashPerSecond = (resolution: '480p' | '720p', tier: Seedance25InputTier) =>
  SEEDANCE_TOKENS_PER_SECOND[resolution] * SEEDANCE_25_FLASH_PROVIDER_USD_PER_MILLION_TOKENS[resolution][tier] / 1_000_000
const SEEDANCE_25_FLASH_PER_SECOND: PerSecond = {
  '480p': flashPerSecond('480p', 'without-reference-video'),
  '720p': flashPerSecond('720p', 'without-reference-video'),
}
const SEEDANCE_25_FLASH_WITH_VIDEO_PER_SECOND: PerSecond = {
  '480p': flashPerSecond('480p', 'with-reference-video'),
  '720p': flashPerSecond('720p', 'with-reference-video'),
}

/**
 * Kling 3.0 / Omni on fal (and Kling direct, which has no published rate of its own). Kling's voice
 * control tier is not offered by any of our paths, so it has no row.
 */
const KLING_PER_SECOND: Record<string, Record<string, { silent: number; sound: number }>> = {
  'kling-3-0': {
    '720p': { silent: listFromOurCost(0.091, FAL_TAX_MULTIPLIER), sound: listFromOurCost(0.136, FAL_TAX_MULTIPLIER) },
    '1080p': { silent: listFromOurCost(0.121, FAL_TAX_MULTIPLIER), sound: listFromOurCost(0.181, FAL_TAX_MULTIPLIER) },
    '4k': { silent: listFromOurCost(0.454, FAL_TAX_MULTIPLIER), sound: listFromOurCost(0.454, FAL_TAX_MULTIPLIER) },
  },
  'kling-3-0-omni': {
    '720p': { silent: listFromOurCost(0.091, FAL_TAX_MULTIPLIER), sound: listFromOurCost(0.136, FAL_TAX_MULTIPLIER) },
    '1080p': { silent: listFromOurCost(0.121, FAL_TAX_MULTIPLIER), sound: listFromOurCost(0.181, FAL_TAX_MULTIPLIER) },
    '4k': { silent: listFromOurCost(0.454, FAL_TAX_MULTIPLIER), sound: listFromOurCost(0.454, FAL_TAX_MULTIPLIER) },
  },
  'kling-3-0-turbo': {
    '720p': { silent: listFromOurCost(0.121, FAL_TAX_MULTIPLIER), sound: listFromOurCost(0.121, FAL_TAX_MULTIPLIER) },
    '1080p': { silent: listFromOurCost(0.151, FAL_TAX_MULTIPLIER), sound: listFromOurCost(0.151, FAL_TAX_MULTIPLIER) },
  },
  'kling-3-0-motion': {
    '720p': { silent: listFromOurCost(0.136, FAL_TAX_MULTIPLIER), sound: listFromOurCost(0.136, FAL_TAX_MULTIPLIER) },
    '1080p': { silent: listFromOurCost(0.181, FAL_TAX_MULTIPLIER), sound: listFromOurCost(0.181, FAL_TAX_MULTIPLIER) },
  },
}

const HAPPYHORSE_11_PER_SECOND: PerSecond = {
  '720p': listFromOurCost(0.151, ALIBABA_TAX_MULTIPLIER),
  '1080p': listFromOurCost(0.194, ALIBABA_TAX_MULTIPLIER),
}

/**
 * MiniMax H3 Max on fal (ENG-1390): fal lists $0.05 / $0.08 / $0.16 a second at 480p / 768p /
 * 1080p for text, image, and reference. The 35% sale on text and image (through 31 Oct 2026) is
 * not in this rate, nor are reference tokens over 4,096.
 */
const MINIMAX_H3_MAX_PER_SECOND: PerSecond = {
  '480p': listFromOurCost(0.054, FAL_TAX_MULTIPLIER),
  '768p': listFromOurCost(0.0864, FAL_TAX_MULTIPLIER),
  '1080p': listFromOurCost(0.1728, FAL_TAX_MULTIPLIER),
}

/** Omni 1.2 Flash (ENG-2361): $12 per 1M video tokens at 5,792 a second of 720p. */
const GEMINI_OMNI_FLASH_PER_SECOND: PerSecond = { '720p': 0.0695 }

/** Genjutsu (Higgsfield), per SOURCE second. Higgsfield adds no tax. */
const GENJUTSU_PER_SOURCE_SECOND: PerSecond = { '480p': 0.318, '720p': 0.681, '1080p': 1.63 }
/** Genjutsu Light: $0.05 / $0.10 / $0.20 per output + input second, so twice that per source second. */
const GENJUTSU_LIGHT_PER_SOURCE_SECOND: PerSecond = { '480p': 0.10, '720p': 0.20, '1080p': 0.40 }

/** Seedance on Higgsfield when our BytePlus face slots are full. */
const HIGGSFIELD_SEEDANCE_PER_SECOND: PerSecond = { '720p': 0.499, '1080p': 1.23 }

export interface VideoCostInput {
  /** `ai_video_generations.provider` — where the job actually ran. */
  provider: string
  model: string
  resolution: string
  outputSeconds: number
  /** A reference clip's seconds, when the job carried one. */
  inputSeconds?: number
  sound?: boolean
  /** BytePlus Seedance usage: completion tokens (2.0) or total tokens (2.5). */
  tokens?: number
  /** Seedance 2.5's stored billing tier. */
  seedance25Tier?: Seedance25InputTier
}

/** The cost vendor a video row's `provider` is billed by. */
export function videoVendor(provider: string): CostVendor | null {
  switch (provider) {
    case 'byteplus': return 'byteplus'
    case 'dashscope': return 'dashscope'
    case 'google': return 'google'
    case 'fal': return 'fal'
    case 'kling': return 'kling'
    case 'higgsfield': return 'higgsfield'
    default: return null
  }
}

/**
 * One finished video's cost, tax included. Null when no rate exists for this model and resolution:
 * a guessed figure would read as a real one, so nothing is recorded and the caller logs it.
 */
export function priceVideo(input: VideoCostInput): PricedCost | null {
  const vendor = videoVendor(input.provider)
  if (!vendor) return null
  const res = input.resolution.toLowerCase()
  const out = Math.max(0, input.outputSeconds)
  const clip = Math.max(0, input.inputSeconds ?? 0)
  const combined = out + clip
  const priced = (preTaxUsd: number | null | undefined, basis: PricedCost['basis'] = 'rate_table'): PricedCost | null =>
    typeof preTaxUsd === 'number' && Number.isFinite(preTaxUsd) && preTaxUsd >= 0
      ? { costUsd: withTax(vendor, preTaxUsd), basis }
      : null

  if (vendor === 'byteplus') {
    if (input.tokens && input.tokens > 0) {
      const fromTokens = isSeedance25Model(input.model)
        ? seedance25ProviderUsd(input.tokens, input.seedance25Tier ?? (clip > 0 ? 'with-reference-video' : 'without-reference-video'), seedance25BillableResolution(res), input.model)
        : seedance2ProviderUsdFromTokens(input.model, res, input.tokens, clip > 0)
      const reported = priced(fromTokens, 'reported')
      if (reported) return reported
    }
    if (clip > 0) {
      const perSecond = input.model === 'seedance-2-5-flash'
        ? SEEDANCE_25_FLASH_WITH_VIDEO_PER_SECOND[res]
        : input.model === 'seedance-2-5'
        ? SEEDANCE_25_WITH_VIDEO_PER_SECOND[res]
        : SEEDANCE_WITH_VIDEO_PROVIDER_USD_PER_COMBINED_SECOND[input.model as keyof typeof SEEDANCE_WITH_VIDEO_PROVIDER_USD_PER_COMBINED_SECOND]?.[res]
      return perSecond === undefined ? null : priced(perSecond * combined)
    }
    const perSecond = input.model === 'seedance-2-5-flash' ? SEEDANCE_25_FLASH_PER_SECOND[res] : SEEDANCE_PER_SECOND[input.model]?.[res]
    return perSecond === undefined ? null : priced(perSecond * out)
  }

  if (vendor === 'fal' && input.model.startsWith('seedance')) return priced(falSeedanceProviderUsd(input.model, out, res))
  if (vendor === 'fal' && input.model.startsWith('minimax-h3')) {
    const perSecond = MINIMAX_H3_MAX_PER_SECOND[res]
    return perSecond === undefined ? null : priced(perSecond * out)
  }
  if (vendor === 'higgsfield') {
    if (input.model.startsWith('genjutsu')) {
      const table = input.model.startsWith('genjutsu-light') ? GENJUTSU_LIGHT_PER_SOURCE_SECOND : GENJUTSU_PER_SOURCE_SECOND
      const perSecond = table[res]
      return perSecond === undefined ? null : priced(perSecond * (clip > 0 ? clip : out))
    }
    const perSecond = HIGGSFIELD_SEEDANCE_PER_SECOND[res]
    return perSecond === undefined ? null : priced(perSecond * out)
  }

  if (vendor === 'fal' || vendor === 'kling') {
    const rates = KLING_PER_SECOND[input.model]?.[res]
    if (!rates) return null
    return priced((input.sound ? rates.sound : rates.silent) * out)
  }

  if (vendor === 'dashscope') {
    if (input.model.startsWith('wan3.0')) {
      const perSecond = WAN3_PROVIDER_USD_PER_COMBINED_SECOND[res]
      return perSecond === undefined ? null : priced(perSecond * combined)
    }
    if (input.model.startsWith('happyhorse-1.1')) {
      const perSecond = HAPPYHORSE_11_PER_SECOND[res]
      return perSecond === undefined ? null : priced(perSecond * combined)
    }
    return null
  }

  // Google's one video model; a moderation fallback keeps the row's original model id.
  if (vendor === 'google') {
    const perSecond = GEMINI_OMNI_FLASH_PER_SECOND[res] ?? GEMINI_OMNI_FLASH_PER_SECOND['720p']
    return priced((perSecond ?? 0) * out)
  }
  return null
}

// ─── Images ───────────────────────────────────────────────────────────────────────────────────

/** USD per image before tax. */
export const IMAGE_RATES = {
  seedream: listFromOurCost(0.038, BYTEPLUS_TAX_MULTIPLIER),
  seedreamPro: listFromOurCost(0.1, BYTEPLUS_TAX_MULTIPLIER),
  // ENG-2140 — BytePlus list price for a 2K Seedream 5.5 image, before tax (1.5K and below is $0.020).
  seedream55: 0.035,
  seedreamEdit: listFromOurCost(0.097, BYTEPLUS_TAX_MULTIPLIER),
  nanoBananaPro: listFromOurCost(0.161, GOOGLE_TAX_MULTIPLIER),
  nanoBananaFlash: listFromOurCost(0.072, GOOGLE_TAX_MULTIPLIER),
  // ENG-2445 — a 2K Nano Banana Flash image: Google lists $0.101 against $0.067 at 1K, scaled the same way.
  nanoBananaFlash2K: listFromOurCost(0.1085, GOOGLE_TAX_MULTIPLIER),
} as const

export function priceImages(
  vendor: 'byteplus' | 'google',
  rate: keyof typeof IMAGE_RATES,
  images = 1,
): PricedCost {
  return { costUsd: withTax(vendor, IMAGE_RATES[rate] * images), basis: 'rate_table' }
}

/** A Seedream layer split, priced per returned asset by the existing layer price. */
export function priceSeedreamLayers(sizes: string[]): PricedCost | null {
  try {
    return { costUsd: withTax('byteplus', priceSeedreamLayerBundle(sizes).providerCostUsd), basis: 'rate_table' }
  } catch {
    return null
  }
}

// ─── Audio ────────────────────────────────────────────────────────────────────────────────────

/** Voiceover, USD per 1,000 characters before tax (Qwen TTS on DashScope; ILMU at the same list price). */
export const VOICE_PER_1K_CHARS = {
  dashscope: listFromOurCost(0.021, ALIBABA_TAX_MULTIPLIER),
  ilmu: 0.021,
} as const

export function priceVoiceover(vendor: 'dashscope' | 'ilmu', characters: number): PricedCost {
  return { costUsd: withTax(vendor, (Math.max(0, characters) / 1000) * VOICE_PER_1K_CHARS[vendor]), basis: 'rate_table' }
}

/** Voice clone enrollment: "under 1¢" a voice on the price list, recorded at 1¢. */
export const VOICE_CLONE_USD = listFromOurCost(0.01, ALIBABA_TAX_MULTIPLIER)

/** Lyria, per generated piece, before tax. */
export const MUSIC_RATES = {
  'lyria-3-clip-preview': listFromOurCost(0.043, GOOGLE_TAX_MULTIPLIER),
  'lyria-3.5': listFromOurCost(0.086, GOOGLE_TAX_MULTIPLIER),
} as const

/** Seed Audio sound scene (BytePlus), per second before tax. */
export const SOUND_SCENE_PER_SECOND = listFromOurCost(0.003, BYTEPLUS_TAX_MULTIPLIER)

// ─── Search ───────────────────────────────────────────────────────────────────────────────────

/** Tavily: every search is `search_depth: 'advanced'` = 2 credits at $0.008. No tax. */
export const TAVILY_ADVANCED_SEARCH_USD = 0.016
