import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { safeFetch } from '@/lib/net/safe-fetch'
import { claimDedupedStylePicture } from '@/lib/brand/style-round-touch'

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
export const MIRROR_CONCURRENCY = 4
export const MAX_INGEST_IMAGE_DOWNLOADS = 60

export interface MirrorInput {
  brandKitId: string
  clientWorkspaceId: string | null
  /** The scrape run this asset came from, or `null` for a direct staff upload (no ingest run). */
  ingestRunId: string | null
  /** The origin URL. Signed, expiring, and never stored as the display URL. Empty for an upload. */
  sourceUrl: string
  kind?: 'image' | 'logo' | 'video_thumbnail'
  caption?: string | null
  sourceType?: 'instagram' | 'instagram_post' | 'youtube' | 'website'
  sourcePostUrl?: string | null
  sourcePostKey?: string | null
  sourceTimestamp?: string | null
  slideIndex?: number | null
  slideCount?: number | null
}

export interface MirroredAsset {
  storagePath: string
  sha1: string
  sourceUrl: string
}

export interface PersistedAsset {
  id: string
  reused: boolean
}

export interface MirrorAllResult {
  /** Unique origin URLs actually downloaded. */
  attempted: number
  /** New physical asset rows. */
  mirrored: number
  /** Source occurrences attached to an existing physical asset. */
  reused: number
  /** Selected source occurrences that could not be mirrored or persisted. */
  skipped: number
  /** Source occurrences omitted by the bounded ingest. Whole post groups only. */
  truncated: number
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
): Promise<PersistedAsset> {
  if (isExpiringCdnUrl(asset.storagePath)) {
    throw new Error(
      `Refusing to store an expiring CDN URL as a brand-kit asset path: ${asset.storagePath}`,
    )
  }

  const assetRow = {
    brand_kit_id: input.brandKitId,
    client_workspace_id: input.clientWorkspaceId,
    ingest_run_id: input.ingestRunId, // null for a direct upload — `ingest_run_id IS NULL` = "uploaded"
    storage_path: asset.storagePath,
    source_url: asset.sourceUrl || null, // provenance only — nothing renders from this; null for an upload
    kind: input.kind ?? 'image',
    sha1: asset.sha1,
    caption: input.caption ?? null,
  }

  let assetId: string | null = null
  let reused = false

  // A second pass only when the matched row was a style round's slide removed meanwhile (ENG-2419).
  for (let attempt = 1; attempt <= 2 && !assetId; attempt += 1) {
    const inserted = await client
      .from('brand_kit_assets')
      .insert(assetRow)
      .select('id')
      .maybeSingle()

    assetId = (inserted.data as { id?: string } | null)?.id ?? null
    reused = false
    if (!inserted.error) break

    // 23505 — content dedupe is expected. Resolve the existing ID so this occurrence can still
    // receive its own source/carousel membership.
    if ((inserted.error as { code?: string }).code !== '23505') {
      throw new Error(`Failed to persist brand-kit asset: ${inserted.error.message}`)
    }

    const existing = await client
      .from('brand_kit_assets')
      .select('id, storage_path')
      .eq('brand_kit_id', input.brandKitId)
      .eq('sha1', asset.sha1)
      .maybeSingle()

    if (existing.error || !existing.data) {
      throw new Error(
        `Failed to resolve deduplicated brand-kit asset: ${existing.error?.message ?? 'row missing'}`,
      )
    }
    const found = existing.data as { id: string; storage_path?: string | null }
    // ENG-2419 — a style round's unsaved slide with these bytes may be being removed right now: its
    // round is touched first (waiting that out), and a row removed meanwhile frees the bytes again.
    const kept = await claimDedupedStylePicture(client, { id: found.id, storagePath: found.storage_path })
    if (!kept) continue
    assetId = found.id
    reused = true
  }

  if (!assetId) {
    throw new Error('Failed to persist brand-kit asset: insert returned no id')
  }

  if (
    input.ingestRunId &&
    input.sourceType &&
    input.sourcePostKey &&
    input.slideIndex != null &&
    input.slideCount != null
  ) {
    const { error: sourceError } = await client.from('brand_kit_asset_sources').upsert(
      {
        brand_kit_id: input.brandKitId,
        asset_id: assetId,
        ingest_run_id: input.ingestRunId,
        source_type: input.sourceType,
        source_post_url: input.sourcePostUrl ?? null,
        source_post_key: input.sourcePostKey,
        source_url: asset.sourceUrl,
        source_timestamp: input.sourceTimestamp ?? null,
        caption: input.caption ?? null,
        slide_index: input.slideIndex,
        slide_count: input.slideCount,
      },
      {
        onConflict: 'ingest_run_id,source_post_key,slide_index,source_url',
        ignoreDuplicates: true,
      },
    )

    if (sourceError) {
      throw new Error(`Failed to persist brand-kit asset source: ${sourceError.message}`)
    }
  }

  return { id: assetId, reused }
}

