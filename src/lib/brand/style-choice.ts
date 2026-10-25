/**
 * ENG-1547 — pick a brand's style set for one story, remember why, and switch.
 *
 * The choice is written by the server onto `runs.metadata.style_choice`. That object can be
 * edited by a client, so every read runs it back through `recheckStyleChoice` against the brand's
 * real sets. A set id from another workspace, or a name the client typed, is not used.
 *
 * Switching opens a new render version and leaves the previous one in place. Free switches stop
 * at {@link STYLE_SWITCH_FREE_CAP}. Edits of the words stay free; this cap is only the style switch.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { classifyStoryStyleTags } from '@/lib/ai/article-classifier'
import { applyPieceStyleOverride, type BrandIdentity } from '@/lib/brand/brand-identity'
import { deriveReferenceSetSelection, isUuid, loadReferenceSet, loadUsableByAssetId } from '@/lib/brand/reference-sets'
import { listBrandStyleSets, type BrandStyleSetSummary } from '@/lib/brand/style-generations'
import { withChosenCarouselDefault } from '@/lib/brand/style-set-gallery'
import { styleTagsFromArticleTopics, suggestStyleSetTags } from '@/lib/brand/style-set-tags'
import { breakStyleSetTie } from '@/lib/brand/style-set-tiebreak'
import { createCarouselRenderVariant, type CarouselRenderMethod } from '@/lib/content/carousel-render-variants'
import { OPERATOR_COPY_SOURCE_TYPE } from '@/lib/content/content-class'

/** How many style-switch re-renders one piece gets before the next one is refused. */
export const STYLE_SWITCH_FREE_CAP = 3

/**
 * ENG-1656 — false until a renderer paints the queued version a switch opens. Until then the
 * switch route refuses, so a piece never says "Using" a set its pictures are not in.
 */
export const STYLE_SWITCH_RENDERS = false

export const STYLE_CHOICE_SOURCES = ['match', 'tie', 'default', 'named', 'switch', 'auto'] as const
export type StyleChoiceSource = (typeof STYLE_CHOICE_SOURCES)[number]

export interface StyleChoice {
  setId: string
  name: string
  medium: 'carousel' | 'video'
  source: StyleChoiceSource
  reason: string
  matchedTags: string[]
  storyTags: string[]
}

export interface StyleSetForMatch {
  id: string
  name: string
  medium: 'carousel' | 'video'
  tags: string[]
  isDefault: boolean
  createdAt: string
  status: string | null
}

export class StyleChoiceError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409) {
    super(message)
    this.name = 'StyleChoiceError'
  }
}

