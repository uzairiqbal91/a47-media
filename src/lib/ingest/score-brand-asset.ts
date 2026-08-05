import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { callOpenRouterVision, GEMINI_FLASH_MODEL, parseAIResponse } from '@/lib/ai/openrouter'
import { BRAND_KIT_BUCKET } from './mirror-images'

/**
 * #345 — score each brand reference image for TEXT DENSITY, so the read gate can keep text-heavy
 * refs (screenshots, headline/quote cards, memes, busy YouTube thumbnails) OUT of Seedream's
 * reference-image conditioning.
 *
 * WHY: Seedream imitates the letterforms it sees in a reference image, leaking unreadable "ghost
 * text" into the generated field. #340 was only a read-time heuristic (YouTube-last, in
 * `loadClientImageBranding`) and busy IG posts slipped past it. This is the real per-asset signal.
 *
 * ─── Best-effort, NON-THROWING, exactly like store-visual-identity.ts ───
 *
 * A scoring failure must never fail an ingest whose images are already mirrored. An unscored asset
 * stays `is_usable = NULL`, and the read gate FAILS OPEN on NULL (an unscored ref is still usable),
 * so a total scorer outage degrades to today's behavior — never to an empty reference set.
 *
 * ─── One implementation, three callers ───
 *
 * Wired into the Apify webhook (happy path), the ingest-reconcile cron (parity — "a reconciler that
 * drifts from the path it reconciles is a second implementation of the bug"), and the direct staff
 * upload POST. Only `kind='image'` assets are scored: logos are painted INTO the output, never used
 * as a style ref, so scoring them would be wasted spend.
 */

const scoreSchema = z.object({
  text_density: z.number().min(0).max(1),
})

export const MAX_USABLE_TEXT_DENSITY = 0.15
export const isUsableAiImageReference = (textDensity: number): boolean =>
  textDensity <= MAX_USABLE_TEXT_DENSITY

const SCORE_SYSTEM = `You are grading a single image for use as a STYLE reference fed to an image generator. Judge ONLY how much readable text it contains.

Return ONLY minified JSON: {"text_density": <number 0..1>}
- text_density: the fraction of the image occupied by readable text, letterforms, captions, headlines, watermarks, or text-bearing logos. 0 = no text at all; 1 = the image is almost entirely text.

No prose, no markdown, no code fences.`

/** Bound cost + the caller's 300s Vercel budget: score at most this many assets per run, a few at
 *  a time, with a tight per-image timeout. Whatever does not finish stays NULL (fail-open). */
const MAX_ASSETS_TO_SCORE = 16
const SCORE_CONCURRENCY = 4
const PER_IMAGE_TIMEOUT_MS = 25_000

interface ScorableAsset {
  id: string
  storage_path: string
}

/** Score a concrete set of asset rows (already selected by the caller). Signs in one batch, scores
 *  with bounded concurrency, writes each result independently. Never throws. */
export async function scoreBrandKitAssets(
  service: SupabaseClient,
  assets: ScorableAsset[],
): Promise<void> {
  const batch = assets.slice(0, MAX_ASSETS_TO_SCORE)
  if (batch.length === 0) return

  try {
    const { data: signedList } = await service.storage
      .from(BRAND_KIT_BUCKET)
      .createSignedUrls(
        batch.map((a) => a.storage_path),
        3600,
      )
    const urlByPath = new Map(
      ((signedList ?? []) as Array<{ path?: string; signedUrl?: string; error?: unknown }>)
        .filter((s) => s.signedUrl && !s.error)
        .map((s) => [s.path as string, s.signedUrl as string]),
    )

    // Bounded worker pool over the batch — a shared cursor, SCORE_CONCURRENCY workers.
    let next = 0
    const worker = async () => {
      while (next < batch.length) {
        const asset = batch[next++]
        const url = urlByPath.get(asset.storage_path)
        if (!url) continue
        await scoreOne(service, asset.id, url)
      }
    }
    await Promise.all(Array.from({ length: Math.min(SCORE_CONCURRENCY, batch.length) }, worker))
  } catch (e) {
    console.error('[score-brand-asset] batch scoring failed (assets unscored):', (e as Error).message)
  }
}

async function scoreOne(service: SupabaseClient, id: string, signedUrl: string): Promise<void> {
  try {
    const raw = await callOpenRouterVision(SCORE_SYSTEM, [{ url: signedUrl }], 'Grade this image.', {
      model: GEMINI_FLASH_MODEL,
      temperature: 0,
      // Gemini 3.6 Flash requires reasoning tokens. A 150-token ceiling can be exhausted before
      // the tiny JSON answer is emitted (live probe: ~600 reasoning tokens for one image).
      maxTokens: 1024,
      timeout: PER_IMAGE_TIMEOUT_MS,
    })
    const parsed = scoreSchema.safeParse(parseAIResponse(raw))
    if (!parsed.success) return // leave NULL — fail-open
    await service
      .from('brand_kit_assets')
      .update({
        text_density: parsed.data.text_density,
        is_usable: isUsableAiImageReference(parsed.data.text_density),
      })
      .eq('id', id)
  } catch (e) {
    // Per-asset best-effort: a timeout / vision error leaves this one NULL, the rest proceed.
    console.warn('[score-brand-asset] one asset failed to score (left unscored):', (e as Error).message)
  }
}

/**
 * Score every UNSCORED image asset for an ingest run. Idempotent — filters `is_usable IS NULL`, so a
 * webhook + reconcile double-delivery does not re-spend on already-scored assets. Best-effort.
 */
export async function scoreIngestRunAssets(service: SupabaseClient, ingestRunId: string): Promise<void> {
  try {
    const { data } = await service
      .from('brand_kit_assets')
      .select('id, storage_path')
      .eq('ingest_run_id', ingestRunId)
      .eq('kind', 'image')
      .is('is_usable', null)
      .limit(MAX_ASSETS_TO_SCORE)
    await scoreBrandKitAssets(service, (data ?? []) as ScorableAsset[])
  } catch (e) {
    console.error('[score-brand-asset] ingest-run scoring failed (ingest unaffected):', (e as Error).message)
  }
}

/**
 * Score a single directly-uploaded asset, found by its content address (brand kit + sha1). The
 * upload route persists via `persistAsset` (which returns no id), so we resolve the row here.
 * Best-effort — the upload succeeds regardless.
 */
export async function scoreUploadedBrandAsset(
  service: SupabaseClient,
  input: { brandKitId: string; sha1: string },
): Promise<void> {
  try {
    const { data } = await service
      .from('brand_kit_assets')
      .select('id, storage_path')
      .eq('brand_kit_id', input.brandKitId)
      .eq('sha1', input.sha1)
      .maybeSingle()
    if (data) await scoreBrandKitAssets(service, [data as ScorableAsset])
  } catch (e) {
    console.error('[score-brand-asset] uploaded-asset scoring failed (upload unaffected):', (e as Error).message)
  }
}
