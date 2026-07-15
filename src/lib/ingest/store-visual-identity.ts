import type { SupabaseClient } from '@supabase/supabase-js'
import { extractVisualIdentity } from './visual-identity'
import { BRAND_KIT_BUCKET } from './mirror-images'

/**
 * Read a brand's visual identity from the images we just mirrored, and store it on the brand kit.
 *
 * ─── Best-effort, and NON-THROWING on purpose ───
 *
 * A failure here must never fail the ingest. The images are already mirrored and the run is (or is
 * about to be) marked `completed` regardless; the visual identity is an enrichment layered on top.
 * `extractVisualIdentity` itself never throws (it returns a partial identity on a vision timeout),
 * but the DB/storage calls around it can — so the whole thing is wrapped, logged, and swallowed.
 *
 * ─── One implementation, two callers ───
 *
 * Called from BOTH `/api/webhook/apify` (the happy path) AND `/api/cron/ingest-reconcile` (the
 * lost-webhook recovery). The reconciler's own docstring is explicit that it must stay identical to
 * the webhook — "a reconciler that drifts from the path it reconciles is a second implementation of
 * the bug" — so the enrichment lives here, not copied into each.
 */

/** The vision model reads a sample of the feed, not all of it. Matches MAX_IMAGES in visual-identity.ts. */
const MAX_IMAGES_FOR_IDENTITY = 12

export async function storeVisualIdentityFromIngest(
  service: SupabaseClient,
  input: { brandKitId: string; ingestRunId: string },
): Promise<void> {
  try {
    const { data: assetRows } = await service
      .from('brand_kit_assets')
      .select('storage_path, caption')
      .eq('ingest_run_id', input.ingestRunId)
      .limit(MAX_IMAGES_FOR_IDENTITY)

    const assets = (assetRows ?? []) as Array<{ storage_path: string; caption: string | null }>
    if (assets.length === 0) return // nothing mirrored — nothing to read

    // extractVisualIdentity REQUIRES signed URLs of our mirrored copies (never an origin CDN url).
    // The bucket is private, so sign server-side.
    const { data: signedList } = await service.storage
      .from(BRAND_KIT_BUCKET)
      .createSignedUrls(
        assets.map((a) => a.storage_path),
        3600,
      )
    const imageUrls = (signedList ?? [])
      .filter((s) => s.signedUrl && !s.error)
      .map((s) => s.signedUrl as string)
    if (imageUrls.length === 0) return

    // Captions are UNTRUSTED (attacker-chosen); extractVisualIdentity wraps scrapedText as such
    // before it reaches the model. Bound the size.
    const scrapedText = assets
      .map((a) => a.caption?.trim())
      .filter(Boolean)
      .join('\n')
      .slice(0, 4000)

    const identity = await extractVisualIdentity({
      imageUrls,
      scrapedText: scrapedText || undefined,
    })

    await service
      .from('brand_kits')
      .update({ visual_identity: identity, updated_at: new Date().toISOString() })
      .eq('id', input.brandKitId)
  } catch (e) {
    // Never fail the ingest over an enrichment.
    console.error(
      '[visual-identity] extract/store failed (ingest unaffected):',
      (e as Error).message,
    )
  }
}
