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
import { ONE_OFF_SET_ORIGIN, deriveReferenceSetSelection, isUuid, keepOneOffSet, loadReferenceSet, loadReferenceSetStyleProfile, loadUsableByAssetId } from '@/lib/brand/reference-sets'
import { listBrandStyleSets, type BrandStyleSetSummary } from '@/lib/brand/style-generations'
import { brandChosenSetId, withChosenCarouselDefault } from '@/lib/brand/style-set-gallery'
import { styleTagsFromArticleTopics, suggestStyleSetTags } from '@/lib/brand/style-set-tags'
import { breakStyleSetTie } from '@/lib/brand/style-set-tiebreak'
import { isMadeVideoKind } from '@/lib/content/agent-media-kinds'
import { renderInFlight } from '@/lib/content/render-in-flight'
import { type CarouselRenderMethod } from '@/lib/content/carousel-render-variants'
import { OPERATOR_COPY_SOURCE_TYPE } from '@/lib/content/content-class'
import { GRAPHIC_SPEC_NAME } from '@/lib/content/format-intent'

/** How many style-switch re-renders one piece gets before the next one is refused. A failed one is not counted. */
export const STYLE_SWITCH_FREE_CAP = 3

/**
 * True once a queued switch is painted from its own stored choice and selected when every slide
 * lands (`renderQueuedStyleSwitch`). False used to 409 POST so a piece never said "Using" a set
 * its pictures were not in (ENG-1656).
 */
export const STYLE_SWITCH_RENDERS = true


/** ENG-1893 — `chat_reference`: the one-off look copied from an example the operator pasted in chat. */
export const STYLE_CHOICE_SOURCES = ['match', 'tie', 'default', 'named', 'switch', 'auto', 'chat_reference'] as const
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
  /** ENG-1708 — `image_carousel`, `video_carousel` or `reel`: each kind keeps its own default. */
  kind?: string
  /** A video look's format (`reel` / `carousel`), what the renderer picks a look by. */
  format?: string | null
  tags: string[]
  isDefault: boolean
  createdAt: string
  status: string | null
  /**
   * ENG-1893 — a one-off look copied in chat. Only ever present because a piece's own stored choice
   * names it (`loadSets` `includeOneOffSetId`): it resolves that piece, and no list or match offers it.
   */
  oneOff?: true
}

/** ENG-1893 — what a piece made from a look copied in chat says about its style. */
export const CHAT_REFERENCE_REASON = 'The look follows the example from chat, for this piece only.'
/** ENG-1893 — the same look once "Save this look" kept it. */
export const KEPT_CHAT_REFERENCE_REASON = 'The look follows the example from chat. It is saved in the brand\'s styles.'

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

/**
 * The operator named a set that is not on this brand. The piece still uses the default; this
 * sentence is what the agent (and the chip reason) must say so the miss is not silent.
 */
export function missedRequestedStyleSet(
  requestedName: string | null | undefined,
  choice: Pick<StyleChoice, 'name' | 'reason'> | null,
  modality?: string | null,
): string | null {
  const requested = requestedName?.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 120)
  if (!requested || !wantsStyle(modality)) return null
  // No set at all (the brand has none, or no default to fall back on): still not silent.
  if (!choice) return `No style set called "${requested}" on this brand, so the piece used the brand's usual look.`
  if (styleSetNameKey(requested) === styleSetNameKey(choice.name)) return null
  return choice.reason
}

/**
 * The agent's result field for a named set that is not on this brand, read back from the stored
 * choice. The durable finalize has only the run, not `prepareRun`'s return.
 */
export function styleSetNoticeFields(
  requestedName: string | null | undefined,
  runMetadata: unknown,
  /** The piece is a carousel: only then was a set looked for. */
  styled: boolean,
): { styleSetNotice?: string } {
  if (!styled) return {}
  const raw = readRawStyleChoice(runMetadata) as { name?: unknown; reason?: unknown } | null
  const stored = raw && typeof raw.name === 'string' && typeof raw.reason === 'string'
    ? { name: raw.name, reason: raw.reason.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 300) }
    : null
  const notice = missedRequestedStyleSet(requestedName, stored, 'carousel')
  return notice ? { styleSetNotice: notice } : {}
}