export function styleSetNameKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^(please\s+)?(use\s+)?(the\s+)?/, '')
    .replace(/\s+style$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function usable(set: StyleSetForMatch): boolean {
  if (set.medium === 'carousel') return true
  return set.status !== 'learning' && set.status !== 'failed'
}

function carouselSets(sets: readonly StyleSetForMatch[]): StyleSetForMatch[] {
  return sets.filter((set) => set.medium === 'carousel')
}

function nameList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

// ENG-1653: no oldest-set guess. With no default, the brand's own style stays, so a brand whose
// style is not a set (pictures picked one by one) is never painted in a set it did not choose.
function defaultSet(sets: readonly StyleSetForMatch[]): StyleSetForMatch | null {
  return sets.filter(usable).find((set) => set.isDefault) ?? null
}

function matchedTags(set: StyleSetForMatch, storyTags: readonly string[]): string[] {
  const story = new Set(storyTags.map((tag) => tag.toLowerCase()))
  return set.tags.filter((tag) => story.has(tag.toLowerCase()))
}

function asChoice(set: StyleSetForMatch, source: StyleChoiceSource, reason: string, matched: string[], storyTags: string[]): StyleChoice {
  return {
    setId: set.id,
    name: set.name,
    medium: set.medium,
    source,
    reason,
    matchedTags: matched,
    storyTags,
  }
}

export interface ChooseStyleSetInput {
  sets: readonly StyleSetForMatch[]
  storyTags: readonly string[]
  requestedName?: string | null
  /** Set after the small model has been asked. Null means it could not pick. */
  tieWinnerId?: string | null
  tieBreakAttempted?: boolean
}

export interface ChooseStyleSetResult {
  choice: StyleChoice | null
  /** Present when more than one set matched and the model has not been asked yet. */
  tied?: StyleSetForMatch[]
}

/** Pure. No database and no model. A tie with no winner yet comes back as `tied`. */
export function chooseStyleSet(input: ChooseStyleSetInput): ChooseStyleSetResult {
  const storyTags = [...input.storyTags]
  const fallback = defaultSet(input.sets)
  const requested = input.requestedName?.trim()
  if (requested) {
    const key = styleSetNameKey(requested)
    const named = input.sets.find((set) => styleSetNameKey(set.name) === key)
    if (named) {
      return { choice: asChoice(named, 'named', `The operator asked for ${named.name}.`, matchedTags(named, storyTags), storyTags) }
    }
    if (!fallback) return { choice: null }
    return {
      choice: asChoice(
        fallback,
        'default',
        `No style set named "${requested}" is on this brand, so ${fallback.name} was used.`,
        [],
        storyTags,
      ),
    }
  }

  const matches = input.sets.filter(usable).filter((set) => matchedTags(set, storyTags).length > 0)
  if (matches.length === 0) {
    if (!fallback) return { choice: null }
    return {
      choice: asChoice(fallback, 'default', `No style set is tagged for this story, so the default (${fallback.name}) was used.`, [], storyTags),
    }
  }
  if (matches.length === 1) {
    const tags = matchedTags(matches[0], storyTags)
    return { choice: asChoice(matches[0], 'match', `Matched ${tags.join(', ')}.`, tags, storyTags) }
  }
  if (!input.tieBreakAttempted) return { choice: null, tied: matches }

  const winner = matches.find((set) => set.id === input.tieWinnerId)
  const picked = winner ?? matches.find((set) => set.isDefault) ?? [...matches].sort((a, b) => a.name.localeCompare(b.name))[0]
  const tags = [...new Set(matches.flatMap((set) => matchedTags(set, storyTags)))]
  const names = nameList(matches.map((set) => set.name))
  const reason = winner
    ? `${names} matched ${tags.join(', ')}; the small model picked ${picked.name}.`
    : `${names} matched ${tags.join(', ')}; the small model could not choose, so ${picked.name} was used.`
  return { choice: asChoice(picked, 'tie', reason, matchedTags(picked, storyTags), storyTags) }
}

export async function chooseStyleSetForStory(
  input: ChooseStyleSetInput,
  breakTie: typeof breakStyleSetTie = breakStyleSetTie,
  story: { title: string; summary?: string | null } = { title: '' },
  /** ENG-1656 — the desk the tie-break call is recorded against. */
  workspaceId: string | null = null,
): Promise<StyleChoice | null> {
  const first = chooseStyleSet(input)
  if (!first.tied) return first.choice
  const breaker = breakTie ?? breakStyleSetTie
  const winner = await breaker(
    story,
    first.tied.map((set) => ({ id: set.id, name: set.name, tags: set.tags })),
    workspaceId,
  ).catch(() => null)
  return chooseStyleSet({ ...input, tieWinnerId: winner, tieBreakAttempted: true }).choice
}

export function setsForMatch(sets: readonly BrandStyleSetSummary[]): StyleSetForMatch[] {
  return sets.map((set) => ({
    id: set.id,
    name: set.name,
    medium: set.medium,
    tags: set.topicTags,
    isDefault: set.isDefault,
    createdAt: set.createdAt,
    status: set.status,
  }))
}

async function loadSets(client: SupabaseClient, workspaceId: string): Promise<StyleSetForMatch[]> {
  if (!isUuid(workspaceId)) return []
  try {
    // ENG-1653: every reader here (a new run, Auto, the switch menu) uses the brand's chosen style.
    const chosenId = await brandChosenSetId(client, workspaceId)
    return setsForMatch(withChosenCarouselDefault(await listBrandStyleSets(client, workspaceId), chosenId))
  } catch (error) {
    console.warn('[style-choice] could not list style sets:', error instanceof Error ? error.message : error)
    return []
  }
}

async function brandChosenSetId(client: SupabaseClient, workspaceId: string): Promise<string | null> {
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
    console.warn('[style-choice] could not read the brand\'s chosen style:', error instanceof Error ? error.message : error)
    return null
  }
}

function wantsStyle(modality: string | null | undefined): boolean {
  return modality == null || modality === 'carousel' || modality === 'image'
}

/**
 * The choice stamped onto a new run. Own copy and client ideas have no topic tags yet, so they
 * are classified first. A named set ("Red Signal") wins over the tags.
 */
