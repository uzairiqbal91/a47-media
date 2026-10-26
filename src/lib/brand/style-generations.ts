/**
 * ENG-1540 — one "Make it mine" round and its A–E options.
 *
 * Tables: `brand_style_generations`, `brand_style_variations` (migration 20261022_01).
 * Adopting an option writes an ordinary reference set or video kit; this module records the round.
 * The gallery and the matcher read `brand_style_sets`.
 *
 * Service role only. A route re-checks the human (workspace owner or staff) before it calls these,
 * and every write is scoped to that workspace: a round or option in another workspace is "not
 * found", never a cross-tenant write (the same rule as `reference-sets.ts`).
 * A version's plan and preview paths are written once. Feedback, the charge pointer, and the
 * adopted set are the only fields a later write may set.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

import { isUuid } from '@/lib/brand/reference-sets'
import { styleRefineNoteSchema } from '@/lib/brand/style-generation-contract'
import { carouselNormalizedBoxSchema } from '@/lib/content/carousel-normalized-box'
import { INSTAGRAM_CAROUSEL_SAFE_ZONE_VERSION } from '@/lib/content/carousel-safe-areas'

export const STYLE_GENERATION_KINDS = ['image_carousel', 'video_carousel', 'mixed_carousel', 'reel'] as const
export type StyleGenerationKind = (typeof STYLE_GENERATION_KINDS)[number]

export const STYLE_VARIATION_LETTERS = ['A', 'B', 'C', 'D', 'E'] as const
export type StyleVariationLetter = (typeof STYLE_VARIATION_LETTERS)[number]

export const STYLE_GENERATION_STATUSES = ['running', 'ready', 'failed'] as const
export type StyleGenerationStatus = (typeof STYLE_GENERATION_STATUSES)[number]

/**
 * The option's charge, moved only by `style-set-billing.ts`. `settling` / `refunding` are the claim
 * before the money moves: a crash there is visible to ops, never silently "done".
 */
export const STYLE_CHARGE_STATUSES = ['held', 'settling', 'settled', 'refunding', 'refunded', 'indeterminate'] as const
export type StyleChargeStatus = (typeof STYLE_CHARGE_STATUSES)[number]

const zoneSchema = z.object({
  name: z.string().trim().min(1).max(40),
  box: carouselNormalizedBoxSchema,
})

const roleSchema = z.object({
  role: z.enum(['cover', 'middle', 'end']),
  /** Set on a middle slide: quote, list, photo, and the other middle types. */
  type: z.string().trim().min(1).max(40).optional(),
  zones: z.array(zoneSchema).min(1).max(12),
}).superRefine((role, ctx) => {
  if (role.role === 'middle' && !role.type) {
    ctx.addIssue({ code: 'custom', message: 'a middle slide names its type', path: ['type'] })
  }
  if (role.role !== 'middle' && role.type) {
    ctx.addIssue({ code: 'custom', message: 'only a middle slide has a type', path: ['type'] })
  }
})

/** The plan a variation stores. Versions never change this once it is written. */
export const brandStyleSpecSchema = z.object({
  version: z.literal(1),
  safeZoneVersion: z.literal(INSTAGRAM_CAROUSEL_SAFE_ZONE_VERSION),
  roles: z.array(roleSchema).min(1).max(12),
  palette: z.object({
    background: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    foreground: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  }),
  fonts: z.object({
    headingCatalogId: z.string().uuid(),
    bodyCatalogId: z.string().uuid(),
  }),
  mood: z.string().trim().min(1).max(80),
  /**
   * ENG-1545 — a version made from pinned notes: the version it starts from and the notes. Frozen
   * with the rest of the plan, so a retry of this version paints the same notes.
   */
  refine: z.object({
    fromVersion: z.number().int().min(1),
    notes: z.array(styleRefineNoteSchema).min(1).max(10),
    runOnA47: z.boolean().optional(),
  }).optional(),
}).superRefine((spec, ctx) => {
  const covers = spec.roles.filter((role) => role.role === 'cover')
  const ends = spec.roles.filter((role) => role.role === 'end')
  const middles = spec.roles.filter((role) => role.role === 'middle')
  if (covers.length !== 1) ctx.addIssue({ code: 'custom', message: 'a spec has one cover', path: ['roles'] })
  if (ends.length !== 1) ctx.addIssue({ code: 'custom', message: 'a spec has one end', path: ['roles'] })
  if (middles.length < 1) ctx.addIssue({ code: 'custom', message: 'a spec needs at least one middle type', path: ['roles'] })
  const middleTypes = middles.map((role) => role.type)
  if (new Set(middleTypes).size !== middleTypes.length) {
    ctx.addIssue({ code: 'custom', message: 'each middle type is named once', path: ['roles'] })
  }
})

