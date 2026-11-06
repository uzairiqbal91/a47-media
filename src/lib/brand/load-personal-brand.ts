import type { SupabaseClient } from '@supabase/supabase-js'
import { loadAdReviewBrand } from '@/lib/ads/ad-review-brand'
import { resolvePersonalBrandKit } from '@/lib/brand/personal-brand-kit'
import { DEFAULT_BRAND_COLORS, type BrandColors } from '@/types/brand-kit'

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const COLOR_KEYS = ['primary', 'secondary', 'accent', 'background', 'text'] as const satisfies readonly (keyof BrandColors)[]

/**
 * The caller's own brand, for `my_brand` and for ad tools such as `make_ad`.
 * This is the only lookup. It never reads a kit by a caller-supplied id.
 */
export type PersonalBrand = {
  saved: boolean
  colors: BrandColors | null
  logoUrl: string | null
  fonts: string[]
  voice: string | null
  chosenStyle: string | null
  chosenStyleId: string | null
}

export function httpLogoUrl(candidate: unknown): string | null {
  if (typeof candidate !== 'string' || candidate.trim().length === 0) return null
  try {
    const parsed = new URL(candidate.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.toString()
  } catch {
    return null
  }
}

/** Keeps a style the brief already named. Otherwise uses the brand's chosen reel style. */
export function applyBrandToAdBrief<T extends { styleSetId?: string }>(brief: T, brand: PersonalBrand): T {
  if (brief.styleSetId || !brand.chosenStyleId) return brief
  return { ...brief, styleSetId: brand.chosenStyleId }
}

export async function loadPersonalBrand(
  service: SupabaseClient,
  userId: string,
): Promise<PersonalBrand> {
  const resolved = await resolvePersonalBrandKit(
    service,
    userId,
    'id, colors, guidelines, avatar_url, visual_identity',
  )
  const kit = resolved.kit
  if (!kit) {
    return {
      saved: false,
      colors: null,
      logoUrl: null,
      fonts: [],
      voice: null,
      chosenStyle: null,
      chosenStyleId: null,
    }
  }

  const visual = asRecord(kit.visual_identity)
  const signal = asRecord(visual.website_signal)
  let fonts = uniqueFonts(stringList(signal.fonts))
  let chosenStyle = textOrNull(visual.style_reference_set_name)
  if (resolved.workspaceId) {
    try {
      const review = await loadAdReviewBrand(service, resolved.workspaceId)
      const saved = uniqueFonts([review.fonts.heading, review.fonts.body].filter((font): font is string => typeof font === 'string'))
      if (saved.length > 0) fonts = saved
      if (review.lookName) chosenStyle = review.lookName
    } catch (error) {
      console.warn(
        '[loadPersonalBrand] saved look could not be read',
        error instanceof Error ? error.message : 'unknown',
      )
    }
  }

  return {
    saved: true,
    colors: colorsOf(kit.colors),
    logoUrl: httpLogoUrl(kit.avatar_url) ?? httpLogoUrl(signal.logoUrl),
    fonts,
    voice: textOrNull(kit.guidelines),
    chosenStyle,
    chosenStyleId: uuidOrNull(visual.style_reference_set_id),
  }
}

export function colorsOf(value: unknown): BrandColors {
  const row = asRecord(value)
  const colors: BrandColors = { ...DEFAULT_BRAND_COLORS }
  for (const key of COLOR_KEYS) {
    const hex = row[key]
    if (typeof hex === 'string' && HEX_COLOR.test(hex)) colors[key] = hex
  }
  return colors
}

function uniqueFonts(fonts: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const font of fonts) {
    const trimmed = font.trim()
    const key = trimmed.toLowerCase()
    if (!trimmed || seen.has(key)) continue
    seen.add(key)
    out.push(trimmed)
    if (out.length === 6) break
  }
  return out
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string')
}

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function uuidOrNull(value: unknown): string | null {
  return typeof value === 'string' && UUID.test(value) ? value : null
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}