export async function resolveStyleChoiceForRun(
  client: SupabaseClient,
  input: {
    workspaceId: string
    modality?: string | null
    article: { title: string; summary?: string | null; topicTags?: string[] | null; sourceType?: string | null }
    requestedName?: string | null
    breakTie?: typeof breakStyleSetTie
    classify?: (title: string, summary: string | null, workspaceId: string) => Promise<string[]>
  },
): Promise<StyleChoice | null> {
  if (!wantsStyle(input.modality)) return null
  // A carousel is painted from a carousel set. A video kit that shares a tag must not win,
  // because the renderer ignores a choice whose medium is not carousel.
  const sets = carouselSets(await loadSets(client, input.workspaceId))
  if (sets.length === 0) return null
  let storyTags = styleTagsFromArticleTopics(input.article.topicTags ?? [])
  if (storyTags.length === 0 && input.article.sourceType === OPERATOR_COPY_SOURCE_TYPE) {
    const classify = input.classify ?? classifyStoryStyleTags
    storyTags = await classify(input.article.title, input.article.summary ?? null, input.workspaceId)
  }
  if (storyTags.length === 0) {
    storyTags = suggestStyleSetTags({ name: input.article.title, notes: input.article.summary })
  }
  return chooseStyleSetForStory(
    { sets, storyTags, requestedName: input.requestedName },
    input.breakTie ?? breakStyleSetTie,
    { title: input.article.title, summary: input.article.summary },
    input.workspaceId,
  )
}

export function readRawStyleChoice(metadata: unknown): unknown {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const raw = (metadata as { style_choice?: unknown }).style_choice
  return raw ?? null
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string').slice(0, 12)
}

/**
 * The set id has to be one of this brand's sets. The name and the medium come from that row,
 * never from the object that was sent. A reason that is not short text is replaced.
 */
export function recheckStyleChoice(raw: unknown, sets: readonly StyleSetForMatch[]): StyleChoice | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const record = raw as { setId?: unknown; source?: unknown; reason?: unknown; matchedTags?: unknown; storyTags?: unknown }
  if (typeof record.setId !== 'string') return null
  const set = sets.find((item) => item.id === record.setId)
  if (!set) return null
  const source = STYLE_CHOICE_SOURCES.find((item) => item === record.source) ?? 'match'
  const reason = typeof record.reason === 'string' && record.reason.trim().length > 0 && record.reason.trim().length <= 300
    ? record.reason.trim()
    : `Using ${set.name}.`
  const storyTags = styleTagsFromArticleTopics(stringList(record.storyTags))
  const matched = styleTagsFromArticleTopics(stringList(record.matchedTags)).filter((tag) =>
    set.tags.some((own) => own.toLowerCase() === tag.toLowerCase()),
  )
  return {
    setId: set.id,
    name: set.name,
    medium: set.medium,
    source,
    reason,
    matchedTags: matched,
    storyTags,
  }
}

export interface StyleChoiceScreen {
  choice: { setId: string; name: string; reason: string; source: StyleChoiceSource } | null
  sets: Array<
    | { id: 'auto'; name: 'Auto (recommended)'; reason: string }
    | { id: string; name: string; tags: string[]; isDefault: boolean; medium: 'carousel' | 'video' }
  >
  switchesUsed: number
  switchCap: number
}

function metadataRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

async function switchCount(client: SupabaseClient, workspaceId: string, contentOutputId: string): Promise<number> {
  const { data, error } = await client
    .from('content_render_variants')
    .select('render_metadata')
    .eq('content_output_id', contentOutputId)
    .eq('client_workspace_id', workspaceId)
  if (error) throw new Error(`style choice: could not count switches: ${error.message}`)
  return ((data ?? []) as Array<{ render_metadata?: unknown }>).filter((row) => metadataRecord(row.render_metadata).styleSwitch === true).length
}

export async function loadStyleChoiceScreen(
  client: SupabaseClient,
  workspaceId: string,
  contentOutputId: string,
): Promise<StyleChoiceScreen> {
  if (!isUuid(workspaceId) || !isUuid(contentOutputId)) throw new StyleChoiceError('Piece not found', 404)
  const sets = await loadSets(client, workspaceId)
  const piece = await loadPiece(client, workspaceId, contentOutputId)
  const checked = recheckStyleChoice(readRawStyleChoice(piece.metadata), sets)
  const used = await switchCount(client, workspaceId, contentOutputId)
  const autoReason = checked && (checked.source === 'match' || checked.source === 'tie' || checked.source === 'default' || checked.source === 'auto')
    ? checked.reason
    : 'Match the story\'s topic again.'
  return {
    choice: checked
      ? { setId: checked.setId, name: checked.name, reason: checked.reason, source: checked.source }
      : null,
    sets: [
      { id: 'auto', name: 'Auto (recommended)', reason: autoReason },
      ...sets.map((set) => ({
        id: set.id,
        name: set.name,
        tags: set.tags,
        isDefault: set.isDefault,
        medium: set.medium,
      })),
    ],
    switchesUsed: used,
    switchCap: STYLE_SWITCH_FREE_CAP,
  }
}