export { mergeRunMetadata } from '@/lib/content/run-metadata-merge'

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
    kind: set.kind,
    format: set.format,
    tags: set.topicTags,
    isDefault: set.isDefault,
    createdAt: set.createdAt,
    status: set.status,
  }))
}

/**
 * The brand's sets as the matcher and the switch menu see them. A one-off look copied in chat is not
 * among them (`brand_style_sets` leaves it out); ENG-1893 — `includeOneOffSetId` adds that one set,
 * marked `oneOff`, so the piece whose stored choice names it still resolves it. Only the id the
 * piece's own choice names is ever added, never the brand's other one-off looks.
 */
async function loadSets(
  client: SupabaseClient,
  workspaceId: string,
  options: { includeOneOffSetId?: string | null } = {},
): Promise<StyleSetForMatch[]> {
  if (!isUuid(workspaceId)) return []
  let sets: StyleSetForMatch[]
  try {
    // ENG-1653: every reader here (a new run, Auto, the switch menu) uses the brand's chosen style.
    const chosenId = await brandChosenSetId(client, workspaceId)
    sets = setsForMatch(withChosenCarouselDefault(await listBrandStyleSets(client, workspaceId), chosenId))
  } catch (error) {
    console.warn('[style-choice] could not list style sets:', error instanceof Error ? error.message : error)
    return []
  }
  const oneOffId = options.includeOneOffSetId
  if (!oneOffId || !isUuid(oneOffId) || sets.some((set) => set.id === oneOffId)) return sets
  try {
    const oneOff = await loadOneOffSet(client, workspaceId, oneOffId)
    return oneOff ? [...sets, oneOff] : sets
  } catch (error) {
    console.warn('[style-choice] could not read the piece\'s copied look:', error instanceof Error ? error.message : error)
    return sets
  }
}

async function loadOneOffSet(client: SupabaseClient, workspaceId: string, setId: string): Promise<StyleSetForMatch | null> {
  const { data, error } = await client
    .from('brand_kit_reference_sets')
    .select('id, name, created_at')
    .eq('client_workspace_id', workspaceId)
    .eq('id', setId)
    .eq('origin', ONE_OFF_SET_ORIGIN)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const row = data as { id: string; name: string; created_at: string } | null
  if (!row) return null
  return {
    id: row.id,
    name: row.name,
    medium: 'carousel',
    kind: 'image_carousel',
    format: null,
    tags: [],
    isDefault: false,
    createdAt: row.created_at,
    status: null,
    oneOff: true,
  }
}

/** The set id a stored choice names, before it is checked: what `includeOneOffSetId` is given. */
function rawChoiceSetId(metadata: unknown): string | null {
  const raw = readRawStyleChoice(metadata)
  const setId = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { setId?: unknown }).setId : null
  return typeof setId === 'string' && isUuid(setId) ? setId : null
}

/** The sets a person may pick or Auto may match: never a one-off look. */
function listedSets(sets: readonly StyleSetForMatch[]): StyleSetForMatch[] {
  return sets.filter((set) => !set.oneOff)
}

/**
 * ENG-1893 — the choice for a piece made "in the style of <Instagram carousel>": the one-off set the
 * chat saved from that example (`read_image_url`), or the set the brand already keeps for that post.
 * The id comes from the model, so the set is read back here: it must be one of THIS workspace's
 * carousel sets, with at least one usable slide. Null otherwise. Name and medium come from the row.
 */
export async function styleChoiceForExampleSet(
  client: SupabaseClient,
  workspaceId: string,
  setId: string,
): Promise<StyleChoice | null> {
  if (!isUuid(workspaceId) || !isUuid(setId)) return null
  const set = await loadReferenceSet(client, workspaceId, setId)
  if (!set) return null
  const usable = await loadUsableByAssetId(client, workspaceId, set.items.map((item) => item.assetId))
  if (deriveReferenceSetSelection(set, usable).assetIds.length === 0) return null
  return {
    setId: set.id,
    name: set.name,
    medium: 'carousel',
    source: 'chat_reference',
    reason: CHAT_REFERENCE_REASON,
    matchedTags: [],
    storyTags: [],
  }
}

export type ExampleStyleSetCheck = { ok: true; setId: string } | { ok: false; error: string }

