import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { callOpenRouterVision, GEMINI_FLASH_MODEL, parseAIResponse } from '@/lib/ai/openrouter'
import { BRAND_KIT_BUCKET } from './mirror-images'
import { STYLE_SET_STORAGE_LIKE } from '@/lib/content/carousel-style-reference-clean'
import { parseStyleReferenceAssignments, type StyleReferenceAssignment } from './style-reference-roles'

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
 * stays `text_density = NULL`, and the read gate FAILS OPEN on NULL (an unscored ref is still
 * usable), so a total scorer outage degrades to today's behavior — never to an empty reference set.
 *
 * ─── One implementation, four callers ───
 *
 * Wired into the Apify webhook (happy path), the ingest-reconcile cron (parity — "a reconciler that
 * drifts from the path it reconciles is a second implementation of the bug"), the direct staff
 * upload POST, and — ENG-709 — the background cron that finishes what the 16-per-run cap left
 * unscored. Only `kind='image'` assets are scored: logos are painted INTO the output, never used
 * as a style ref, so scoring them would be wasted spend. "Unscored" means `text_density IS NULL`
 * for every caller.
 *
 * ─── What a score WRITES (ENG-705 / ENG-709) ───
 *
 * `text_density` is always recorded, and `text_density_checked_at` stamps every attempt — scored
 * or not — so a picture the model cannot read is retried on a slow cadence, not every minute.
 * `is_usable` is written only when it is still NULL, and the write itself carries that predicate:
 * a person who switched the eye in the meantime has made a call the scorer must not overrule.
 * When the score switches a picture OFF, any Cover / Content / Ending role it held is dropped —
 * by the DATABASE, with the flag (migration 20260917_03): "switched off for AI" meant nothing to
 * the carousel path until then (Saqib's neon poster, 2026-09-16). This module's part is the
 * record: it reads each kit's style selection BEFORE it flags anything, because afterwards there
 * is nothing left to read, and names which kit lost which picture — a role, a carousel slide, a
 * single seed — in its result.
 */

const scoreSchema = z.object({
  text_density: z.number().min(0).max(1),
})

export const MAX_USABLE_TEXT_DENSITY = 0.15
export const isUsableAiImageReference = (textDensity: number): boolean =>
  textDensity <= MAX_USABLE_TEXT_DENSITY

/** The usage-meter tag for a score reached from the background cron, so its spend can be read apart. */
export const BACKLOG_SCORE_USAGE_TAG = 'brand-asset.text-density-backlog'

const SCORE_SYSTEM = `You are grading a single image for use as a STYLE reference fed to an image generator. Judge ONLY how much readable text it contains.

Return ONLY minified JSON: {"text_density": <number 0..1>}
- text_density: the fraction of the image occupied by readable text, letterforms, captions, headlines, watermarks, or text-bearing logos. 0 = no text at all; 1 = the image is almost entirely text.

No prose, no markdown, no code fences.`

/** Bound cost + the caller's 300s Vercel budget: score at most this many assets per run, a few at
 *  a time, with a tight per-image timeout. Whatever does not finish stays NULL (fail-open). */
export const MAX_ASSETS_TO_SCORE = 16
const SCORE_CONCURRENCY = 4
const PER_IMAGE_TIMEOUT_MS = 25_000

/**
 * The background pass leaves a scrape alone for this long after its pictures land: the webhook /
 * reconcile path scores the first sixteen itself, and two scorers on one fresh run would pay twice.
 */
export const BACKLOG_MIN_AGE_MS = 10 * 60 * 1000
/** A picture the model could not read is tried again this much later, not every minute. */
export const BACKLOG_RETRY_AFTER_MS = 24 * 60 * 60 * 1000

interface ScorableAsset {
  id: string
  storage_path: string
  /** Needed to drop a style role the picture held when the score switches it off. */
  client_workspace_id: string | null
  /** The eye as it stands; a human's choice (non-NULL) is never overruled by a score. */
  is_usable: boolean | null
}

export type ScoreBatchResult = Readonly<{
  /** Assets the caller handed over (after the per-run cap). */
  picked: number
  /** Scores that were written. */
  scored: number
  /** Of those, pictures the score switched OFF. */
  switchedOff: number
  /** Of those, pictures that lost a Cover / Content / Ending role because of it. */
  rolesDropped: number
  /**
   * Which kits lost which pictures from their style selection — a role in a seed set, a slide of
   * a chosen carousel, the one picture of a single seed — with the selection's kind. The cron runs
   * across every workspace, so a count alone cannot be traced.
   */
  droppedFromSelectionIn: ReadonlyArray<DroppedFromSelection>
  /** Set when the pass could not even select its rows — so a caller never reads a failure as "drained". */
  error?: string
}>
export type DroppedFromSelection = { workspaceId: string; kind: string | null; assetIds: string[]; roles: StyleReferenceAssignment[] }
/** The result while it is being built: writable, with a writable list to push into. */
type MutableScoreBatchResult = Omit<{ -readonly [K in keyof ScoreBatchResult]: ScoreBatchResult[K] }, 'droppedFromSelectionIn'> & {
  droppedFromSelectionIn: DroppedFromSelection[]
}

const SCORABLE_COLUMNS = 'id, storage_path, client_workspace_id, is_usable'
/**
 * ENG-788 — a picture inside a reference SET is never scored: carousel slides are text-heavy by
 * design and the set's own per-slide eye is the only way one goes dark. The selectors anti-join
 * the set items (a left embed filtered to null), so a member never even reaches the model.
 */
const SET_MEMBERSHIP_EMBED = 'brand_kit_reference_set_items!left(asset_id)'
const SCORABLE_COLUMNS_OUTSIDE_SETS = `${SCORABLE_COLUMNS}, ${SET_MEMBERSHIP_EMBED}`
const NOT_IN_A_SET = ['brand_kit_reference_set_items', null] as const

/** Score a concrete set of asset rows (already selected by the caller). Signs in one batch, scores
 *  with bounded concurrency, writes each result independently. Never throws. */
export async function scoreBrandKitAssets(
  service: SupabaseClient,
  assets: ScorableAsset[],
  options: { usageTag?: string } = {},
): Promise<ScoreBatchResult> {
  const batch = assets.slice(0, MAX_ASSETS_TO_SCORE)
  const result: MutableScoreBatchResult = { picked: batch.length, scored: 0, switchedOff: 0, rolesDropped: 0, droppedFromSelectionIn: [] }
  if (batch.length === 0) return result

  /** Pictures this batch switched off, by workspace. */
  const switchedOffByWorkspace = new Map<string, string[]>()
  // The style selection each kit holds BEFORE any flag lands. The database strips a picture the
  // moment it is switched off (migration 20260917_03), so a read after the flags would find
  // nothing to report; the record of which kit lost what comes from this snapshot.
  const selectionsBefore = await readStyleSelections(service, Array.from(new Set(batch.map((a) => a.client_workspace_id).filter((id): id is string => Boolean(id)))))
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
        if (!url) {
          await markAttempted(service, asset.id)
          continue
        }
        const outcome = await scoreOne(service, asset, url, options.usageTag)
        if (!outcome) continue
        result.scored += 1
        if (outcome.switchedOff) result.switchedOff += 1
        if (outcome.switchedOff && asset.client_workspace_id) {
          const list = switchedOffByWorkspace.get(asset.client_workspace_id) ?? []
          list.push(asset.id)
          switchedOffByWorkspace.set(asset.client_workspace_id, list)
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(SCORE_CONCURRENCY, batch.length) }, worker))
  } catch (e) {
    console.error('[score-brand-asset] batch scoring failed (assets unscored):', (e as Error).message)
  }

  // ENG-705 — switched off for AI means it cannot be in the style selection or hold a role,
  // whoever switched it. The database dropped it with the flag; what is left to do is say so.
  // Named, not only counted: this runs across every workspace, live clients included, and a kit
  // that lost its Cover — or a slide of its chosen carousel — overnight must be findable from the
  // cron's own record.
  for (const [workspaceId, assetIds] of switchedOffByWorkspace) {
    const selection = selectionsBefore.get(workspaceId)
    if (!selection) continue
    const off = new Set(assetIds)
    const droppedIds = selection.assetIds.filter((id) => off.has(id))
    if (droppedIds.length === 0) continue
    const roles = selection.roles.filter((role) => off.has(role.asset_id))
    result.droppedFromSelectionIn.push({ workspaceId, kind: selection.kind, assetIds: droppedIds, roles })
    console.warn('[score-brand-asset] text-heavy pictures left a style selection:', { workspaceId, kind: selection.kind, assetIds: droppedIds, roles })
  }
  result.rolesDropped = result.droppedFromSelectionIn.reduce((total, kit) => total + kit.roles.length, 0)
  return result
}