async function loadPiece(
  client: SupabaseClient,
  workspaceId: string,
  contentOutputId: string,
): Promise<{ runId: string; metadata: unknown }> {
  const { data, error } = await client
    .from('content_outputs')
    .select('id, run_id')
    .eq('id', contentOutputId)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (error) throw new Error(`style choice: could not read the piece: ${error.message}`)
  const piece = data as { run_id?: string } | null
  if (!piece?.run_id || !isUuid(piece.run_id)) throw new StyleChoiceError('Piece not found', 404)
  const run = await client
    .from('runs')
    .select('id, metadata')
    .eq('id', piece.run_id)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (run.error) throw new Error(`style choice: could not read the run: ${run.error.message}`)
  if (!run.data) throw new StyleChoiceError('Piece not found', 404)
  return { runId: piece.run_id, metadata: (run.data as { metadata?: unknown }).metadata }
}

export interface StyleSwitchResult {
  choice: StyleChoice
  previousVariantId: string | null
  variantId: string
  keptPrevious: true
}

/**
 * Switch the piece onto another of this brand's sets, or back to auto. Opens a new queued render
 * version and leaves the previous version in the table. Does not paint: a live image round is a
 * later step. Refuses once the free switches are used up.
 */
export async function switchPieceStyle(
  client: SupabaseClient,
  input: {
    workspaceId: string
    contentOutputId: string
    /** `'auto'` or a style set id. A reason in the request is ignored. */
    setId: string
    breakTie?: typeof breakStyleSetTie
  },
): Promise<StyleSwitchResult> {
  if (!isUuid(input.workspaceId) || !isUuid(input.contentOutputId)) throw new StyleChoiceError('Piece not found', 404)
  const sets = await loadSets(client, input.workspaceId)
  const piece = await loadPiece(client, input.workspaceId, input.contentOutputId)
  const previous = recheckStyleChoice(readRawStyleChoice(piece.metadata), sets)
  const used = await switchCount(client, input.workspaceId, input.contentOutputId)
  if (used >= STYLE_SWITCH_FREE_CAP) {
    throw new StyleChoiceError(`This piece has already switched style ${STYLE_SWITCH_FREE_CAP} times. Another switch would be another free re-render, so it was not started.`, 409)
  }

  const decks = carouselSets(sets)
  let next: StyleChoice | null
  if (input.setId === 'auto') {
    const storyTags = previous?.storyTags ?? []
    const chosen = await chooseStyleSetForStory(
      { sets: decks, storyTags },
      input.breakTie ?? breakStyleSetTie,
      { title: '' },
      input.workspaceId,
    )
    next = chosen
      ? { ...chosen, source: 'auto', reason: `Auto (recommended): ${chosen.reason}` }
      : null
  } else {
    if (!isUuid(input.setId)) throw new StyleChoiceError('Pick Auto or one of this brand\'s style sets', 400)
    const set = sets.find((item) => item.id === input.setId)
    if (!set) throw new StyleChoiceError('Style set not found', 404)
    if (set.medium !== 'carousel') {
      throw new StyleChoiceError('This switch is for a carousel. Pick a carousel style set.', 400)
    }
    const from = previous ? ` from ${previous.name}` : ''
    next = asChoice(set, 'switch', `Switched${from} to ${set.name}.`, matchedTags(set, previous?.storyTags ?? []), previous?.storyTags ?? [])
  }
  if (!next) throw new StyleChoiceError('This brand has no style set to switch to', 404)

  const { data: variants, error: variantError } = await client
    .from('content_render_variants')
    .select('id, method, is_selected')
    .eq('content_output_id', input.contentOutputId)
    .eq('client_workspace_id', input.workspaceId)
  if (variantError) throw new Error(`style choice: could not read the versions: ${variantError.message}`)
  const rows = (variants ?? []) as Array<{ id: string; method?: string; is_selected?: boolean }>
  const previousVariant = rows.find((row) => row.is_selected) ?? rows[0] ?? null
  const method: CarouselRenderMethod = previousVariant?.method === 'html_css' ? 'html_css' : 'ai_reference'
  // A queued version has no pictures. select_content_render_variant refuses that status and
  // would also replace the piece's images, so the finished version stays the one on screen.
  const created = await createCarouselRenderVariant({
    client,
    contentOutputId: input.contentOutputId,
    runId: piece.runId,
    clientWorkspaceId: input.workspaceId,
    method,
    status: 'queued',
  })

  const fresh = await client
    .from('runs')
    .select('metadata')
    .eq('id', piece.runId)
    .eq('client_workspace_id', input.workspaceId)
    .maybeSingle()
  if (fresh.error) throw new Error(`style choice: could not read the run: ${fresh.error.message}`)
  const metadata = { ...metadataRecord((fresh.data as { metadata?: unknown } | null)?.metadata ?? piece.metadata), style_choice: next }
  const { error: runError } = await client
    .from('runs')
    .update({ metadata })
    .eq('id', piece.runId)
    .eq('client_workspace_id', input.workspaceId)
  if (runError) throw new Error(`style choice: could not store the choice: ${runError.message}`)

  const { error: metaError } = await client
    .from('content_render_variants')
    .update({
      render_metadata: {
        styleSwitch: true,
        styleChoice: next,
        previousVariantId: previousVariant?.id ?? null,
      },
    })
    .eq('id', created.id)
    .eq('client_workspace_id', input.workspaceId)
  if (metaError) throw new Error(`style choice: could not record the new version: ${metaError.message}`)

  const stillThere = !previousVariant || rows.some((row) => row.id === previousVariant.id)
  if (!stillThere) throw new Error('style choice: the previous version was removed')
  return {
    choice: next,
    previousVariantId: previousVariant?.id ?? null,
    variantId: created.id,
    keptPrevious: true,
  }
}

