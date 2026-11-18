/**
 * ENG-1546 — several style sets on one brand, one of them the default, each with topic tags.
 *
 * The gallery screen (ENG-1560) reads `listStyleSetGallery`. Tags the generator suggests are
 * returned and not written; `setStyleSetTags` is the accept. Each kind keeps its own default
 * (ENG-1708, migration 20261027_01): image carousels, video carousels and reels.
 *
 * Service role only. The route re-checks the human (workspace owner or staff, then staff — brand
 * setup edits are staff-only) before it calls these. Every write is scoped to that workspace.
 */
import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import { resolveCarouselStyleProfile } from '@/lib/content/carousel-style-profile'
import type { SupabaseClient } from '@supabase/supabase-js'

import { ReferenceSetError, isUuid, selectReferenceSetAsStyle } from '@/lib/brand/reference-sets'
import { setVideoKitDefault } from '@/lib/clip-reel/video-kit-store'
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
  /**
   * ENG-1549 — carousels painted in this set open with a matching video cover. Null when the set
   * cannot have one (a video look, or a set the generator did not make).
   */
  videoCover: boolean | null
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
    videoCover: null,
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

/** ENG-1708 — the three kinds that each keep a default, as the Styles screen names them. */
export function styleSetKindLabel(set: { medium: 'carousel' | 'video'; kind: string }): string {
  if (set.medium === 'carousel') return 'image carousels'
  return set.kind === 'reel' ? 'reels' : 'video carousels'
}