type StyleSelection = { kind: string | null; assetIds: string[]; roles: StyleReferenceAssignment[] }

/** Each kit's style selection as it stands — read before the flags land. Kits with no selection are absent. */
async function readStyleSelections(service: SupabaseClient, workspaceIds: string[]): Promise<Map<string, StyleSelection>> {
  const selections = new Map<string, StyleSelection>()
  if (workspaceIds.length === 0) return selections
  // Only the selection, not the whole identity (the cached profile alone runs to kilobytes).
  const { data, error } = await service
    .from('brand_kits')
    .select('client_workspace_id, kind:visual_identity->>style_reference_kind, ids:visual_identity->style_reference_asset_ids, roles:visual_identity->style_reference_assignments')
    .in('client_workspace_id', workspaceIds)
  if (error) {
    console.warn('[score-brand-asset] could not read style selections before scoring (report may undercount):', error.message)
    return selections
  }
  for (const row of (data ?? []) as Array<{ client_workspace_id: string; kind: unknown; ids: unknown; roles: unknown }>) {
    const assetIds = Array.isArray(row.ids) ? (row.ids as unknown[]).filter((id): id is string => typeof id === 'string') : []
    if (assetIds.length === 0) continue
    selections.set(row.client_workspace_id, {
      kind: typeof row.kind === 'string' ? row.kind : null,
      assetIds,
      roles: parseStyleReferenceAssignments(row.roles),
    })
  }
  return selections
}

