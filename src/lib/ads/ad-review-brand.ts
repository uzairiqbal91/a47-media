import type { SupabaseClient } from '@supabase/supabase-js'

import { loadBrandIdentity, type BrandIdentity } from '@/lib/brand/brand-identity'
import { brandChosenSetId } from '@/lib/brand/style-set-gallery'
import { loadWorkspaceFont, type WorkspaceResolvedFont } from '@/lib/brand/workspace-font'
import { resolveCarouselTheme } from '@/lib/content/carousel-theme'
import type { CarouselRenderTheme } from '@/lib/content/carousel-render-contract'
import { DEFAULT_BRAND_COLORS } from '@/types/brand-kit'

import type { AdReviewBrand } from './ad-review'

/**
 * The brand as the ad check reads it, from the same sources the fixed carousel and style-round code
 * uses (ENG-1776, ENG-1796, ENG-1653): colours from `resolveCarouselTheme` (learned palette, legacy
 * colours, then hand-set and brand book overrides) only when a kit exists; fonts the brand SAVED
 * (`brand_kit_font_selections`, `chosen`), never the theme's guessed stack; the look the brand chose
 * (`style_reference_set_id`), never the oldest or a default set.
 */
export function adReviewBrandFrom(input: {
  identity: BrandIdentity
  theme: Pick<CarouselRenderTheme, 'background' | 'foreground' | 'accent' | 'surface'> | null
  headingFont: Pick<WorkspaceResolvedFont, 'family' | 'chosen'> | null
  bodyFont: Pick<WorkspaceResolvedFont, 'family' | 'chosen'> | null
  lookName: string | null
}): AdReviewBrand {
  const { identity, theme } = input
  const hasSavedLook = identity.hasBrandKit && theme !== null
  const savedFamily = (font: Pick<WorkspaceResolvedFont, 'family' | 'chosen'> | null) => (font?.chosen ? font.family : null)
  return {
    name: identity.name,
    hasSavedLook,
    colors: {
      background: theme?.background ?? DEFAULT_BRAND_COLORS.background,
      foreground: theme?.foreground ?? DEFAULT_BRAND_COLORS.text,
      accent: theme?.accent ?? DEFAULT_BRAND_COLORS.accent,
      surface: theme?.surface ?? null,
    },
    fonts: { heading: savedFamily(input.headingFont), body: savedFamily(input.bodyFont) },
    lookName: input.lookName,
    tone: identity.lensVoiceBrief ?? identity.editorialGuideline ?? null,
  }
}

async function chosenLookName(service: SupabaseClient, workspaceId: string): Promise<string | null> {
  const setId = await brandChosenSetId(service, workspaceId)
  if (!setId) return null
  const { data } = await service
    .from('brand_kit_reference_sets')
    .select('name')
    .eq('id', setId)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  const name = (data as { name?: unknown } | null)?.name
  return typeof name === 'string' && name.trim() ? name.trim() : null
}

export async function loadAdReviewBrand(service: SupabaseClient, workspaceId: string): Promise<AdReviewBrand> {
  // A read that generates nothing must not raise the "generated without a guideline" alert.
  const identity = await loadBrandIdentity(workspaceId, service, { suppressGuidelineApprovalAlert: true })
  const theme = identity.hasBrandKit ? resolveCarouselTheme(identity) : null
  const [headingFont, bodyFont, lookName] = await Promise.all([
    theme ? loadWorkspaceFont(service, workspaceId, 'heading', theme.headingFont, 800).catch(() => null) : null,
    theme ? loadWorkspaceFont(service, workspaceId, 'body', theme.bodyFont, 500).catch(() => null) : null,
    chosenLookName(service, workspaceId).catch(() => null),
  ])
  return adReviewBrandFrom({ identity, theme, headingFont, bodyFont, lookName })
}