export type BrandStyleSpec = z.infer<typeof brandStyleSpecSchema>

export const previewPathSchema = z.object({
  path: z.string().trim().min(1).max(500),
  label: z.string().trim().min(1).max(40).optional(),
})
export type StylePreviewPath = z.infer<typeof previewPathSchema>

const previewPathsSchema = z.array(previewPathSchema).max(20)

export interface StyleVariationLineage {
  letter: StyleVariationLetter
  version: number
  parent: { letter: StyleVariationLetter; version: number } | null
}

/** Version 1 has no parent. A later version names an earlier version of the same letter. */
export function assertVariationLineage(lineage: StyleVariationLineage): void {
  if (!Number.isInteger(lineage.version) || lineage.version < 1) {
    throw new StyleGenerationError('A version starts at 1', 400)
  }
  if (lineage.version === 1) {
    if (lineage.parent) throw new StyleGenerationError('The first version has no parent', 400)
    return
  }
  if (!lineage.parent) throw new StyleGenerationError('A redo names the version it started from', 400)
  if (lineage.parent.letter !== lineage.letter) {
    throw new StyleGenerationError('A redo stays on the same letter', 400)
  }
  if (!Number.isInteger(lineage.parent.version) || lineage.parent.version < 1 || lineage.parent.version >= lineage.version) {
    throw new StyleGenerationError('A redo starts from an earlier version', 400)
  }
}

/**
 * What a later write may change. The charge columns are absent on purpose: only the billing module
 * moves them, by conditional update, so "refunded once" cannot be undone from here.
 */
export interface StyleVariationMutable {
  pinnedFeedback?: string | null
  adoptedReferenceSetId?: string | null
  adoptedReelStyleId?: string | null
}

/** The columns a later write may set. spec, letter, version, parent, and previews are absent on purpose. */
export function variationUpdateColumns(patch: StyleVariationMutable): Record<string, unknown> {
  const columns: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if ('pinnedFeedback' in patch) {
    if (patch.pinnedFeedback != null && patch.pinnedFeedback.length > 2000) {
      throw new StyleGenerationError('Pinned feedback is at most 2000 characters', 400)
    }
    columns.pinned_feedback = patch.pinnedFeedback ?? null
  }
  if ('adoptedReferenceSetId' in patch) columns.adopted_reference_set_id = patch.adoptedReferenceSetId ?? null
  if ('adoptedReelStyleId' in patch) columns.adopted_reel_style_id = patch.adoptedReelStyleId ?? null
  if (patch.adoptedReferenceSetId && patch.adoptedReelStyleId) {
    throw new StyleGenerationError('A variation is adopted as one set', 400)
  }
  return columns
}

export class StyleGenerationError extends Error {
  constructor(message: string, readonly status: 400 | 404) {
    super(message)
    this.name = 'StyleGenerationError'
  }
}

export interface NewStyleVariation {
  letter: StyleVariationLetter
  version: number
  parentVariationId?: string | null
  parent?: { letter: StyleVariationLetter; version: number } | null
  spec: unknown
  previewPaths?: unknown
}

/** The row a version insert writes. Throws when the plan or the lineage is not one this table can store. */
export function variationInsertColumns(input: NewStyleVariation): {
  letter: StyleVariationLetter
  version: number
  parent_variation_id: string | null
  spec: BrandStyleSpec
  preview_paths: StylePreviewPath[]
} {
  if (!STYLE_VARIATION_LETTERS.includes(input.letter)) {
    throw new StyleGenerationError('A variation is a letter from A to E', 400)
  }
  assertVariationLineage({
    letter: input.letter,
    version: input.version,
    parent: input.parent ?? null,
  })
  if (input.version > 1 && input.parentVariationId && !isUuid(input.parentVariationId)) {
    throw new StyleGenerationError('The parent version was not found', 400)
  }
  if (input.version > 1 && !input.parentVariationId) {
    throw new StyleGenerationError('A redo names the version it started from', 400)
  }
  const spec = brandStyleSpecSchema.safeParse(input.spec)
  if (!spec.success) throw new StyleGenerationError('The style plan is not one this table can store', 400)
  const previews = previewPathsSchema.safeParse(input.previewPaths ?? [])
  if (!previews.success) throw new StyleGenerationError('A preview path is missing', 400)
  return {
    letter: input.letter,
    version: input.version,
    parent_variation_id: input.version === 1 ? null : input.parentVariationId ?? null,
    spec: spec.data,
    preview_paths: previews.data,
  }
}