/**
 * Mirror many source occurrences with bounded download concurrency.
 *
 * Physical downloads dedupe by source URL, but persistence still runs for every occurrence so the
 * same image can retain membership in multiple posts. The cap never bisects an Instagram post.
 */
export async function mirrorAll(
  client: SupabaseClient,
  inputs: MirrorInput[],
  options: { concurrency?: number; maxDownloads?: number } = {},
): Promise<MirrorAllResult> {
  const concurrency = Math.max(1, options.concurrency ?? MIRROR_CONCURRENCY)
  const maxDownloads = Math.max(1, options.maxDownloads ?? MAX_INGEST_IMAGE_DOWNLOADS)
  const { selected, truncated } = selectBoundedInputs(inputs, maxDownloads)
  const representatives = Array.from(
    new Map(selected.map((input) => [input.sourceUrl, input])).values(),
  )
  const mirroredByUrl = new Map<string, MirroredAsset | null>()

  let nextDownload = 0
  async function downloadWorker(): Promise<void> {
    while (nextDownload < representatives.length) {
      const input = representatives[nextDownload]
      nextDownload += 1
      mirroredByUrl.set(input.sourceUrl, await mirrorImage(client, input))
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(concurrency, representatives.length) },
      () => downloadWorker(),
    ),
  )

  let mirrored = 0
  let reused = 0
  let skipped = 0

  for (const input of selected) {
    const asset = mirroredByUrl.get(input.sourceUrl) ?? null
    if (!asset) {
      skipped += 1
      continue
    }
    try {
      const persisted = await persistAsset(client, input, asset)
      if (persisted.reused) reused += 1
      else mirrored += 1
    } catch (error) {
      console.error('[mirror-images] persistence failed:', (error as Error).message)
      skipped += 1
    }
  }

  return {
    attempted: representatives.length,
    mirrored,
    reused,
    skipped,
    truncated,
  }
}

export function mirrorRunUpdate(result: MirrorAllResult): {
  status: 'completed' | 'partial'
  failure_reason: 'partial_images' | null
  image_attempted_count: number
  image_mirrored_count: number
  image_reused_count: number
  image_skipped_count: number
  image_truncated_count: number
} {
  const partial = result.skipped > 0 || result.truncated > 0
  return {
    status: partial ? 'partial' : 'completed',
    failure_reason: partial ? 'partial_images' : null,
    image_attempted_count: result.attempted,
    image_mirrored_count: result.mirrored,
    image_reused_count: result.reused,
    image_skipped_count: result.skipped,
    image_truncated_count: result.truncated,
  }
}

function selectBoundedInputs(
  inputs: MirrorInput[],
  maxDownloads: number,
): { selected: MirrorInput[]; truncated: number } {
  const groups: MirrorInput[][] = []
  const groupByPost = new Map<string, MirrorInput[]>()

  for (const input of inputs) {
    if (!input.sourcePostKey) {
      groups.push([input])
      continue
    }
    const existing = groupByPost.get(input.sourcePostKey)
    if (existing) {
      existing.push(input)
    } else {
      const group = [input]
      groupByPost.set(input.sourcePostKey, group)
      groups.push(group)
    }
  }

  const selected: MirrorInput[] = []
  const selectedUrls = new Set<string>()
  let truncated = 0

  for (const group of groups) {
    const newUrls = uniqueSourceUrls(group).filter((url) => !selectedUrls.has(url))
    if (selectedUrls.size + newUrls.length > maxDownloads) {
      truncated += group.length
      continue
    }
    selected.push(...group)
    newUrls.forEach((url) => selectedUrls.add(url))
  }

  return { selected, truncated }
}

function uniqueSourceUrls(inputs: MirrorInput[]): string[] {
  return Array.from(new Set(inputs.map((input) => input.sourceUrl)))
}

function extensionFor(contentType: string): string {
  if (contentType.includes('png')) return 'png'
  if (contentType.includes('webp')) return 'webp'
  if (contentType.includes('gif')) return 'gif'
  return 'jpg'
}
