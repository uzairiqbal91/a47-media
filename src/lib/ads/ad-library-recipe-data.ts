import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { formatPublisherDisplayName } from '@/lib/clients/publisher-display-name'
import { planAdBrief } from '../../../scripts/ad-research/breakdown-recipe.mjs'
import { signAdFiles } from './ad-library-data'
import {
  applyLines,
  approvalOf,
  currentLines,
  parseStoredLines,
  type RecipeReview,
} from './ad-library-recipe-review'
import { AD_VERDICTS, type AdVerdict } from './ad-review-view'

/**
 * ENG-1942 / ENG-2019 — reads recipes and their Keep / Fix / Drop reviews (`ad_recipe_reviews`) for
 * the staff-only pages. Server only: call it with the service client AFTER the `is_staff` gate.
 *
 * `ad_recipe_reviews` (and `ad_breakdowns`) exist on staging only. Code reaches production before
 * their migrations, so every reader here logs and falls back when a table is missing: no reviews
 * means no recipe counts as kept, so nothing is offered to the ad planner.
 */

const MAX_ROWS = 5000

interface DbReview {
  id: string
  ad_item_id: string
  verdict: string
  comment: string | null
  lines: unknown
  recipe_updated_at: string
  reviewer_id: string | null
  created_at: string
}

async function reviewerNames(service: SupabaseClient, ids: string[]): Promise<Map<string, string | null>> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return new Map()
  const { data } = await service.from('publishers').select('id, display_name, name').in('id', unique)
  return new Map(
    ((data ?? []) as Array<{ id: string; display_name: string | null; name: string | null }>).map((p) => [
      p.id,
      formatPublisherDisplayName(p) || null,
    ]),
  )
}

export interface RecipeReviewsResult {
  reviews: RecipeReview[]
  /** False when the table can't be read (not on this database yet). */
  available: boolean
}

/** Recipe reviews, newest first. Pass an ad id for one recipe's reviews, or none for all. */
export async function loadRecipeReviews(service: SupabaseClient, adItemId?: string): Promise<RecipeReviewsResult> {
  let q = service
    .from('ad_recipe_reviews')
    .select('id, ad_item_id, verdict, comment, lines, recipe_updated_at, reviewer_id, created_at')
    .order('created_at', { ascending: false })
    .limit(MAX_ROWS)
  if (adItemId) q = q.eq('ad_item_id', adItemId)
  const { data, error } = await q
  if (error) {
    console.warn('[ads] ad_recipe_reviews not readable, treating every recipe as not checked:', error.message)
    return { reviews: [], available: false }
  }
  const rows = ((data ?? []) as DbReview[]).filter((r) => (AD_VERDICTS as readonly string[]).includes(r.verdict))
  const names = await reviewerNames(service, rows.flatMap((r) => (r.reviewer_id ? [r.reviewer_id] : [])))
  return {
    available: true,
    reviews: rows.map((r) => ({
      id: r.id,
      adItemId: r.ad_item_id,
      verdict: r.verdict as AdVerdict,
      comment: r.comment ?? '',
      lines: parseStoredLines(r.lines),
      recipeUpdatedAt: r.recipe_updated_at,
      reviewerName: r.reviewer_id ? (names.get(r.reviewer_id) ?? null) : null,
      createdAt: r.created_at,
    })),
  }
}

/**
 * The plan_ad brief that was approved, or null when the recipe isn't kept (or has no brief).
 * Rebuilt from the recipe with the kept lines (ENG-1881 `planAdBrief`), so a Fix's edits are what
 * the ad planner gets.
 */
export function approvedBrief(
  recipe: Record<string, unknown>,
  latest: RecipeReview | null,
  recipeUpdatedAt: string | null,
  deep: { whatToKeep: string[]; updatedAt: string } | null = null,
): Record<string, unknown> | null {
  if (approvalOf(latest, recipeUpdatedAt) !== 'kept') return null
  // ENG-2484: a kept recipe also passes its deep breakdown's "what to keep" lines, claim-filtered, but
  // only lines that were there when the person kept it: a deep breakdown rebuilt after the Keep is unreviewed.
  const reviewedAt = latest ? Date.parse(latest.createdAt) : NaN
  const whatToKeep = deep && Date.parse(deep.updatedAt) <= reviewedAt ? deep.whatToKeep : []
  try {
    const plan = planAdBrief(applyLines(recipe, currentLines(recipe, latest)) as never, { whatToKeep }) as { brief: Record<string, unknown> | null }
    return plan.brief ?? null
  } catch (error) {
    console.error('[ads] rebuilding the approved brief failed:', error instanceof Error ? error.message : error)
    return null
  }
}

export interface RecipeListItem {
  adItemId: string
  advertiser: string | null
  category: string
  source: string
  mediaType: string | null
  kind: string | null
  lengthSeconds: number | null
  templateName: string | null
  updatedAt: string
  /** The first shot's frame (or the ad's first image), for the list thumbnail. */
  thumbPath: string | null
}

/** Every recipe with its ad's facts, newest recipe first. Empty when `ad_breakdowns` isn't there. */
export async function loadRecipeList(service: SupabaseClient): Promise<{ items: RecipeListItem[]; error: string | null }> {
  const { data, error } = await service
    .from('ad_breakdowns')
    .select('ad_item_id, updated_at, kind:recipe->>kind, length:recipe->>lengthSeconds, template:recipe->template->>name, shot:recipe->shots->0->>frame, still:recipe->frames->0->>frame')
    .order('updated_at', { ascending: false })
    .limit(MAX_ROWS)
  if (error) {
    console.warn('[ads] ad_breakdowns not readable, showing no recipes:', error.message)
    return { items: [], error: null }
  }
  type Row = { ad_item_id: string; updated_at: string; kind: string | null; length: string | null; template: string | null; shot: string | null; still: string | null }
  const rows = (data ?? []) as Row[]
  if (rows.length === 0) return { items: [], error: null }
  const { data: ads, error: adsError } = await service
    .from('ad_library_items')
    .select('id, advertiser, category, source, media_type')
    .in('id', rows.map((r) => r.ad_item_id))
  if (adsError) {
    console.error('[ads] ad_library_items read failed:', adsError.message)
    return { items: [], error: 'The recipes could not be read. Try again in a minute.' }
  }
  type Ad = { id: string; advertiser: string | null; category: string; source: string; media_type: string | null }
  const byId = new Map(((ads ?? []) as Ad[]).map((a) => [a.id, a]))
  const items = rows.flatMap((r) => {
    const ad = byId.get(r.ad_item_id)
    if (!ad) return []
    const length = r.length == null ? null : Number(r.length)
    return [
      {
        adItemId: r.ad_item_id,
        advertiser: ad.advertiser,
        category: ad.category,
        source: ad.source,
        mediaType: ad.media_type,
        kind: r.kind,
        lengthSeconds: Number.isFinite(length) ? length : null,
        templateName: r.template,
        updatedAt: r.updated_at,
        thumbPath: r.shot ?? r.still ?? null,
      },
    ]
  })
  return { items, error: null }
}

/** Signed links for every `frame` path in a recipe's shots or images. */
export async function signRecipeFrames(service: SupabaseClient, recipe: Record<string, unknown>): Promise<Map<string, string>> {
  const items = [...(Array.isArray(recipe.shots) ? recipe.shots : []), ...(Array.isArray(recipe.frames) ? recipe.frames : [])]
  const paths = items.flatMap((s) => (s && typeof s === 'object' && typeof (s as { frame?: unknown }).frame === 'string' ? [(s as { frame: string }).frame] : []))
  return signAdFiles(service, paths)
}
