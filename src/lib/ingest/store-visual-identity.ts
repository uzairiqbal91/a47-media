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

    // A fresh scrape refreshes the derived description, but must not erase the operator's explicit
    // style choice. Keep that preference inside the existing JSONB document (no schema migration).
    const { data: currentKit } = await service
      .from('brand_kits')
      .select('visual_identity')
      .eq('id', input.brandKitId)
      .maybeSingle()
    const currentVisualIdentity = (
      currentKit as {
        visual_identity?: {
          style_reference_asset_ids?: unknown
          style_reference_slide_count?: unknown
          style_reference_complete?: unknown
          style_reference_kind?: unknown
          style_reference_assignments?: unknown
          style_reference_set_id?: unknown
          style_reference_set_name?: unknown
          carousel_style_profile?: unknown
          website_signal?: unknown
        } | null
      } | null
    )?.visual_identity
    const selectedIds = currentVisualIdentity?.style_reference_asset_ids
    const selectedSlideCount = currentVisualIdentity?.style_reference_slide_count
    const selectedReferenceComplete = currentVisualIdentity?.style_reference_complete
    const selectedReferenceKind = currentVisualIdentity?.style_reference_kind
    // The Cover/Content/Ending map travels with the selection. Dropping it here left the three
    // role dropdowns blank after every scrape while the ids and kind survived (seen on prod
    // 2026-09-16: `multi_seed_set` with no assignments).
    const selectedAssignments = currentVisualIdentity?.style_reference_assignments
    // ENG-785 — a set-backed selection is re-derived by the database from its set id; drop the id
    // here and a re-scrape would turn the set selection into a flat list.
    const selectedSetId = currentVisualIdentity?.style_reference_set_id
    const selectedSetName = currentVisualIdentity?.style_reference_set_name
    const selectedProfile = currentVisualIdentity?.carousel_style_profile
    const websiteSignal = currentVisualIdentity?.website_signal
    const refreshedIdentity = {
      ...identity,
      ...(websiteSignal !== undefined ? { website_signal: websiteSignal } : {}),
    }
    const nextIdentity = Array.isArray(selectedIds)
      ? {
          ...refreshedIdentity,
          style_reference_asset_ids: selectedIds,
          ...(typeof selectedSlideCount === 'number'
            ? { style_reference_slide_count: selectedSlideCount }
            : {}),
          ...(typeof selectedReferenceComplete === 'boolean'
            ? { style_reference_complete: selectedReferenceComplete }
            : {}),
          ...(typeof selectedReferenceKind === 'string'
            ? { style_reference_kind: selectedReferenceKind }
            : {}),
          ...(Array.isArray(selectedAssignments)
            ? { style_reference_assignments: selectedAssignments }
            : {}),
          ...(typeof selectedSetId === 'string' ? { style_reference_set_id: selectedSetId } : {}),
          ...(typeof selectedSetName === 'string' ? { style_reference_set_name: selectedSetName } : {}),
          ...(selectedProfile ? { carousel_style_profile: selectedProfile } : {}),
        }
      : refreshedIdentity

    await service
      .from('brand_kits')
      .update({ visual_identity: nextIdentity, updated_at: new Date().toISOString() })
      .eq('id', input.brandKitId)
  } catch (e) {
    // Never fail the ingest over an enrichment.
    console.error(
      '[visual-identity] extract/store failed (ingest unaffected):',
      (e as Error).message,
    )
  }
}
