import type { SupabaseClient } from '@supabase/supabase-js'
import {
  mergeWebsiteIntoIdentity,
  visualIdentityFromWebsite,
} from '@/lib/ingest/visual-identity-from-website'
import { extractWebsiteBrand, type WebsiteBrandSignal } from '@/lib/ingest/website'
import type { VisualIdentity } from '@/lib/ingest/visual-identity'
import { httpLogoUrl, loadPersonalBrand, type PersonalBrand } from '@/lib/brand/load-personal-brand'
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

  const persisted = persistedWebsiteSignal(signal)
  const logoUrl = persisted.logoUrl
  if (persisted.colors.length === 0 && !logoUrl && persisted.fonts.length === 0) {
    return { ok: false, error: 'That store page did not include colours, a logo, or fonts.' }
  }

  const current = await resolvePersonalBrandKit(service, userId, 'visual_identity')
  const existing = asPartialIdentity(current.kit?.visual_identity)
  const derived = mergeWebsiteIntoIdentity(existing, visualIdentityFromWebsite(persisted))
  const saved = await savePersonalBrandFields(service, userId, {
    ...(persisted.colors.length > 0 ? { colors: brandColorsFromHexes(persisted.colors) } : {}),
    ...(logoUrl ? { avatar_url: logoUrl } : {}),
    visual_identity: {
      ...derived,
      website_signal: persisted,
    },
  })
  if (!saved.ok) {
    console.error('[setupPersonalBrandFromStore] save failed', saved.reason)
    return { ok: false, error: 'The brand could not be saved.' }
  }

  return { ok: true, brand: await loadPersonalBrand(service, userId) }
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