export interface BrandStyleSetSummary {
  id: string
  workspaceId: string
  brandKitId: string | null
  medium: 'carousel' | 'video'
  kind: string
  name: string
  origin: string
  topicTags: string[]
  generatedVariationId: string | null
  styleProfile: unknown | null
  format: string | null
  /** A video kit's learning state (learning / ready / confirmed / failed). Null for a carousel set. */
  status: string | null
  /** ENG-1546 — the one set this brand uses when a story matches nothing else. */
  isDefault: boolean
  /** Storage path of the cover picture, for the gallery tile. Null when the set has none yet. */
  coverPath: string | null
  createdAt: string
  updatedAt: string
}

type StyleSetRow = {
  id: string
  client_workspace_id: string
  brand_kit_id: string | null
  medium: 'carousel' | 'video'
  kind: string
  name: string
  origin: string
  topic_tags: string[] | null
  generated_variation_id: string | null
  style_profile: unknown | null
  format: string | null
  status: string | null
  is_style_default?: boolean | null
  cover_path?: string | null
  created_at: string
  updated_at: string
}

/** One gallery row, from `brand_style_sets`. */
export function brandStyleSetFromRow(row: StyleSetRow): BrandStyleSetSummary {
  return {
    id: row.id,
    workspaceId: row.client_workspace_id,
    brandKitId: row.brand_kit_id,
    medium: row.medium,
    kind: row.kind,
    name: row.name,
    origin: row.origin,
    topicTags: row.topic_tags ?? [],
    generatedVariationId: row.generated_variation_id,
    styleProfile: row.style_profile,
    format: row.format,
    status: row.status ?? null,
    isDefault: row.is_style_default === true,
    coverPath: typeof row.cover_path === 'string' && row.cover_path.length > 0 ? row.cover_path : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function listBrandStyleSets(
  client: SupabaseClient,
  workspaceId: string,
): Promise<BrandStyleSetSummary[]> {
  if (!isUuid(workspaceId)) return []
  const { data, error } = await client
    .from('brand_style_sets')
    .select('id, client_workspace_id, brand_kit_id, medium, kind, name, origin, topic_tags, generated_variation_id, style_profile, format, status, created_at, updated_at, is_style_default, cover_path')
    .eq('client_workspace_id', workspaceId)
    .order('created_at', { ascending: false })
  if (error) throw new Error(`style sets: could not list the brand's sets: ${error.message}`)
  return ((data ?? []) as StyleSetRow[]).map(brandStyleSetFromRow)
}

export async function insertStyleVariation(
  client: SupabaseClient,
  workspaceId: string,
  generationId: string,
  input: NewStyleVariation,
): Promise<{ id: string }> {
  if (!isUuid(workspaceId) || !isUuid(generationId)) throw new StyleGenerationError('The round was not found', 404)
  const columns = variationInsertColumns(input)
  const { data: round, error: roundError } = await client
    .from('brand_style_generations')
    .select('id')
    .eq('id', generationId)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (roundError) throw new Error(`style variations: could not read the round: ${roundError.message}`)
  if (!round) throw new StyleGenerationError('The round was not found', 404)
  const { data, error } = await client
    .from('brand_style_variations')
    .insert({ generation_id: generationId, ...columns })
    .select('id')
    .single()
  // The code travels with it: a 23505 is a second click on the same version, not a failure.
  if (error || !data) throw Object.assign(new Error(`style variations: could not store the option: ${error?.message ?? 'no row'}`), { code: error?.code })
  return data as { id: string }
}

export async function updateStyleVariation(
  client: SupabaseClient,
  workspaceId: string,
  variationId: string,
  patch: StyleVariationMutable,
): Promise<void> {
  if (!isUuid(workspaceId) || !isUuid(variationId)) throw new StyleGenerationError('The option was not found', 404)
  const columns = variationUpdateColumns(patch)
  const { data: option, error: optionError } = await client
    .from('brand_style_variations')
    .select('id, brand_style_generations!inner(client_workspace_id)')
    .eq('id', variationId)
    .eq('brand_style_generations.client_workspace_id', workspaceId)
    .maybeSingle()
  if (optionError) throw new Error(`style variations: could not read the option: ${optionError.message}`)
  if (!option) throw new StyleGenerationError('The option was not found', 404)
  const { error } = await client.from('brand_style_variations').update(columns).eq('id', variationId)
  if (error) throw new Error(`style variations: could not update the option: ${error.message}`)
}
