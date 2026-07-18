import type { SupabaseClient } from '@supabase/supabase-js'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'
import type { VisualIdentity } from '@/lib/ingest/visual-identity'

/**
 * Turn a client's scraped visual identity into image-generation branding.
 *
 * This is what makes generated imagery MATCH the client's look instead of a generic house style:
 *   - `paletteDirective` — a prompt fragment (palette hex + photography style + mood) folded into the
 *     Seedream image prompt.
 *   - `referenceImageUrls` — short-lived signed URLs of the client's OWN photos (`brand_kit_assets`),
 *     passed to Seedream as reference images so it echoes their real style. QUALITY-ranked: operator
 *     uploads (curated) are preferred over scraped assets, and scraped YouTube thumbnails (text/face
 *     heavy) rank last — reference quality is what makes the brand look actually land.
 *
 * Sourced from what onboarding stored (`brand_kits.visual_identity` + scraped/uploaded
 * `brand_kit_assets`), so no new capture is needed. Returns empties for a workspace with no brand
 * assets (self-serve / legacy), and never throws — image generation must never be blocked on branding.
 *
 * Reference URLs are signed at call time (the bucket is private) with a 1h TTL; generation must
 * finish inside that window, which it always does. Seedream can fetch them because
 * `isAllowedImageHost` already trusts the Supabase host.
 */

export interface ClientImageBranding {
  paletteDirective: string
  referenceImageUrls: string[]
  /** Which reference population `referenceImageUrls` came from — provenance for generation
   *  metadata (R10): operator uploads, scraped assets, or none at all. */
  refTier: 'uploaded' | 'scraped' | 'none'
}

/** Enough to steer style; more just slows Seedream (each ref adds fetch + conditioning time). */
const MAX_REFERENCE_IMAGES = 4
const SIGNED_URL_TTL_SECONDS = 3600

export async function loadClientImageBranding(
  clientWorkspaceId: string | null | undefined,
  serviceClient: SupabaseClient,
): Promise<ClientImageBranding> {
  const empty: ClientImageBranding = { paletteDirective: '', referenceImageUrls: [], refTier: 'none' }
  if (!clientWorkspaceId) return empty

  try {
    const { data: kit } = await serviceClient
      .from('brand_kits')
      .select('visual_identity')
      .eq('client_workspace_id', clientWorkspaceId)
      .maybeSingle()
    const vi = (kit as { visual_identity?: VisualIdentity | null } | null)?.visual_identity ?? null

    // Reference QUALITY is the lever for whether the brand look actually lands (verified live: a
    // busy scraped YouTube thumbnail is a poor style ref). Selection order:
    //   1. Operator UPLOADS (`ingest_run_id IS NULL`) — curated, clean brand photos. If any exist,
    //      use ONLY those: one clean ref beats four busy thumbnails, and mixing dilutes the signal.
    //   2. Otherwise SCRAPED, ranked so YouTube thumbnails (text/face/logo heavy) come LAST, behind
    //      Instagram/website posts.
    // Kind is still 'image' only (logos get painted INTO the output).
    const { data: rows } = await serviceClient
      .from('brand_kit_assets')
      .select('storage_path, ingest_run_id')
      .eq('client_workspace_id', clientWorkspaceId)
      .eq('kind', 'image')
      .order('created_at', { ascending: false })
      .limit(30)

    const usable = ((rows ?? []) as Array<{ storage_path: string | null; ingest_run_id: string | null }>)
      .filter((r): r is { storage_path: string; ingest_run_id: string | null } => Boolean(r.storage_path))

    const uploaded = usable.filter((r) => !r.ingest_run_id)
    let chosen: typeof usable
    if (uploaded.length > 0) {
      chosen = uploaded.slice(0, MAX_REFERENCE_IMAGES)
    } else {
      // Map each scraped asset's ingest run → source_type, then rank YouTube last (stable sort keeps
      // recency within a rank). A missing source_type is treated as non-YouTube (rank 0).
      const runIds = Array.from(new Set(usable.map((r) => r.ingest_run_id).filter((id): id is string => Boolean(id))))
      const sourceByRun = new Map<string, string>()
      if (runIds.length > 0) {
        const { data: runs } = await serviceClient
          .from('brand_kit_ingest_runs')
          .select('id, source_type')
          .in('id', runIds)
        for (const run of (runs ?? []) as Array<{ id: string; source_type: string | null }>) {
          if (run.source_type) sourceByRun.set(run.id, run.source_type)
        }
      }
      const isYouTube = (r: { ingest_run_id: string | null }) =>
        r.ingest_run_id ? sourceByRun.get(r.ingest_run_id) === 'youtube' : false
      chosen = usable
        .map((r, i) => ({ r, i }))
        .sort((a, b) => (isYouTube(a.r) ? 1 : 0) - (isYouTube(b.r) ? 1 : 0) || a.i - b.i)
        .map(({ r }) => r)
        .slice(0, MAX_REFERENCE_IMAGES)
    }
    const paths = chosen.map((r) => r.storage_path)
    if (paths.length > 0) {
      console.log(
        `[client-image-branding] ${paths.length} reference(s) for ${clientWorkspaceId}: ${uploaded.length > 0 ? 'uploaded (curated)' : 'scraped (no uploads — YouTube ranked last)'}`,
      )
    }

    let referenceImageUrls: string[] = []
    if (paths.length > 0) {
      const { data: signed } = await serviceClient.storage
        .from(BRAND_KIT_BUCKET)
        .createSignedUrls(paths, SIGNED_URL_TTL_SECONDS)
      referenceImageUrls = ((signed ?? []) as Array<{ signedUrl: string | null }>)
        .map((s) => s.signedUrl)
        .filter((u): u is string => Boolean(u))
    }

    const refTier: ClientImageBranding['refTier'] =
      referenceImageUrls.length === 0 ? 'none' : uploaded.length > 0 ? 'uploaded' : 'scraped'
    return { paletteDirective: buildPaletteDirective(vi), referenceImageUrls, refTier }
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
