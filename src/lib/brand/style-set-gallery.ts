/**
 * ENG-1546 — several style sets on one brand, one of them the default, each with topic tags.
 *
 * The gallery screen (ENG-1560) reads `listStyleSetGallery`. Tags the generator suggests are
 * returned and not written; `setStyleSetTags` is the accept. The default is one row across
 * carousel sets and video kits (`is_style_default`, migration 20261024_01).
 *
 * Service role only. The route re-checks the human (workspace owner or staff, then staff — brand
 * setup edits are staff-only) before it calls these. Every write is scoped to that workspace.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { isUuid } from '@/lib/brand/reference-sets'
import {
  listBrandStyleSets,
  type BrandStyleSetSummary,
} from '@/lib/brand/style-generations'
import {
  STYLE_SET_TOPIC_TAGS,
  StyleSetTagError,
  normalizeStyleSetTags,
  suggestStyleSetTags,
} from '@/lib/brand/style-set-tags'

export { STYLE_SET_TOPIC_TAGS, StyleSetTagError }

export interface StyleSetGalleryItem {
  id: string
  medium: 'carousel' | 'video'
  kind: string
  name: string
  /** Storage path of the cover. The screen signs it. Null when the set has no cover yet. */
  cover: { path: string } | null
  /** Tags the person has accepted. Empty until they accept. */
  tags: string[]
  isDefault: boolean
  /** Computed for this response. Not stored, and not copied onto `tags`. */
  suggestedTags: string[]
  origin: string
  status: string | null
}

export interface StyleSetGallery {
  sets: StyleSetGalleryItem[]
  fixedTags: readonly string[]
}

function moodOf(profile: unknown): string | null {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return null
  const mood = (profile as { mood?: unknown }).mood
  return typeof mood === 'string' ? mood : null
}

export function galleryItemFromSet(set: BrandStyleSetSummary): StyleSetGalleryItem {
  return {
    id: set.id,
    medium: set.medium,
    kind: set.kind,
    name: set.name,
    cover: set.coverPath ? { path: set.coverPath } : null,
    tags: set.topicTags,
    isDefault: set.isDefault,
    suggestedTags: suggestStyleSetTags({ name: set.name, mood: moodOf(set.styleProfile) }),
    origin: set.origin,
    status: set.status,
  }
}

/**
 * ENG-1653 / ENG-1656 — a carousel set is the default when it is the style the brand chose (Use
 * this style, `visual_identity.style_reference_set_id`), not when `is_style_default` says so: a
 * backfill set that flag to each brand's oldest set. Video kits keep their flag.
 */
export function withChosenCarouselDefault<T extends { id: string; medium: 'carousel' | 'video'; isDefault: boolean }>(
  sets: readonly T[],
  chosenSetId: string | null | undefined,
): T[] {
  return sets.map((set) => (set.medium === 'carousel' ? { ...set, isDefault: set.id === chosenSetId } : set))
}

/** What the chat agent reads so it can honour "use the Red Signal style". */
export function styleSetsPromptSection(sets: readonly BrandStyleSetSummary[]): string | null {
  if (sets.length === 0) return null
  const lines = sets.map((set) => {
    const tags = set.topicTags.length > 0 ? set.topicTags.join(', ') : 'none yet'
    return `- ${set.name}${set.isDefault ? ' (default)' : ''} — tags: ${tags}`
  })
  return [
    '## Style sets',
    'This brand keeps several style sets. When the operator names one ("use the Red Signal style"), pass style_set on generate_full_pipeline with that set\'s name. Otherwise omit style_set: the server matches the story\'s topic to these tags, and uses the default when nothing matches.',
    ...lines,
  ].join('\n')
}

export async function listStyleSetGallery(
  client: SupabaseClient,
  workspaceId: string,
): Promise<StyleSetGallery> {
  const sets = await listBrandStyleSets(client, workspaceId)
  return {
    sets: sets.map(galleryItemFromSet),
    fixedTags: STYLE_SET_TOPIC_TAGS,
  }
}

