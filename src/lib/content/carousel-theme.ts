import type { BrandIdentity } from '@/lib/brand/brand-identity'
import { extractFontsFromText } from '@/lib/brand/known-fonts'
import type { CarouselRenderTheme } from '@/lib/content/carousel-render-contract'
import {
  colorContrastRatio,
  detectedBrandColorRoles,
  isBrandHex,
  type BrandColorOverrides,
  type BrandColorSource,
} from '@/lib/brand/brand-color-overrides'

function validHex(value: unknown): value is string {
  return isBrandHex(value)
}

function firstValid(values: unknown[]): string | undefined {
  return values.find(validHex) as string | undefined
}

function websiteSignalPalette(identity: BrandIdentity): string[] {
  const signal = identity.visualIdentity?.website_signal
  if (!signal || typeof signal !== 'object' || !Array.isArray(signal.colors)) return []
  return Array.from(new Set(signal.colors.filter(validHex).map((color) => color.toLowerCase())))
}

function rgb(hex: string): { r: number; g: number; b: number } {
  const value = Number.parseInt(hex.slice(1), 16)
  return { r: value >> 16, g: (value >> 8) & 255, b: value & 255 }
}

function luminance(hex: string): number {
  const { r, g, b } = rgb(hex)
  const channel = (value: number) => {
    const normalized = value / 255
    return normalized <= 0.03928
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function visualFont(identity: BrandIdentity, key: 'heading' | 'body'): string | undefined {
  const visual = identity.visualIdentity as Record<string, unknown> | null
  const typography = visual?.typography as Record<string, unknown> | undefined
  if (typography && typeof typography === 'object') {
    const direct = typography[key]
    if (typeof direct === 'string' && direct.trim()) return direct.trim()
    const named = typography[`${key}_font`]
    if (typeof named === 'string' && named.trim()) return named.trim()
  }

  // The stored VisualIdentity schema currently describes typography as a sentence, not a font
  // object. Map that description onto deterministic, installed-safe CSS stacks instead of silently
  // dropping it and defaulting every selected Instagram style to plain Arial.
  const description = typeof visual?.typography === 'string'
    ? visual.typography.toLowerCase()
    : ''
  if (!description) return undefined
  const namedFont = extractFontsFromText(
    typeof visual?.typography === 'string' ? visual.typography : '',
  )[0]
  if (namedFont) return `${namedFont}, sans-serif`
  if (description.includes('serif') && !description.includes('sans-serif')) {
    return 'Georgia, Times New Roman, serif'
  }
  if (
    key === 'heading' &&
    (description.includes('bold') || description.includes('heavy') || description.includes('condensed'))
  ) {
    return 'Arial Black, Impact, Arial, Helvetica, sans-serif'
  }
  return 'Arial, Helvetica, sans-serif'
}

export function resolveCarouselTheme(identity: BrandIdentity): CarouselRenderTheme {
  const hasOperatorStyle =
    Array.isArray(identity.visualIdentity?.style_reference_asset_ids) &&
    identity.visualIdentity.style_reference_asset_ids.length > 0
  const imagePalette = identity.palette.filter(validHex).map((color) => color.toLowerCase())
  const websitePalette = websiteSignalPalette(identity)
  // Website CSS is corroborating/fallback evidence. It must not silently replace a role from the
  // operator-selected image palette; the profile records the 80/20 provenance separately.
  const palette = imagePalette.length > 0 ? imagePalette : websitePalette
  const hasImagePalette = Boolean(identity.visualIdentity) && imagePalette.length > 0
  const hasWebsitePalette = websitePalette.length > 0
  const hasDetectedPalette = hasImagePalette || hasWebsitePalette
  const detected = detectedBrandColorRoles(palette)
  const evidenceSource: BrandColorSource = hasOperatorStyle
    ? 'selected_style'
    : hasImagePalette
      ? 'detected'
      : hasWebsitePalette
        ? 'website'
      : 'default'

  const background = hasDetectedPalette
    ? detected.background
    : firstValid([identity.colors?.background]) ?? detected.background
  const foreground = hasDetectedPalette
    ? detected.text
    : firstValid([identity.colors?.foreground, identity.colors?.text]) ?? '#ffffff'
  const surface = hasDetectedPalette
    ? detected.secondary
    : firstValid([identity.colors?.surface, identity.colors?.secondary, palette[0]]) ?? detected.secondary
  const accent = hasDetectedPalette
    ? detected.accent
    : firstValid([identity.colors?.accent, identity.colors?.primary]) ?? detected.accent
  const legacyOrDefault = (value: unknown): BrandColorSource => validHex(value) ? 'legacy' : 'default'

  return applyManualColorOverrides({
    background,
    surface,
    foreground,
    muted: firstValid([identity.colors?.muted, identity.colors?.secondary_text]) ??
      (luminance(foreground) > 0.5 ? '#a1a1aa' : '#52525b'),
    accent,
    colorProvenance: {
      primary: hasDetectedPalette ? evidenceSource : legacyOrDefault(identity.colors?.primary),
      secondary: hasDetectedPalette
        ? evidenceSource
        : validHex(identity.colors?.secondary ?? identity.colors?.surface)
          ? 'legacy'
          : palette.length > 0
            ? 'detected'
            : 'default',
      accent: hasDetectedPalette ? evidenceSource : legacyOrDefault(identity.colors?.accent ?? identity.colors?.primary),
      background: hasDetectedPalette ? evidenceSource : legacyOrDefault(identity.colors?.background),
      text: hasDetectedPalette ? evidenceSource : legacyOrDefault(identity.colors?.foreground ?? identity.colors?.text),
    },
    headingFont: visualFont(identity, 'heading') ?? 'Arial, Helvetica, sans-serif',
    bodyFont: visualFont(identity, 'body') ?? 'Arial, Helvetica, sans-serif',
    brandName: identity.name.trim() || 'A47',
  }, identity.colorOverrides)
}

/**
 * ENG-1890 — the brand kit's own colours for a piece painted from an operator's example (Andre, 4 Nov:
 * the example sets the layout, type and treatment; the colours stay the brand's). The palette is the
 * kit's image palette (else its website colours) plus its resolved roles, manual corrections applied.
 * Null when the kit has no colour of its own (every role the house default): the example's colours stay.
 */
export function referenceBrandColours(identity: BrandIdentity): {
  palette: string[]
  roles: Pick<CarouselRenderTheme, 'background' | 'surface' | 'foreground' | 'muted' | 'accent'>
} | null {
  const theme = resolveCarouselTheme(identity)
  const manual = Object.keys(identity.colorOverrides ?? {}).length > 0
  const own = manual || Object.values(theme.colorProvenance ?? {}).some((source) => source && source !== 'default')
  if (!own) return null
  const imagePalette = identity.palette.filter(validHex).map((color) => color.toLowerCase())
  const kitPalette = imagePalette.length > 0 ? imagePalette : websiteSignalPalette(identity)
  const palette = Array.from(new Set([theme.background, theme.foreground, theme.accent, ...kitPalette]
    .map((color) => color.toLowerCase()))).slice(0, 8)
  return {
    palette,
    roles: { background: theme.background, surface: theme.surface, foreground: theme.foreground, muted: theme.muted, accent: theme.accent },
  }
}

/** Reapply manual roles after per-style colours so operator corrections remain authoritative. */
export function applyManualColorOverrides(
  theme: CarouselRenderTheme,
  overrides: BrandColorOverrides | null | undefined,
): CarouselRenderTheme {
  if (!overrides || Object.keys(overrides).length === 0) return theme
  const background = overrides.background ?? theme.background
  const secondary = overrides.secondary
  const muted = secondary && (colorContrastRatio(secondary, background) ?? 0) >= 3
    ? secondary
    : theme.muted
  return {
    ...theme,
    background,
    surface: secondary ?? theme.surface,
    foreground: overrides.text ?? theme.foreground,
    muted,
    accent: overrides.accent ?? overrides.primary ?? theme.accent,
    colorProvenance: {
      ...theme.colorProvenance,
      ...(overrides.primary && { primary: 'manual' as const }),
      ...(overrides.secondary && { secondary: 'manual' as const }),
      ...((overrides.accent || overrides.primary) && { accent: 'manual' as const }),
      ...(overrides.background && { background: 'manual' as const }),
      ...(overrides.text && { text: 'manual' as const }),
    },
  }
}