/** The brand's chosen carousel style (`visual_identity.style_reference_set_id`), or null. */
export async function brandChosenSetId(client: SupabaseClient, workspaceId: string): Promise<string | null> {
  if (!isUuid(workspaceId)) return null
  try {
    const { data, error } = await client
      .from('brand_kits')
      .select('visual_identity')
      .eq('client_workspace_id', workspaceId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    const id = (data as { visual_identity?: { style_reference_set_id?: unknown } | null } | null)?.visual_identity?.style_reference_set_id
    return typeof id === 'string' ? id : null
  } catch (error) {
    console.warn('[style-sets] could not read the brand\'s chosen style:', error instanceof Error ? error.message : error)
    return null
  }
}

/** What the chat agent reads so it can honour "use the Red Signal style". */
export function styleSetsPromptSection(sets: readonly BrandStyleSetSummary[]): string | null {
  if (sets.length === 0) return null
  const lines = sets.map((set) => {
    const tags = set.topicTags.length > 0 ? set.topicTags.join(', ') : 'none yet'
    return `- ${set.name}${set.isDefault ? ` (default for ${styleSetKindLabel(set)})` : ''} — tags: ${tags}`
  })
  return [
    '## Style sets',
    'This brand keeps several style sets. When the operator names one ("use the Red Signal style"), pass style_set on generate_full_pipeline with that set\'s name. Otherwise omit style_set: the server matches the story\'s topic to these tags, and uses the default of the piece\'s own kind (image carousel, video carousel or reel) when nothing matches.',
    ...lines,
  ].join('\n')
}

export async function listStyleSetGallery(
  client: SupabaseClient,
  workspaceId: string,
): Promise<StyleSetGallery> {
  const [sets, chosenId, covers] = await Promise.all([
    listBrandStyleSets(client, workspaceId),
    brandChosenSetId(client, workspaceId),
    videoCoverSwitches(client, workspaceId),
  ])
  return {
    // One default per kind: the chosen style for image carousels, each format's look for video.
    sets: withChosenCarouselDefault(sets, chosenId).map((set) => ({
      ...galleryItemFromSet(set),
      videoCover: set.medium === 'carousel' ? (covers.get(set.id) ?? null) : null,
    })),
    fixedTags: STYLE_SET_TOPIC_TAGS,
  }
}

/** ENG-1549 — each generated carousel set's video-cover switch. A failed read shows no switches. */
async function videoCoverSwitches(client: SupabaseClient, workspaceId: string): Promise<Map<string, boolean>> {
  if (!isUuid(workspaceId)) return new Map()
  try {
    const { data, error } = await client
      .from('brand_kit_reference_sets')
      .select('id, video_cover, generated_variation_id')
      .eq('client_workspace_id', workspaceId)
      .not('generated_variation_id', 'is', null)
    if (error) throw new Error(error.message)
    return new Map(((data ?? []) as Array<{ id: string; video_cover?: boolean }>).map((row) => [row.id, row.video_cover === true]))
  } catch (error) {
    // The gallery still loads: the switches simply do not show.
    console.warn('[style-sets] could not read the video-cover switches:', error instanceof Error ? error.message : error)
    return new Map()
  }
}

/** ENG-1549 — turn a generated carousel set's matching video cover on or off. */
export async function setStyleSetVideoCover(
  client: SupabaseClient,
  workspaceId: string,
  setId: string,
  on: boolean,
): Promise<{ id: string; videoCover: boolean }> {
  const set = await locateSet(client, workspaceId, setId)
  if (!set) throw new StyleSetTagError('Style set not found', 404)
  if (set.medium !== 'carousel') throw new StyleSetTagError('A video cover is for a carousel set.', 400)
  const { data, error } = await client
    .from('brand_kit_reference_sets')
    .update({ video_cover: on, updated_at: new Date().toISOString() })
    .eq('id', setId)
    .eq('client_workspace_id', workspaceId)
    .not('generated_variation_id', 'is', null)
    .select('id')
    .maybeSingle()
  if (error) throw new Error(`style sets: could not save the video cover: ${error.message}`)
  if (!data) throw new StyleSetTagError('Only a set the generator made can have a matching video cover.', 409)
  return { id: setId, videoCover: on }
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
 * ENG-1708 — makes this set the default of its own kind; the other two kinds keep theirs.
 *
 * An image carousel set becomes the brand's chosen style (`selectReferenceSetAsStyle`, which also
 * flags it; ENG-1653 reads the carousel default from there). A video look becomes its format's kit
 * default (`setVideoKitDefault`, which moves `is_style_default` with it). The database trigger
 * keeps one default per kind either way.
 *
 * Choosing a carousel style drops the previous style's layout profile, as "Use this style" does.
 * `analyseStyle: true` tells the caller to run style analysis next (POST /brand-kit/style-analysis),
 * as the Styles screen does after "Use as default".
 */
/**
 * ENG-2177: the chosen carousel style's layout read, as POST /brand-kit/style-analysis runs it after
 * "Use as default". Shared by that route and the chat, so both read it the same way. Throws on a failure.
 */
export async function analyseChosenCarouselStyle(client: SupabaseClient, workspaceId: string) {
  const identity = await loadBrandIdentity(workspaceId, client)
  return resolveCarouselStyleProfile(identity, client, { force: true, requireValidAnalysis: true })
}

export async function setStyleSetDefault(
  client: SupabaseClient,
  workspaceId: string,
  setId: string,
): Promise<{ id: string; isDefault: true; analyseStyle?: true }> {
  const set = await locateSet(client, workspaceId, setId)
  if (!set) throw new StyleSetTagError('Style set not found', 404)
  if (set.medium === 'carousel') {
    try {
      await selectReferenceSetAsStyle(client, workspaceId, setId)
    } catch (error) {
      if (error instanceof ReferenceSetError) throw new StyleSetTagError(error.message, error.status)
      throw error
    }
    return { id: setId, isDefault: true, analyseStyle: true }
  }
  const changed = await setVideoKitDefault(client, workspaceId, { styleId: setId })
  if (!changed.ok) {
    const status = changed.status === 404 || changed.status === 409 ? changed.status : 503
    throw new StyleSetTagError(changed.error, status)
  }
  return { id: setId, isDefault: true }
}
