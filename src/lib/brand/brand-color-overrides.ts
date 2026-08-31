import type { BrandColors } from '@/types/brand-kit'

export const BRAND_COLOR_ROLES = ['primary', 'secondary', 'accent', 'background', 'text'] as const
export type BrandColorRole = typeof BRAND_COLOR_ROLES[number]
export type BrandColorOverrides = Partial<Record<BrandColorRole, string>>
export type BrandColorSource = 'manual' | 'selected_style' | 'website' | 'detected' | 'legacy' | 'default'

const HEX = /^#[0-9a-f]{6}$/i

export function isBrandHex(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value)
}
export function parseBrandColorOverrides(input: unknown): BrandColorOverrides | null {
  if (input == null) return null
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('color_overrides must be an object or null')
  }

  const record = input as Record<string, unknown>
  const unknownKeys = Object.keys(record).filter(
    (key) => !BRAND_COLOR_ROLES.includes(key as BrandColorRole),
  )
  if (unknownKeys.length > 0) {
    throw new Error(`Unknown colour role: ${unknownKeys[0]}`)
  }

  const parsed: BrandColorOverrides = {}
  for (const role of BRAND_COLOR_ROLES) {
    const value = record[role]
    if (value == null || value === '') continue
    if (!isBrandHex(value)) throw new Error(`Invalid hex color for ${role}`)
    parsed[role] = value.toLowerCase()
  }
  return Object.keys(parsed).length > 0 ? parsed : null
}

function rgb(hex: string): { r: number; g: number; b: number } {
  const value = Number.parseInt(hex.slice(1), 16)
  return { r: value >> 16, g: (value >> 8) & 255, b: value & 255 }
}

function relativeLuminance(hex: string): number {
  const { r, g, b } = rgb(hex)
  const linear = (channel: number) => {
    const normalized = channel / 255
    return normalized <= 0.03928
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

export function colorContrastRatio(foreground: string, background: string): number | null {
  if (!isBrandHex(foreground) || !isBrandHex(background)) return null
  const first = relativeLuminance(foreground)
  const second = relativeLuminance(background)
  const lighter = Math.max(first, second)
  const darker = Math.min(first, second)
  return (lighter + 0.05) / (darker + 0.05)
}

function saturation(hex: string): number {
  const { r, g, b } = rgb(hex)
  return Math.max(r, g, b) - Math.min(r, g, b)
}

function orderedByLuminance(colors: string[]): string[] {
  return [...colors].sort((a, b) => relativeLuminance(a) - relativeLuminance(b))
}

/**
 * Produce semantic suggestions from detected evidence without mutating or claiming that evidence
 * was manually approved. The result is used only for the Brand Setup preview and renderer fallback.
 */
export function detectedBrandColorRoles(palette: readonly string[]): BrandColors {
  const valid = Array.from(new Set(palette.filter(isBrandHex).map((color) => color.toLowerCase())))
  const ordered = orderedByLuminance(valid)
  const background = ordered[0] ?? '#0b0b0d'
  const text = ordered.at(-1) ?? '#ffffff'
  const accent = valid.find(
    (color) => color !== background && color !== text && saturation(color) >= 48,
  ) ?? valid.find((color) => color !== background && color !== text) ?? '#f0612a'
  const secondary = ordered.find(
    (color) => color !== background && color !== text && color !== accent,
  ) ?? '#18181b'

  return {
    primary: accent,
    secondary,
    accent,
    background,
    text,
  }
}
