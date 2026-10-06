/**
 * ENG-1036 / ENG-1040 — a client's reel branding, from their brand kit: colours, heading font, logo.
 *
 * The reel is a layout TEMPLATE filled with these, never a repainted picture: the logo's pixels and
 * the headline's spelling come out exactly as the brand has them (the carousel painter has re-lettered
 * logos before). A brand with no font set uses the template's default face; a brand with no usable
 * logo gets a reel without one rather than someone else's mark.
 *
 * ── The logo's clear space is MEASURED (ENG-1040, from ENG-576) ──
 * Logo files often carry transparent padding, and the old reel spaced every logo by a ratio of an
 * assumed cap height. Here the padding is trimmed off first, so the drawn box IS the visible mark, and
 * the clear space is a quarter of that visible height.
 */
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'

import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import { isBrandHex } from '@/lib/brand/brand-color-overrides'
import { loadWorkspaceHeadingFont } from '@/lib/brand/workspace-font'
import { registerUploadedHeadingFont } from '@/lib/content/carousel-satori-fonts'
import { resolveCarouselTheme } from '@/lib/content/carousel-theme'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'

import { DEFAULT_REEL_TEMPLATE, isReelTemplateId, type ReelTemplateId } from './brand-reel-layout'
import type { ReelBrandColors } from './render-brand-reel-overlay'

/** The largest a logo is drawn on a reel. */
export const REEL_LOGO_MAX = { width: 260, height: 72 } as const
/** Clear space around the visible mark, as a share of its visible height. */
export const REEL_LOGO_CLEAR_SPACE_RATIO = 0.25
const MIN_CLEAR_SPACE = 8
const MAX_LOGO_BYTES = 10 * 1024 * 1024

export const HOUSE_REEL_COLORS: ReelBrandColors = { groundHex: '#242424', accentHex: '#e4572e', inkHex: '#ffffff' }

export interface ReelLogo {
  png: Buffer
  width: number
  height: number
  clearSpace: number
}

export interface ReelBranding {
  colors: ReelBrandColors
  /** A registered face for the headline, or undefined → the template's default face. */
  fontFamily?: string
  fontSource: 'brand_upload' | 'template_default'
  logo: ReelLogo | null
  logoSource: 'brand_kit' | 'none'
}

/** Trim the logo's transparent (or flat) padding, then fit it inside {@link REEL_LOGO_MAX}. */
export async function prepareReelLogo(bytes: Buffer): Promise<ReelLogo | null> {
  try {
    // An all-transparent "logo" draws nothing; give no logo rather than an invisible one.
    const alpha = await sharp(bytes).ensureAlpha().extractChannel('alpha').stats()
    if (alpha.channels[0].max === 0) return null
    // Sharp's default threshold (10) also trims a JPEG's near-white compression noise.
    const trimmed = await sharp(bytes).ensureAlpha().trim().png().toBuffer({ resolveWithObject: true })
    const fitted = await sharp(trimmed.data)
      .resize({ width: REEL_LOGO_MAX.width, height: REEL_LOGO_MAX.height, fit: 'inside', withoutEnlargement: false })
      .png()
      .toBuffer({ resolveWithObject: true })
    const { width, height } = fitted.info
    if (!width || !height) return null
    return {
      png: fitted.data,
      width,
      height,
      clearSpace: Math.max(MIN_CLEAR_SPACE, Math.round(height * REEL_LOGO_CLEAR_SPACE_RATIO)),
    }
  } catch {
    return null
  }
}

async function loadBrandLogoBytes(service: SupabaseClient, workspaceId: string): Promise<Buffer | null> {
  const { data } = await service
    .from('brand_kit_assets')
    .select('storage_path')
    .eq('client_workspace_id', workspaceId)
    .eq('kind', 'logo')
    .or('is_usable.is.null,is_usable.eq.true')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const path = (data as { storage_path?: string | null } | null)?.storage_path
  if (!path) return null
  const { data: blob, error } = await service.storage.from(BRAND_KIT_BUCKET).download(path)
  if (error || !blob || blob.size > MAX_LOGO_BYTES) return null
  return Buffer.from(await blob.arrayBuffer())
}

const hexOr = (value: unknown, fallback: string): string => (isBrandHex(value as string) ? (value as string) : fallback)

export async function loadReelBranding(service: SupabaseClient, workspaceId: string): Promise<ReelBranding> {
  const identity = await loadBrandIdentity(workspaceId, service).catch(() => null)
  const theme = identity ? resolveCarouselTheme(identity) : null
  const colors: ReelBrandColors = {
    groundHex: hexOr(theme?.background, HOUSE_REEL_COLORS.groundHex),
    accentHex: hexOr(theme?.accent, HOUSE_REEL_COLORS.accentHex),
    inkHex: hexOr(theme?.foreground, HOUSE_REEL_COLORS.inkHex),
  }

  let fontFamily: string | undefined
  if (theme?.headingFont) {
    const font = await loadWorkspaceHeadingFont(service, workspaceId, theme.headingFont).catch(() => null)
    if (font) {
      const registered = registerUploadedHeadingFont(font.dataUrl, font.family, { variable: font.variable, source: font.source })
      if (registered.status === 'used') fontFamily = registered.name
    }
  }

  const logoBytes = await loadBrandLogoBytes(service, workspaceId).catch(() => null)
  const logo = logoBytes ? await prepareReelLogo(logoBytes) : null

  return {
    colors,
    ...(fontFamily ? { fontFamily } : {}),
    fontSource: fontFamily ? 'brand_upload' : 'template_default',
    logo,
    logoSource: logo ? 'brand_kit' : 'none',
  }
}

/**
 * ENG-1036 — the reel style this brand picked in Brand Setup, by the workspace's own kit id (never a
 * `publisher_id` lookup — critical invariant). Template 1 when none is chosen, or the read fails:
 * a missing choice must not cost the morning its video.
 */
export async function loadReelTemplate(service: SupabaseClient, brandKitId: string | null): Promise<ReelTemplateId> {
  if (!brandKitId) return DEFAULT_REEL_TEMPLATE
  const { data, error } = await service.from('brand_kits').select('reel_template').eq('id', brandKitId).maybeSingle()
  if (error) {
    console.warn('[reel-brand] reel style read failed; template 1', { error: error.message })
    return DEFAULT_REEL_TEMPLATE
  }
  const stored = (data as { reel_template?: unknown } | null)?.reel_template
  return isReelTemplateId(stored) ? stored : DEFAULT_REEL_TEMPLATE
}