async function locateSet(
  client: SupabaseClient,
  workspaceId: string,
  setId: string,
): Promise<{ medium: 'carousel' | 'video'; name: string; styleProfile: unknown } | null> {
  if (!isUuid(workspaceId) || !isUuid(setId)) return null
  const { data, error } = await client
    .from('brand_style_sets')
    .select('id, medium, name, style_profile')
    .eq('id', setId)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (error) throw new Error(`style sets: could not read the set: ${error.message}`)
  const row = data as { medium?: string; name?: string; style_profile?: unknown } | null
  if (!row || (row.medium !== 'carousel' && row.medium !== 'video') || typeof row.name !== 'string') return null
  return { medium: row.medium, name: row.name, styleProfile: row.style_profile ?? null }
}

function tableFor(medium: 'carousel' | 'video'): 'brand_kit_reference_sets' | 'brand_reel_styles' {
  return medium === 'carousel' ? 'brand_kit_reference_sets' : 'brand_reel_styles'
}

/**
 * Suggestions for one set. Does not write `topic_tags`. `notes` is extra text the generator
 * already has (a mood line, a brief); it is not stored.
 */
export async function suggestTagsForStyleSet(
  client: SupabaseClient,
  workspaceId: string,
  setId: string,
  notes?: string | null,
): Promise<string[]> {
  const set = await locateSet(client, workspaceId, setId)
  if (!set) throw new StyleSetTagError('Style set not found', 404)
  return suggestStyleSetTags({ name: set.name, mood: moodOf(set.styleProfile), notes })
}

/** The tags the person accepted. Replaces the set's tags. Suggestions are not written here. */
export async function setStyleSetTags(
  client: SupabaseClient,
  workspaceId: string,
  setId: string,
  tags: unknown,
): Promise<string[]> {
  const set = await locateSet(client, workspaceId, setId)
  if (!set) throw new StyleSetTagError('Style set not found', 404)
  const accepted = normalizeStyleSetTags(tags)
  const { error } = await client
    .from(tableFor(set.medium))
    .update({ topic_tags: accepted, updated_at: new Date().toISOString() })
    .eq('id', setId)
    .eq('client_workspace_id', workspaceId)
  if (error) throw new Error(`style sets: could not save the tags: ${error.message}`)
  return accepted
}

/**
 * Marks this set as the brand's only default.
 *
 * The chosen row is set first. The database trigger then clears every other default in that
 * same statement, so a failed follow-up cannot leave the brand with none. The clears after it
 * cover a database that has the column and not the trigger yet, and they never touch this row.
 */
export async function setStyleSetDefault(
  client: SupabaseClient,
  workspaceId: string,
  setId: string,
): Promise<{ id: string; isDefault: true }> {
  const set = await locateSet(client, workspaceId, setId)
  if (!set) throw new StyleSetTagError('Style set not found', 404)
  const now = new Date().toISOString()
  const { error } = await client
    .from(tableFor(set.medium))
    .update({ is_style_default: true, updated_at: now })
    .eq('id', setId)
    .eq('client_workspace_id', workspaceId)
  if (error) throw new Error(`style sets: could not set the default: ${error.message}`)
  const clear = { is_style_default: false, updated_at: now }
  // ENG-1656: only rows still flagged. A wider clear could wipe a default another click set in
  // between, and it re-stamped `updated_at` on every set.
  const clearedCarousel = await client
    .from('brand_kit_reference_sets')
    .update(clear)
    .eq('client_workspace_id', workspaceId)
    .eq('is_style_default', true)
    .neq('id', setId)
  if (clearedCarousel.error) throw new Error(`style sets: could not clear the previous default: ${clearedCarousel.error.message}`)
  const clearedVideo = await client
    .from('brand_reel_styles')
    .update(clear)
    .eq('client_workspace_id', workspaceId)
    .eq('is_style_default', true)
    .neq('id', setId)
  if (clearedVideo.error) throw new Error(`style sets: could not clear the previous default: ${clearedVideo.error.message}`)
  return { id: setId, isDefault: true }
}