/**
 * ENG-1547 — the reel style set whose tags match this story. Null when nothing does, so the
 * morning reel keeps the brand's default kit. A failed read returns null and does not stop the reel.
 */
export async function morningStyleSetId(
  client: SupabaseClient,
  workspaceId: string,
  storyText: string,
): Promise<string | null> {
  const storyTags = suggestStyleSetTags({ notes: storyText })
  if (!storyText.trim() || storyTags.length === 0) return null
  try {
    const video = (await loadSets(client, workspaceId)).filter((set) => set.medium === 'video')
    if (video.length === 0) return null
    const choice = await chooseStyleSetForStory({ sets: video, storyTags }, undefined, { title: storyText.slice(0, 200) }, workspaceId)
    // ENG-1653: only a tag match moves a reel. With no match the brand's own reel kit default stays.
    if (choice?.source !== 'match' && choice?.source !== 'tie') return null
    return choice.medium === 'video' ? choice.setId : null
  } catch (error) {
    console.warn('[style-choice] morning match skipped:', error instanceof Error ? error.message : error)
    return null
  }
}

/**
 * Per-piece override for a carousel. The brand kit is not written. A choice whose set is not
 * one of this workspace's carousel sets leaves the kit's own style in place.
 */
export async function identityForPieceStyle(
  client: SupabaseClient,
  workspaceId: string | null | undefined,
  metadata: unknown,
  identity: BrandIdentity,
): Promise<BrandIdentity> {
  if (!workspaceId || !readRawStyleChoice(metadata)) return identity
  try {
    const sets = await loadSets(client, workspaceId)
    const checked = recheckStyleChoice(readRawStyleChoice(metadata), sets)
    if (!checked || checked.medium !== 'carousel') return identity
    // ENG-1653: the brand's own set is already on the kit, with switched-off pictures left out.
    if (checked.setId === identity.visualIdentity?.style_reference_set_id) return identity
    const set = await loadReferenceSet(client, workspaceId, checked.setId)
    if (!set) return identity
    const usableAssets = await loadUsableByAssetId(client, workspaceId, set.items.map((item) => item.assetId))
    const selection = deriveReferenceSetSelection(set, usableAssets)
    if (selection.assetIds.length === 0) return identity
    return applyPieceStyleOverride(identity, {
      setId: set.id,
      setName: set.name,
      assetIds: selection.assetIds,
      assignments: selection.assignments,
      slideCount: selection.slideCount,
    })
  } catch (error) {
    console.warn('[style-choice] piece style override skipped:', error instanceof Error ? error.message : error)
    return identity
  }
}