/** Stamp an attempt that wrote no score, so the backlog pass does not pick the row again at once. */
async function markAttempted(service: SupabaseClient, id: string): Promise<void> {
  const { error } = await service
    .from('brand_kit_assets')
    .update({ text_density_checked_at: new Date().toISOString() })
    .eq('id', id)
  if (error) console.warn('[score-brand-asset] could not stamp the attempt:', error.message)
}

async function scoreOne(
  service: SupabaseClient,
  asset: ScorableAsset,
  signedUrl: string,
  usageTag: string | undefined,
): Promise<{ switchedOff: boolean } | null> {
  try {
    const raw = await callOpenRouterVision(SCORE_SYSTEM, [{ url: signedUrl }], 'Grade this image.', {
      model: GEMINI_FLASH_MODEL,
      temperature: 0,
      // Gemini 3.6 Flash requires reasoning tokens. A 150-token ceiling can be exhausted before
      // the tiny JSON answer is emitted (live probe: ~600 reasoning tokens for one image).
      maxTokens: 1024,
      timeout: PER_IMAGE_TIMEOUT_MS,
      // One attempt per picture: the default three retries make a bad picture cost 3 × 25 s, and
      // 16 of those over four workers (≈ 300 s) overrun the route budget the batch was sized for.
      // A picture that fails is stamped and comes round again a day later.
      maxRetries: 1,
      ...(usageTag ? { tag: usageTag } : {}),
    })
    const parsed = scoreSchema.safeParse(parseAIResponse(raw))
    if (!parsed.success) {
      await markAttempted(service, asset.id)
      return null // leave NULL — fail-open
    }
    const usable = isUsableAiImageReference(parsed.data.text_density)
    const checkedAt = new Date().toISOString()
    const decidesUsable = asset.is_usable === null || asset.is_usable === undefined
    if (decidesUsable) {
      // The predicate is on the WRITE, not only on the snapshot: a person who toggled the eye
      // between the read and this write keeps their choice, and this call records the number only.
      const { data: matched, error } = await service
        .from('brand_kit_assets')
        .update({ text_density: parsed.data.text_density, text_density_checked_at: checkedAt, is_usable: usable })
        .eq('id', asset.id)
        .is('is_usable', null)
        .select('id')
      if (error) throw new Error(error.message)
      if ((matched ?? []).length > 0) return { switchedOff: !usable }
    }
    const { error } = await service
      .from('brand_kit_assets')
      .update({ text_density: parsed.data.text_density, text_density_checked_at: checkedAt })
      .eq('id', asset.id)
    if (error) throw new Error(error.message)
    return { switchedOff: false }
  } catch (e) {
    // Per-asset best-effort: a timeout / vision error / failed write leaves this one as it was,
    // the rest proceed. A failed write must not drop a role for a flag that never landed.
    console.warn('[score-brand-asset] one asset failed to score (left unscored):', (e as Error).message)
    await markAttempted(service, asset.id)
    return null
  }
}

