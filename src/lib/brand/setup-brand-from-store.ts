/**
 * A website's look as brand-kit fields (`websiteLookPatch`), used by the chat voice setup (ENG-2106).
 *
 * ENG-2145: the staff tool `setup_brand_from_store`, which wrote this onto the caller's OWN brand kit,
 * is retired (Andre, 18 Nov). A brand's look is set with `my_brand` and a workspaceId; its voice, with
 * `set_up_brand_voice` and a link.
 */
import {
  mergeWebsiteIntoIdentity,
  visualIdentityFromWebsite,
} from '@/lib/ingest/visual-identity-from-website'
import type { WebsiteBrandSignal } from '@/lib/ingest/website'
import type { VisualIdentity } from '@/lib/ingest/visual-identity'
import { contrastRatio, READABLE_CONTRAST } from '@/lib/brand/text-contrast'
import { httpLogoUrl } from '@/lib/brand/load-personal-brand'
import { brandColorsFromHexes } from '@/lib/brand/personal-brand-kit'

/**
 * The brand-kit fields a website read sets: colours, logo and the derived visual identity (with the
 * raw `website_signal`). Null when the page had no colours, logo or fonts.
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
