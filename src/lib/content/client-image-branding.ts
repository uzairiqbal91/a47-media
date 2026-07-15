import type { SupabaseClient } from '@supabase/supabase-js'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'
import type { VisualIdentity } from '@/lib/ingest/visual-identity'

/**
 * Turn a client's scraped visual identity into image-generation branding.
 *
 * This is what makes generated imagery MATCH the client's look instead of a generic house style:
 *   - `paletteDirective` — a prompt fragment (palette hex + photography style + mood) folded into the
 *     Seedream image prompt.
 *   - `referenceImageUrls` — short-lived signed URLs of the client's OWN mirrored photos
 *     (`brand_kit_assets`), passed to Seedream as reference images so it echoes their real style.
 *
 * Both are sourced from what the scrape already stored (`brand_kits.visual_identity` +
 * `brand_kit_assets`), so no new capture is needed. Returns empties for a workspace with no scraped
 * brand (self-serve / legacy), and never throws — image generation must never be blocked on branding.
 *
 * Reference URLs are signed at call time (the bucket is private) with a 1h TTL; generation must
 * finish inside that window, which it always does. Seedream can fetch them because
 * `isAllowedImageHost` already trusts the Supabase host.
 */

export interface ClientImageBranding {
  paletteDirective: string
  referenceImageUrls: string[]
}

/** Enough to steer style; more just slows Seedream (each ref adds fetch + conditioning time). */
const MAX_REFERENCE_IMAGES = 4
const SIGNED_URL_TTL_SECONDS = 3600

export async function loadClientImageBranding(
  clientWorkspaceId: string | null | undefined,
  serviceClient: SupabaseClient,
): Promise<ClientImageBranding> {
  const empty: ClientImageBranding = { paletteDirective: '', referenceImageUrls: [] }
  if (!clientWorkspaceId) return empty

  try {
    const { data: kit } = await serviceClient
      .from('brand_kits')
      .select('visual_identity')
      .eq('client_workspace_id', clientWorkspaceId)
      .maybeSingle()
    const vi = (kit as { visual_identity?: VisualIdentity | null } | null)?.visual_identity ?? null

    // Prefer real photos over logos as style references — a logo dropped in as a ref tends to get
    // painted INTO the image.
    const { data: assets } = await serviceClient
      .from('brand_kit_assets')
      .select('storage_path')
      .eq('client_workspace_id', clientWorkspaceId)
      .eq('kind', 'image')
      .order('created_at', { ascending: false })
      .limit(MAX_REFERENCE_IMAGES)

    const paths = ((assets ?? []) as Array<{ storage_path: string | null }>)
      .map((a) => a.storage_path)
      .filter((p): p is string => Boolean(p))

    let referenceImageUrls: string[] = []
    if (paths.length > 0) {
      const { data: signed } = await serviceClient.storage
        .from(BRAND_KIT_BUCKET)
        .createSignedUrls(paths, SIGNED_URL_TTL_SECONDS)
      referenceImageUrls = ((signed ?? []) as Array<{ signedUrl: string | null }>)
        .map((s) => s.signedUrl)
        .filter((u): u is string => Boolean(u))
    }

    return { paletteDirective: buildPaletteDirective(vi), referenceImageUrls }
  } catch {
    return empty
  }
}

/** Compose the palette/style directive from the visual identity. Length-capped (AI-derived text). */
function buildPaletteDirective(vi: VisualIdentity | null): string {
  if (!vi) return ''
  const cap = (s: string, n = 200) => s.trim().slice(0, n)
  const parts: string[] = []

  const palette = (vi.palette ?? []).filter((c) => /^#[0-9a-fA-F]{6}$/.test(c)).slice(0, 6)
  if (palette.length) parts.push(`Use this brand colour palette: ${palette.join(', ')}.`)
  if (vi.photography_style?.trim()) parts.push(`Photography style: ${cap(vi.photography_style)}.`)
  if (vi.mood?.trim()) parts.push(`Mood: ${cap(vi.mood)}.`)
  if (vi.composition?.trim()) parts.push(`Composition: ${cap(vi.composition)}.`)

  if (parts.length === 0) return ''
  return `BRAND LOOK (match this client's visual identity): ${parts.join(' ')}`
}