/**
 * ENG-1893 — `generate_full_pipeline`'s `style_example_set_id`, checked before anything is made (the
 * durable handler and the legacy executor both call this). A refusal says what to do instead and
 * forbids the silent retry without it. A failed read throws: the caller retries, it does not refuse.
 */
export async function checkExampleStyleSet(
  client: SupabaseClient,
  workspaceId: string,
  setId: string,
  modality: string | null | undefined,
  options: { agentTaskId?: string | null } = {},
): Promise<ExampleStyleSetCheck> {
  if (modality !== 'carousel') {
    return { ok: false, error: 'style_example_set_id is only for a carousel, so nothing was generated. Make a carousel with it, or leave it out for another kind of piece.' }
  }
  const named = isUuid(setId) ? await styleChoiceForExampleSet(client, workspaceId, setId) : null
  // Staging, 4 Nov: the model passed the re-hosted cover's file id (the uuid in `path`) instead of
  // `style_set_id`, twice, and the carousel was refused. The look the operator meant is the set saved
  // from the Instagram link in THEIR message: found from that server-side record, never from the
  // model's guess, and only when exactly one of their links has a set.
  const choice = named ?? (options.agentTaskId ? await exampleSetFromTurnLinks(client, workspaceId, options.agentTaskId) : null)
  if (!choice) {
    return {
      ok: false,
      error: `The example look "${setId.slice(0, 64)}" is not one of this client's style sets (or has no slide that can be used), so nothing was generated. `
        + 'Read the operator\'s example link again with read_image_url and pass the style_set_id it returns. Do NOT make the piece without the example, and do NOT tell the operator it follows their example unless it does.',
    }
  }
  return { ok: true, setId: choice.setId }
}

/**
 * ENG-1893 — the example look of THIS turn: the style set saved from an Instagram link the operator
 * pasted in their own message (`agent_tasks.input.message`). Null unless exactly one of their links
 * has a usable set in this workspace.
 */
