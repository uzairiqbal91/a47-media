/**
 * ENG-2007 — the brand look for an ad's burned-in captions, from the owner's personal workspace.
 *
 * Same sources as the reel (`loadReelBranding` in src/lib/clip-reel/reel-brand.ts): colours from the
 * brand's visual identity (`referenceBrandColours`, null when the kit has no colour of its own), the
 * heading font through `loadWorkspaceHeadingFont`, the newest usable logo from `brand_kit_assets`, and
 * the end-card handle from `loadBrandEndCardSetting`. Not imported from the reel module: that one
 * loads sharp and the carousel font registry, which the caption route does not need.
 *
 * Loaded with a dynamic import from `burn-ad-captions.ts`, and never throws: any miss is the default look.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { loadBrandEndCardSetting } from '@/lib/brand/end-card-setting'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import { loadWorkspaceHeadingFont, type WorkspaceResolvedFont } from '@/lib/brand/workspace-font'
import { referenceBrandColours, resolveCarouselTheme } from '@/lib/content/carousel-theme'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'
import { findPersonalWorkspaceId } from '@/lib/workspace/provision-personal-workspace'

import { captionLookFromBrand, DEFAULT_AD_CAPTION_LOOK, type AdCaptionLook, type BrandCaptionInputs } from './ad-caption-look'
import { catalogStaticFace } from '@/lib/brand/catalog-static-face'

const MAX_LOGO_BYTES = 10 * 1024 * 1024
const MAX_FONT_BYTES = 8 * 1024 * 1024
/** ffmpeg decodes these. An SVG logo is skipped rather than drawn wrong. */
const LOGO_FILE = /\.(png|jpe?g|webp)$/i
const FONT_FILE = /^data:([^;]+);base64,(.+)$/
/** What `resolveCarouselTheme` names when the brand has no heading font. */
const NO_HEADING_FONT = 'Arial, Helvetica, sans-serif'

function fontExtension(mime: string): string {
  if (/otf|opentype/i.test(mime)) return 'otf'
  return 'ttf'
}

async function loadLogo(service: SupabaseClient, workspaceId: string): Promise<Buffer | null> {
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
  if (!path || !LOGO_FILE.test(path)) return null
  const { data: blob, error } = await service.storage.from(BRAND_KIT_BUCKET).download(path)
  if (error || !blob || blob.size > MAX_LOGO_BYTES) return null
  return Buffer.from(await blob.arrayBuffer())
}

/**
 * The file libass burns the captions with, for the brand's heading font, or null for the default face.
 *
 * ENG-2204 — a catalogue font is stored as a variable file, and libass does not use one: tried 19 Nov
 * with Libre Franklin, the captions came out in the system's default sans. Its static Bold face, named
 * as the family, is used instead; without one, the default face is kept.
 */
export function captionFontFor(loaded: Pick<WorkspaceResolvedFont, 'family' | 'dataUrl' | 'source' | 'variable'>): BrandCaptionInputs['font'] {
  if (loaded.source === 'system_catalog' && loaded.variable) {
    const bold = catalogStaticFace(loaded.family, 700)
    return bold ? { family: loaded.family, fileName: 'brand.ttf', bytes: bold.bytes } : null
  }
  const parts = loaded.dataUrl.match(FONT_FILE)
  // A woff face is skipped: libass reads TrueType/OpenType files.
  if (!parts || /woff/i.test(parts[1] ?? '')) return null
  const bytes = Buffer.from(parts[2] ?? '', 'base64')
  if (bytes.length === 0 || bytes.length > MAX_FONT_BYTES) return null
  return { family: loaded.family, fileName: `brand.${fontExtension(parts[1] ?? '')}`, bytes }
}

/** The look for a workspace. Exported for the local proof script and tests. */
export async function loadAdCaptionLookForWorkspace(service: SupabaseClient, workspaceId: string): Promise<AdCaptionLook> {
  const identity = await loadBrandIdentity(workspaceId, service, { suppressGuidelineApprovalAlert: true }).catch(() => null)
  const colours = identity ? referenceBrandColours(identity) : null
  const theme = identity ? resolveCarouselTheme(identity) : null

  let font: BrandCaptionInputs['font'] = null
  if (theme?.headingFont) {
    const loaded = await loadWorkspaceHeadingFont(service, workspaceId, theme.headingFont).catch(() => null)
    // The theme's stand-in face (no font in the visual identity) counts only when the brand picked a font.
    const standIn = theme.headingFont === NO_HEADING_FONT && !loaded?.chosen
    font = loaded && !standIn ? captionFontFor(loaded) : null
  }

  const [logo, endCard] = await Promise.all([
    loadLogo(service, workspaceId).catch(() => null),
    loadBrandEndCardSetting(service, workspaceId),
  ])

  return captionLookFromBrand({
    roles: colours ? colours.roles : null,
    font,
    logo,
    handle: endCard.handle,
  })
}

/** The look for an ad's owner. Any failure is the default look, logged. */
export async function loadAdCaptionLook(
  service: SupabaseClient,
  publisherId: string,
  brandWorkspaceId: string | null = null,
): Promise<AdCaptionLook> {
  try {
    // ENG-2007 part 2: an ad filed under a brand uses that brand's look, not the owner's personal one.
    const workspaceId = brandWorkspaceId ?? await findPersonalWorkspaceId(service, publisherId)
    if (!workspaceId) return DEFAULT_AD_CAPTION_LOOK
    return await loadAdCaptionLookForWorkspace(service, workspaceId)
  } catch (error) {
    console.warn('[ad-captions] brand look not read; using the default look', publisherId, error instanceof Error ? error.message : error)
    return DEFAULT_AD_CAPTION_LOOK
  }
}