/**
 * Score every UNSCORED image asset for an ingest run. Idempotent — filters `text_density IS NULL`,
 * so a webhook + reconcile double-delivery does not re-spend on already-scored assets. Best-effort.
 */
export async function scoreIngestRunAssets(service: SupabaseClient, ingestRunId: string): Promise<void> {
  try {
    const { data } = await service
      .from('brand_kit_assets')
      .select(SCORABLE_COLUMNS_OUTSIDE_SETS)
      .eq('ingest_run_id', ingestRunId)
      .eq('kind', 'image')
      .is('text_density', null)
      .is(...NOT_IN_A_SET)
      .limit(MAX_ASSETS_TO_SCORE)
    await scoreBrandKitAssets(service, (data ?? []) as ScorableAsset[])
  } catch (e) {
    console.error('[score-brand-asset] ingest-run scoring failed (ingest unaffected):', (e as Error).message)
  }
}

/**
 * ENG-709 — the background pass. Picks the oldest scraped pictures that were never scored
 * (`text_density IS NULL`, whatever the eye says: a human's choice is kept, the density is still
 * recorded), across every workspace, one capped batch per call, leaving fresh scrapes to their own
 * scorer and pictures that failed recently to a later day. The cron calls this every five minutes
 * until it returns `picked: 0`.
 */
export async function scoreUnscoredBrandAssets(
  service: SupabaseClient,
  now: Date = new Date(),
): Promise<ScoreBatchResult> {
  try {
    const { data, error } = await service
      .from('brand_kit_assets')
      .select(SCORABLE_COLUMNS_OUTSIDE_SETS)
      .eq('kind', 'image')
      // Scraped AND uploaded: an upload whose upload-time score timed out is the same failure
      // shape (a text-heavy poster, never scored, free to be Cover). The age fence and the
      // attempt stamp keep this pass off a fresh upload its own scorer is still on.
      .is('text_density', null)
      .is(...NOT_IN_A_SET)
      // ENG-2416 — a style round's painted slides are its previews, never graded as brand pictures.
      .not('storage_path', 'like', STYLE_SET_STORAGE_LIKE)
      .lt('created_at', new Date(now.getTime() - BACKLOG_MIN_AGE_MS).toISOString())
      .or(`text_density_checked_at.is.null,text_density_checked_at.lt.${new Date(now.getTime() - BACKLOG_RETRY_AFTER_MS).toISOString()}`)
      .order('created_at', { ascending: true })
      .limit(MAX_ASSETS_TO_SCORE)
    if (error) throw new Error(error.message)
    return await scoreBrandKitAssets(service, (data ?? []) as ScorableAsset[], { usageTag: BACKLOG_SCORE_USAGE_TAG })
  } catch (e) {
    console.error('[score-brand-asset] backlog scoring failed (will retry next tick):', (e as Error).message)
    return { picked: 0, scored: 0, switchedOff: 0, rolesDropped: 0, droppedFromSelectionIn: [], error: (e as Error).message }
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
      .select(SCORABLE_COLUMNS_OUTSIDE_SETS)
      .eq('brand_kit_id', input.brandKitId)
      .eq('sha1', input.sha1)
      // ENG-2173: only an uploaded single picture, and only once. A logo, a picture read from the
      // website or social pages, a set slide or a picture already scored is never graded here.
      .eq('kind', 'image')
      .is('ingest_run_id', null)
      .is('text_density', null)
      .is(...NOT_IN_A_SET)
      .maybeSingle()
    if (data) await scoreBrandKitAssets(service, [data as ScorableAsset])
  } catch (e) {
    console.error('[score-brand-asset] uploaded-asset scoring failed (upload unaffected):', (e as Error).message)
  }
}