async function exampleSetFromTurnLinks(client: SupabaseClient, workspaceId: string, agentTaskId: string): Promise<StyleChoice | null> {
  const { readTurnMessage } = await import('@/lib/agent/make-reel-tool')
  const { instagramLinkForms } = await import('@/lib/brand/instagram-post-set')
  const turn = await readTurnMessage(client, agentTaskId, workspaceId)
  if (!turn || turn.readFailed || !turn.message) return null
  const links = (turn.message.match(/https?:\/\/[^\s<>"'`]+/gi) ?? [])
    .map((raw) => raw.replace(/[.,;:!?)\]}>]+$/, ''))
    .filter((link) => /(^|\.)instagram\.com\//i.test(link.replace(/^https?:\/\//i, '')))
  if (links.length === 0) return null
  const forms = Array.from(new Set(links.flatMap((link) => instagramLinkForms(link))))
  const { data, error } = await client
    .from('brand_kit_reference_sets')
    .select('id, source_post_url')
    .eq('client_workspace_id', workspaceId)
    .in('source_post_url', forms)
    .limit(5)
  if (error) throw new Error(`style choice: could not read the turn's example looks: ${error.message}`)
  const ids = Array.from(new Set(((data ?? []) as Array<{ id: string }>).map((row) => row.id)))
  if (ids.length !== 1) return null
  return styleChoiceForExampleSet(client, workspaceId, ids[0])
}

/** ENG-1893 — the stored choice is a look copied from an example in chat (brand colours lead). */
export function isChatReferenceChoice(metadata: unknown): boolean {
  const raw = readRawStyleChoice(metadata)
  return Boolean(raw && typeof raw === 'object' && !Array.isArray(raw) && (raw as { source?: unknown }).source === 'chat_reference')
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

/**
 * The style a new run is stamped with (`prepareRun`). ENG-1893 — a look copied from an example in
 * chat (`exampleStyleSetId`, a carousel only) wins over the topic match and a named set; `fromExample`
 * tells the caller the run must not also be reference-led. Otherwise the ENG-1547 choice, with the
 * notice for a named set that is not on this brand.
 */
export async function styleChoiceForNewRun(
  client: SupabaseClient,
  input: Parameters<typeof resolveStyleChoiceForRun>[1] & { exampleStyleSetId?: string | null },
): Promise<{ choice: StyleChoice | null; fromExample: boolean; notice: string | null }> {
  const example = input.exampleStyleSetId && input.modality === 'carousel'
    ? await styleChoiceForExampleSet(client, input.workspaceId, input.exampleStyleSetId)
    : null
  if (example) return { choice: example, fromExample: true, notice: null }
  const choice = await resolveStyleChoiceForRun(client, input)
  return { choice, fromExample: false, notice: missedRequestedStyleSet(input.requestedName, choice, input.modality ?? null) }
}

export function readRawStyleChoice(metadata: unknown): unknown {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const raw = (metadata as { style_choice?: unknown }).style_choice
  return raw ?? null
}

/**
 * ENG-1561 — the set name a feed or chat card shows (a quiet label, staff only). Display only: the
 * open piece re-checks the choice against the brand's sets (`loadStyleChoiceScreen`) before it
 * offers anything, so this is just the stored name, cleaned and capped.
 */
export function styleSetNameFromRunMetadata(metadata: unknown): string | null {
  const raw = readRawStyleChoice(metadata)
  const name = raw && typeof raw === 'object' ? (raw as { name?: unknown }).name : null
  if (typeof name !== 'string') return null
  const clean = name.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim()
  return clean ? clean.slice(0, 80) : null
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
  /**
   * `canKeep` — ENG-1893: the piece copied an example from chat and that look is still hidden (a
   * one-off set), so the block offers "Save this look".
   */
  choice: { setId: string; name: string; reason: string; source: StyleChoiceSource; canKeep: boolean } | null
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
    .select('render_metadata, status')
    .eq('content_output_id', contentOutputId)
    .eq('client_workspace_id', workspaceId)
  if (error) throw new Error(`style choice: could not count switches: ${error.message}`)
  // Same count as `insert_style_switch_variant`: a failed switch got no pictures and is not spent.
  return ((data ?? []) as Array<{ render_metadata?: unknown; status?: unknown }>).filter((row) =>
    metadataRecord(row.render_metadata).styleSwitch === true && row.status !== 'failed',
  ).length
}

export async function loadStyleChoiceScreen(
  client: SupabaseClient,
  workspaceId: string,
  contentOutputId: string,
): Promise<StyleChoiceScreen> {
  if (!isUuid(workspaceId) || !isUuid(contentOutputId)) throw new StyleChoiceError('Piece not found', 404)
  const piece = await loadPiece(client, workspaceId, contentOutputId)
  // ENG-1893 — the piece's own copied look resolves; the menu below lists only the brand's sets.
  const sets = await loadSets(client, workspaceId, { includeOneOffSetId: rawChoiceSetId(piece.metadata) })
  const checked = recheckStyleChoice(readRawStyleChoice(piece.metadata), sets)
  const used = await switchCount(client, workspaceId, contentOutputId)
  const autoReason = checked && (checked.source === 'match' || checked.source === 'tie' || checked.source === 'default' || checked.source === 'auto')
    ? checked.reason
    : 'Match the story\'s topic again.'
  // ENG-1890 — a piece made from an example picture ("in the style of <Instagram link>", or an
  // attached image) is painted reference-led: the example sets the look and the set only sets how
  // much text a slide holds (`referenceLedStyleProfile`). Saying "the default was used" there told
  // the operator their example had been ignored when it had not.
  const followsExample = Array.isArray(metadataRecord(piece.metadata).ad_hoc_references)
    && (metadataRecord(piece.metadata).ad_hoc_references as unknown[]).length > 0
  // ENG-1893 — the set IS the example here (its slides were copied from the link in chat).
  const copiedLook = checked?.source === 'chat_reference'
  const canKeep = copiedLook && sets.some((set) => set.id === checked.setId && set.oneOff === true)
  return {
    choice: checked
      ? {
          setId: checked.setId,
          name: checked.name,
          reason: copiedLook
            ? (canKeep ? CHAT_REFERENCE_REASON : KEPT_CHAT_REFERENCE_REASON)
            : followsExample
            ? `The look follows the example picture from chat, for this piece only. ${checked.name} only sets how much text fits on each slide.`
            : checked.reason,
          source: checked.source,
          canKeep,
        }
      : null,
    sets: [
      { id: 'auto', name: 'Auto (recommended)', reason: autoReason },
      ...listedSets(sets).map((set) => ({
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

/**
 * ENG-1893 — "Save this look": the look a piece copied from an example in chat (a one-off set, hidden
 * from the brand's lists) becomes one of the brand's carousel sets. Only the set this piece's own
 * choice names is kept, read back from this workspace; a piece with no copied look is refused.
 * Nothing is painted and nothing is charged.
 */
export async function keepPieceLook(
  client: SupabaseClient,
  workspaceId: string,
  contentOutputId: string,
): Promise<StyleChoiceScreen> {
  if (!isUuid(workspaceId) || !isUuid(contentOutputId)) throw new StyleChoiceError('Piece not found', 404)
  const piece = await loadPiece(client, workspaceId, contentOutputId)
  const raw = readRawStyleChoice(piece.metadata)
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { source?: unknown }).source : null
  const setId = rawChoiceSetId(piece.metadata)
  const set = source === 'chat_reference' && setId ? await loadReferenceSet(client, workspaceId, setId) : null
  if (!set) throw new StyleChoiceError('This piece did not copy a look from chat, so there is nothing to save.', 409)
  // Saved already (here, or from Brand Setup): nothing to do.
  if (set.origin === ONE_OFF_SET_ORIGIN) await keepOneOffSet(client, workspaceId, set, 'instagram_post')
  return loadStyleChoiceScreen(client, workspaceId, contentOutputId)
}

async function loadPiece(
  client: SupabaseClient,
  workspaceId: string,
  contentOutputId: string,
): Promise<{ runId: string; metadata: unknown; imageCarousel: boolean }> {
  const { data, error } = await client
    .from('content_outputs')
    .select('id, run_id, carousel_copy, content')
    .eq('id', contentOutputId)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (error) throw new Error(`style choice: could not read the piece: ${error.message}`)
  const piece = data as { run_id?: string; carousel_copy?: unknown; content?: unknown } | null
  if (!piece?.run_id || !isUuid(piece.run_id)) throw new StyleChoiceError('Piece not found', 404)
  const run = await client
    .from('runs')
    .select('id, metadata, format_specs!runs_format_spec_id_fkey ( spec_name )')
    .eq('id', piece.run_id)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (run.error) throw new Error(`style choice: could not read the run: ${run.error.message}`)
  if (!run.data) throw new StyleChoiceError('Piece not found', 404)
  const spec = (run.data as { format_specs?: unknown }).format_specs
  const specName = ((Array.isArray(spec) ? spec[0] : spec) as { spec_name?: unknown } | null)?.spec_name
  const kind = (piece.content as { kind?: unknown } | null)?.kind
  return {
    runId: piece.run_id,
    metadata: (run.data as { metadata?: unknown }).metadata,
    // A reel, a video carousel, a Graphic or a text piece is not repainted as a deck of slides.
    imageCarousel: piece.carousel_copy != null && specName !== GRAPHIC_SPEC_NAME && !isMadeVideoKind(kind),
  }
}

export interface StyleSwitchResult {
  choice: StyleChoice
  previousVariantId: string | null
  variantId: string
  keptPrevious: true
}

/**
 * Switch an image carousel onto another of this brand's sets, or back to auto. Opens a new queued
 * render version carrying the choice and leaves the previous version in the table. Does not paint
 * and does not touch `runs.metadata`: `renderQueuedStyleSwitch` paints the version from its own
 * choice and stores the choice on the run once that version is on screen. Refuses while another
 * switch is painting and once the free switches are used up (both in the insert RPC).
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
  const piece = await loadPiece(client, input.workspaceId, input.contentOutputId)
  if (!piece.imageCarousel) throw new StyleChoiceError('Only an image carousel can switch style set.', 400)
  // ENG-1893 — the piece's own copied look is what it switches FROM; it is never a set to switch TO.
  const allSets = await loadSets(client, input.workspaceId, { includeOneOffSetId: rawChoiceSetId(piece.metadata) })
  const previous = recheckStyleChoice(readRawStyleChoice(piece.metadata), allSets)
  const sets = listedSets(allSets)

  const decks = carouselSets(sets)
  let next: StyleChoice | null
  if (input.setId === 'auto') {
    const storyTags = previous?.storyTags ?? []
    const story = await storyForRun(client, piece.runId, input.workspaceId)
    const chosen = await chooseStyleSetForStory(
      { sets: decks, storyTags },
      input.breakTie ?? breakStyleSetTie,
      story,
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
  // A repaint in the set already on screen spends a free switch on the same look.
  if (previous && next.setId === previous.setId) {
    throw new StyleChoiceError(
      input.setId === 'auto'
        ? `Auto picks ${next.name}, which this piece already uses.`
        : `This piece already uses ${next.name}.`,
      400,
    )
  }
  // The paint fails on a set it cannot apply (strict `identityForPieceStyle`); refuse it here instead
  // of queueing a switch that can only fail. The brand's own set is painted from the kit as is.
  if (next.setId !== await brandChosenSetId(client, input.workspaceId)) {
    const set = await loadReferenceSet(client, input.workspaceId, next.setId)
    const usable = set ? await loadUsableByAssetId(client, input.workspaceId, set.items.map((item) => item.assetId)) : null
    if (!set || !usable || deriveReferenceSetSelection(set, usable).assetIds.length === 0) {
      throw new StyleChoiceError(`${next.name} has no pictures that can be used, so the piece cannot be painted in it.`, 400)
    }
  }

  const { data: variants, error: variantError } = await client
    .from('content_render_variants')
    .select('id, method, is_selected, status, updated_at, render_metadata')
    .eq('content_output_id', input.contentOutputId)
    .eq('client_workspace_id', input.workspaceId)
  if (variantError) throw new Error(`style choice: could not read the versions: ${variantError.message}`)
  const rows = (variants ?? []) as Array<{ id: string; method?: string; is_selected?: boolean; status?: string; updated_at?: string; render_metadata?: unknown }>
  // A switch whose function was killed never settled its row, and the RPC refuses every switch while
  // one is queued or rendering. Fail the dead ones first; a switch is free, so nothing is refunded.
  const deadSwitches = rows.filter((row) =>
    metadataRecord(row.render_metadata).styleSwitch === true
    && (row.status === 'queued' || row.status === 'rendering')
    && !renderInFlight(row.status, row.updated_at),
  )
  if (deadSwitches.length > 0) {
    const { error: settleError } = await client
      .from('content_render_variants')
      .update({ status: 'failed' })
      .in('id', deadSwitches.map((row) => row.id))
      .in('status', ['queued', 'rendering'])
    if (settleError) throw new Error(`style choice: could not settle a dead switch: ${settleError.message}`)
  }
  // The RPC refuses while a SWITCH paints; this covers the first paint (or a re-render), which a
  // switch would otherwise take as its previous version and race. Unlocked: a render that starts
  // between this read and the insert is the same race as before, and rare.
  if (rows.some((row) => renderInFlight(row.status, row.updated_at))) {
    throw new StyleChoiceError('This piece is still being painted. Switch once it has finished.', 409)
  }
  const previousVariant = rows.find((row) => row.is_selected) ?? rows[0] ?? null
  // The layered (photo layout) renderer does not paint from style sets, and it writes the piece's
  // pictures directly, so a failed switch would replace the deck on screen.
  if (previousVariant?.method === 'html_css') {
    throw new StyleChoiceError('This deck uses the photo layout, which does not follow a style set. Only a painted carousel can switch style set.', 400)
  }
  const method: CarouselRenderMethod = 'ai_reference'

  const { data, error } = await client.rpc('insert_style_switch_variant', {
    p_content_output_id: input.contentOutputId,
    p_run_id: piece.runId,
    p_workspace_id: input.workspaceId,
    p_method: method,
    p_style_choice: next,
    p_previous_variant_id: previousVariant?.id ?? null,
    p_cap: STYLE_SWITCH_FREE_CAP,
  })
  if (error) throw styleSwitchRpcError(error.message)
  const inserted = styleSwitchInsertRow(data)
  if (!inserted) throw new Error('style choice: the new version was not opened')
  if (!inserted.previous_still_there) throw new Error('style choice: the previous version was removed')

  return {
    choice: next,
    previousVariantId: previousVariant?.id ?? null,
    variantId: inserted.variant_id,
    keptPrevious: true,
  }
}

async function storyForRun(
  client: SupabaseClient,
  runId: string,
  workspaceId: string,
): Promise<{ title: string; summary?: string | null }> {
  const run = await client
    .from('runs')
    .select('news_id')
    .eq('id', runId)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  const newsId = (run.data as { news_id?: unknown } | null)?.news_id
  if (typeof newsId !== 'string' || !newsId) return { title: '' }
  const news = await client
    .from('news')
    .select('title, summary')
    .eq('news_id', newsId)
    .maybeSingle()
  if (news.error || !news.data) return { title: '' }
  const row = news.data as { title?: unknown; summary?: unknown }
  return {
    title: typeof row.title === 'string' ? row.title : '',
    summary: typeof row.summary === 'string' ? row.summary : null,
  }
}

function styleSwitchInsertRow(data: unknown): { variant_id: string; previous_still_there: boolean } | null {
  const row = Array.isArray(data) ? data[0] : data
  if (!row || typeof row !== 'object') return null
  const record = row as { variant_id?: unknown; previous_still_there?: unknown }
  if (typeof record.variant_id !== 'string') return null
  return { variant_id: record.variant_id, previous_still_there: record.previous_still_there === true }
}

function styleSwitchRpcError(message: string): Error {
  if (/style switch cap reached/i.test(message)) {
    return new StyleChoiceError(`This piece has already switched style ${STYLE_SWITCH_FREE_CAP} times. Another switch would be another free re-render, so it was not started.`, 409)
  }
  if (/style switch in progress/i.test(message)) {
    return new StyleChoiceError('A style switch on this piece is still being painted. Try again once it finishes.', 409)
  }
  if (/piece not found/i.test(message)) return new StyleChoiceError('Piece not found', 404)
  if (/the previous version was removed/i.test(message)) return new Error('style choice: the previous version was removed')
  return new Error(`style choice: could not open the new version: ${message}`)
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
    // ENG-1708 — a reel is matched among reel looks only; a video carousel look never makes a reel.
    const video = (await loadSets(client, workspaceId)).filter((set) => set.medium === 'video' && set.format === 'reel')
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
  /**
   * A style switch is being painted: a set that cannot be applied throws, so the switch fails
   * instead of painting the kit's own look under the new set's name.
   */
  options: { strict?: boolean } = {},
): Promise<BrandIdentity> {
  if (!workspaceId || !readRawStyleChoice(metadata)) return identity
  const fallBack = (why: string): BrandIdentity => {
    if (options.strict) throw new Error(`style switch: ${why}`)
    return identity
  }
  try {
    // ENG-1893 — a piece painted in its own copied look still finds that look.
    const sets = await loadSets(client, workspaceId, { includeOneOffSetId: rawChoiceSetId(metadata) })
    const checked = recheckStyleChoice(readRawStyleChoice(metadata), sets)
    if (!checked || checked.medium !== 'carousel') return fallBack('the chosen set is not one of this brand\'s carousel sets')
    // ENG-1653: the brand's own set is already on the kit, with switched-off pictures left out.
    if (checked.setId === identity.visualIdentity?.style_reference_set_id) return identity
    const set = await loadReferenceSet(client, workspaceId, checked.setId)
    if (!set) return fallBack('the chosen set could not be read')
    const usableAssets = await loadUsableByAssetId(client, workspaceId, set.items.map((item) => item.assetId))
    const selection = deriveReferenceSetSelection(set, usableAssets)
    if (selection.assetIds.length === 0) return fallBack('the chosen set has no usable pictures')
    // ENG-1727 — its analysed profile, so the set is not re-analysed on every render and export.
    const styleProfile = await loadReferenceSetStyleProfile(client, workspaceId, set.id).catch((error: unknown) => {
      console.warn('[style-choice] set style profile unread; the set is analysed again:', error instanceof Error ? error.message : error)
      return null
    })
    return applyPieceStyleOverride(identity, {
      setId: set.id,
      setName: set.name,
      assetIds: selection.assetIds,
      assignments: selection.assignments,
      slideCount: selection.slideCount,
      styleProfile,
    })
  } catch (error) {
    if (options.strict) throw error
    console.warn('[style-choice] piece style override skipped:', error instanceof Error ? error.message : error)
    return identity
  }
}
