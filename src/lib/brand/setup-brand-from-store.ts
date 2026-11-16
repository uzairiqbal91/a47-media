import type { SupabaseClient } from '@supabase/supabase-js'
import {
  mergeWebsiteIntoIdentity,
  visualIdentityFromWebsite,
} from '@/lib/ingest/visual-identity-from-website'
import { extractWebsiteBrand, type WebsiteBrandSignal } from '@/lib/ingest/website'
import type { VisualIdentity } from '@/lib/ingest/visual-identity'
import { contrastRatio, READABLE_CONTRAST } from '@/lib/brand/text-contrast'
import { httpLogoUrl, loadPersonalBrand, type PersonalBrand } from '@/lib/brand/load-personal-brand'
import { BRAND_NEEDED, BRAND_NEEDED_TEXT } from '@/lib/workspace/brand-launch'
import {
  brandColorsFromHexes,
  resolvePersonalBrandKit,
  savePersonalBrandFields,
} from '@/lib/brand/personal-brand-kit'

export type StoreBrandSetup =
  | { ok: true; brand: PersonalBrand }
  | { ok: false; error: string }

/**
 * Shared with ENG-1843. Reads one store page and writes colours, logo and fonts
 * onto the caller's own brand kit. Does not invent a written voice from the page.
 */
export async function setupPersonalBrandFromStore(
  service: SupabaseClient,
  userId: string,
  storeUrl: string,
): Promise<StoreBrandSetup> {
  let parsed: URL
  try {
    parsed = new URL(storeUrl)
  } catch {
    return { ok: false, error: 'The store link must be an http or https URL.' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'The store link must be an http or https URL.' }
  }

  let signal: WebsiteBrandSignal
  try {
    signal = await extractWebsiteBrand(parsed.toString())
  } catch (error) {
    console.error(
      '[setupPersonalBrandFromStore] page could not be read',
      error instanceof Error ? error.message : 'unknown',
    )
    return { ok: false, error: 'The store page could not be read.' }
  }

  const current = await resolvePersonalBrandKit(service, userId, 'visual_identity')
  const look = websiteLookPatch(current.kit?.visual_identity, signal)
  if (!look) {
    return { ok: false, error: 'That store page did not include colours, a logo, or fonts.' }
  }
  const saved = await savePersonalBrandFields(service, userId, look)
  if (!saved.ok) {
    if (saved.reason === BRAND_NEEDED) return { ok: false, error: BRAND_NEEDED_TEXT }
    console.error('[setupPersonalBrandFromStore] save failed', saved.reason)
    return { ok: false, error: 'The brand could not be saved.' }
  }

  return { ok: true, brand: await loadPersonalBrand(service, userId) }
}

/**
 * The brand-kit fields a website read sets: colours, logo and the derived visual identity (with the
 * raw `website_signal`). Null when the page had no colours, logo or fonts. Shared by the store-link
 * setup and the chat voice setup (ENG-2106), so both write a page's look the same way.
 */
const DARK_TEXT = '#111111'
const LIGHT_TEXT = '#ffffff'

function rgb(hex: string): number[] {
  return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
}

/**
 * ENG-2114: a site's colours can come out as near-white text on a near-white background (allbirds.com:
 * #e8e8e8 on #e3e3e3). When text and background contrast less than WCAG's 4.5, the text becomes dark or
 * light, whichever reads better on that background. Everything else is kept.
 */
export function withReadableText<T extends { text: string; background: string }>(colors: T): T {
  const background = rgb(colors.background)
  if (contrastRatio(rgb(colors.text), background) >= READABLE_CONTRAST) return colors
  const dark = contrastRatio(rgb(DARK_TEXT), background)
  const light = contrastRatio(rgb(LIGHT_TEXT), background)
  return { ...colors, text: dark >= light ? DARK_TEXT : LIGHT_TEXT }
}

export function websiteLookPatch(
  existingVisualIdentity: unknown,
  signal: WebsiteBrandSignal,
): { colors?: ReturnType<typeof brandColorsFromHexes>; avatar_url?: string; visual_identity: Record<string, unknown> } | null {
  const persisted = persistedWebsiteSignal(signal)
  const logoUrl = persisted.logoUrl
  if (persisted.colors.length === 0 && !logoUrl && persisted.fonts.length === 0) return null
  const derived = mergeWebsiteIntoIdentity(asPartialIdentity(existingVisualIdentity), visualIdentityFromWebsite(persisted))
  return {
    ...(persisted.colors.length > 0 ? { colors: withReadableText(brandColorsFromHexes(persisted.colors)) } : {}),
    ...(logoUrl ? { avatar_url: logoUrl } : {}),
    visual_identity: { ...derived, website_signal: persisted },
  }
}

function persistedWebsiteSignal(signal: WebsiteBrandSignal): WebsiteBrandSignal {
  const tokens: Record<string, string> = {}
  for (const [key, value] of Object.entries(signal.tokens ?? {})) {
    if (typeof value === 'string') tokens[key] = value
  }
  return {
    url: signal.url,
    title: signal.title,
    description: signal.description,
    colors: signal.colors.filter((color) => /^#[0-9a-f]{6}$/i.test(color)).slice(0, 8),
    fonts: signal.fonts.map((font) => font.trim()).filter(Boolean).slice(0, 6),
    logoUrl: httpLogoUrl(signal.logoUrl),
    tokens,
    extracted_at: signal.extracted_at,
  }
}

function asPartialIdentity(value: unknown): Partial<VisualIdentity> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Partial<VisualIdentity>
    : null
}
