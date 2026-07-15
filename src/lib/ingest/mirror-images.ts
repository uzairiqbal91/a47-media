import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { safeFetch } from '@/lib/net/safe-fetch'

/**
 * Mirror every ingested image into our own storage, in the same turn.
 *
 * ─── Why "in the same turn" and not "in a cron later" ───
 *
 * Instagram CDN URLs are SIGNED and they EXPIRE (`?oe=…&oh=…`). Verified against a real one:
 * `403 — URL signature expired`. A cron that mirrors "later" is how you get a brand kit full of
 * 403s, and a 403 a month from now does not read as "that URL expired" — it reads as "the brand
 * kit is broken", which is a bug report, not a support answer.
 *
 * So: fetch now, store our copy, and keep the origin only as provenance. Nothing that renders
 * ever reads `source_url`.
 *
 * ─── The `{userId}` trap ───
 *
 * Assets are keyed `brand-kit-assets/{clientWorkspaceId}/{brandKitId}/{sha1}` — NOT `{userId}`.
 * `isOwnGeneratedImageUrl(url, userId)` is a `{userId}/` prefix check, and the agent's
 * `generateImage()` inherits it. Key on the ingester and the FIRST time a second staff member
 * uses the chat — the exact scenario cross-staff access exists to enable — every brand-kit
 * reference fails that check and reference-conditioning silently degrades to descriptor-only.
 *
 * ─── The bucket is PRIVATE ───
 *
 * Scraped IG/YT content is already public, so mirroring it is not the risk. The risk is that
 * this same flow accepts operator UPLOADS — unreleased client material. Signed URLs only.
 */

export const BRAND_KIT_BUCKET = 'brand-kit-assets'

/** 8 MB. A brand reference image is not a video. */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024

export interface MirrorInput {
  brandKitId: string
  clientWorkspaceId: string | null
  /** The scrape run this asset came from, or `null` for a direct staff upload (no ingest run). */
  ingestRunId: string | null
  /** The origin URL. Signed, expiring, and never stored as the display URL. Empty for an upload. */
  sourceUrl: string
  kind?: 'image' | 'logo' | 'video_thumbnail'
  caption?: string | null
}

export interface MirroredAsset {
  storagePath: string
  sha1: string
  sourceUrl: string
}

/**
 * A signed CDN URL leaks its own expiry in the query string. If one of these ever reaches
 * `storage_path`, the mirror did not happen and the brand kit is a time bomb.
 */
export function isExpiringCdnUrl(url: string): boolean {
  return /[?&](oe|oh)=/.test(url)
}

/**
 * Fetch one image through the hardened fetcher and store our own copy.
 *
 * Returns `null` on any failure. One image failing must not take the ingest with it — a brand
 * kit with 29 of 30 images is a brand kit; a failed ingest is nothing.
 */
export async function mirrorImage(
  client: SupabaseClient,
  input: MirrorInput,
): Promise<MirroredAsset | null> {
  try {
    // Through safeFetch: these URLs come from a third-party scraper, and a scraper's output is
    // attacker-influenced. It re-validates on every redirect hop, so a public URL that 302s to
    // 169.254.169.254 is rejected AT THE HOP, not after.
    const response = await safeFetch(input.sourceUrl, {
      headers: { accept: 'image/*' },
      // `safeFetch` passes `init` straight through to `fetch`, so with no signal you inherit
      // undici's defaults: a 300s headers timeout and a 300s body timeout — **per redirect hop**,
      // and safeFetch follows up to 8 of them.
      //
      // `mirrorAll` is a SEQUENTIAL loop over up to 30 Instagram images, called from a webhook
      // and a cron that each have a 300s Vercel budget. One slow or hostile CDN response
      // therefore eats the entire function, and when Vercel kills it the row is already CAS'd to
      // `ingesting` — so the ingest strands until the reconciler picks it up.
      //
      // Every other fetch in `src/lib/net/` already passes one of these. This was an oversight,
      // not a decision.
      signal: AbortSignal.timeout(15_000),
    })

    if (!response.ok) return null

    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_IMAGE_BYTES) return null

    const contentType = response.headers.get('content-type') ?? 'image/jpeg'
    if (!contentType.startsWith('image/')) return null

    const sha1 = createHash('sha1').update(buffer).digest('hex')
    const ext = extensionFor(contentType)

    // Keyed on the WORKSPACE. See the module docs — this is the `{userId}` trap.
    const scope = input.clientWorkspaceId ?? 'unscoped'
    const storagePath = `${scope}/${input.brandKitId}/${sha1}.${ext}`

    const { error: uploadError } = await client.storage
      .from(BRAND_KIT_BUCKET)
      .upload(storagePath, buffer, { contentType, upsert: true })

    if (uploadError) {
      console.error('[mirror-images] upload failed:', uploadError.message)
      return null
    }

    return { storagePath, sha1, sourceUrl: input.sourceUrl }
  } catch (e) {
    // safeFetch throws on an SSRF rejection. That is a refusal, not a crash.
    console.warn('[mirror-images] skipped an image:', (e as Error).message)
    return null
  }
}

/**
 * Persist a mirrored asset.
 *
 * The assertion here is the point of the whole unit: **a stored `storage_path` may never carry
 * a CDN signature.** If it does, the mirror silently did not happen, and the "brand kit" is a
 * collection of URLs that will 403 in a month. Fail loud, at the write boundary, where it is
 * still fixable.
 */
export async function persistAsset(
  client: SupabaseClient,
  input: MirrorInput,
  asset: MirroredAsset,
): Promise<void> {
  if (isExpiringCdnUrl(asset.storagePath)) {
    throw new Error(
      `Refusing to store an expiring CDN URL as a brand-kit asset path: ${asset.storagePath}`,
    )
  }

  const { error } = await client.from('brand_kit_assets').insert({
    brand_kit_id: input.brandKitId,
    client_workspace_id: input.clientWorkspaceId,
    ingest_run_id: input.ingestRunId, // null for a direct upload — `ingest_run_id IS NULL` = "uploaded"
    storage_path: asset.storagePath,
    source_url: asset.sourceUrl || null, // provenance only — nothing renders from this; null for an upload
    kind: input.kind ?? 'image',
    sha1: asset.sha1,
    caption: input.caption ?? null,
  })

  // 23505 — the same image, mirrored twice, is one asset. A webhook delivered twice must not
  // produce two rows. Content-addressed by sha1, so this is expected, not exceptional.
  if (error && (error as { code?: string }).code !== '23505') {
    throw new Error(`Failed to persist brand-kit asset: ${error.message}`)
  }
}

/** Mirror many images, tolerating individual failures. */
export async function mirrorAll(
  client: SupabaseClient,
  inputs: MirrorInput[],
): Promise<{ mirrored: number; skipped: number }> {
  let mirrored = 0
  let skipped = 0

  for (const input of inputs) {
    const asset = await mirrorImage(client, input)
    if (!asset) {
      skipped += 1
      continue
    }
    await persistAsset(client, input, asset)
    mirrored += 1
  }

  return { mirrored, skipped }
}

function extensionFor(contentType: string): string {
  if (contentType.includes('png')) return 'png'
  if (contentType.includes('webp')) return 'webp'
  if (contentType.includes('gif')) return 'gif'
  return 'jpg'
}
