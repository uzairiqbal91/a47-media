import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-785 — reference SETS: a named, ordered collection of brand reference pictures that can be
 * the chosen style. One optional Cover, one optional Ending, many middle-content slides, in an
 * order that IS the slide order.
 *
 * Tables: `brand_kit_reference_sets` + `brand_kit_reference_set_items` (migration 20260922_01).
 * The kit's style selection for a set is DERIVED from these rows by the database on every write
 * of `brand_kits.visual_identity` (`strip_unusable_style_references`), and every change here
 * touches the kit so that runs. This module is the app side: reads for the screen, the writes a
 * route performs on a person's behalf, and the one derivation the route needs before it writes
 * (to refuse an empty set and to name the missing roles in its response).
 *
 * Every function takes the SERVICE client a route obtained from `resolveWorkspaceActor` and
 * scopes every read and write by `client_workspace_id`, so a set id from another workspace is
 * "not found", never a cross-tenant write.
 */

export type ReferenceSetOrigin = 'upload' | 'instagram_post' | 'instagram_carousel' | 'generated' | 'chat_reference'

/**
 * ENG-1893 — a look copied from an example the operator pasted in chat ("in the style of <Instagram
 * carousel>"), kept for that one piece. Hidden wherever the brand lists its sets (this module's
 * `loadReferenceSets`, the `brand_style_sets` view, migration 20261104_01) until it is saved; still
 * read by id, so the piece that uses it keeps painting in it. The reel precedent is
 * `brand_reel_styles.origin = 'chat_reference'`.
 */
export const ONE_OFF_SET_ORIGIN = 'chat_reference' as const
export type ReferenceSetItemRole = 'cover' | 'closing'

export interface ReferenceSetItem {
  assetId: string
  position: number
  role: ReferenceSetItemRole | null
  enabled: boolean
  /** ENG-788 — the grader had switched this picture off; joining the set put it back on. */
  restoredFromGrader: boolean
}

export interface ReferenceSet {
  id: string
  name: string
  origin: ReferenceSetOrigin
  sourcePostUrl: string | null
  ingestRunId: string | null
  createdAt: string
  updatedAt: string
  /** In position order. */
  items: ReferenceSetItem[]
}

/** The most slides one set can hold — what the layout read accepts per selection. */
export const MAX_REFERENCE_SET_SLIDES = 20
export const MAX_REFERENCE_SET_NAME = 120

type SetRow = {
  id: string
  name: string
  origin: ReferenceSetOrigin
  source_post_url: string | null
  ingest_run_id: string | null
  created_at: string
  updated_at: string
}
type ItemRow = {
  set_id: string
  asset_id: string
  position: number
  role: ReferenceSetItemRole | null
  enabled: boolean
  restored_from_grader: boolean
}

const SET_COLUMNS = 'id, name, origin, source_post_url, ingest_run_id, created_at, updated_at'
const ITEM_COLUMNS = 'set_id, asset_id, position, role, enabled, restored_from_grader'

/** The shape the database's own guard accepts (migration 20260922_01): 8-4-4-4-12 hex. */
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value)

/** Fixed three-letter months: Node's own `en-GB` short month prints "Sept". */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayAndMonth = (when: Date): string => `${when.getUTCDate()} ${MONTHS[when.getUTCMonth()]}`

/** "Upload 22 Sep" — the name a multi-file upload gets when nobody typed one. */
export function defaultUploadSetName(now: Date = new Date()): string {
  return `Upload ${dayAndMonth(now)}`
}

/** A name a person can save: trimmed, non-empty, within the column's limit. */
export function normaliseSetName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim().replace(/\s+/g, ' ')
  if (trimmed.length === 0 || trimmed.length > MAX_REFERENCE_SET_NAME) return null
  return trimmed
}

function itemFromRow(row: ItemRow): ReferenceSetItem {
  return {
    assetId: row.asset_id,
    position: row.position,
    role: row.role,
    enabled: row.enabled,
    restoredFromGrader: row.restored_from_grader,
  }
}

function setFromRow(row: SetRow, items: ItemRow[]): ReferenceSet {
  return {
    id: row.id,
    name: row.name,
    origin: row.origin,
    sourcePostUrl: row.source_post_url,
    ingestRunId: row.ingest_run_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items: items
      .filter((item) => item.set_id === row.id)
      .sort((a, b) => a.position - b.position || a.asset_id.localeCompare(b.asset_id))
      .map(itemFromRow),
  }
}

/**
 * Every set of the workspace with its items, newest set first. ENG-1893 — a one-off look copied in
 * chat is not one of the brand's sets until it is saved, so it is left out.
 */
export async function loadReferenceSets(client: SupabaseClient, workspaceId: string): Promise<ReferenceSet[]> {
  const { data: setRows, error: setError } = await client
    .from('brand_kit_reference_sets')
    .select(SET_COLUMNS)
    .eq('client_workspace_id', workspaceId)
    .neq('origin', ONE_OFF_SET_ORIGIN)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
  if (setError) throw new Error(`reference sets: could not read the sets: ${setError.message}`)
  const sets = (setRows ?? []) as SetRow[]
  if (sets.length === 0) return []
  const { data: itemRows, error: itemError } = await client
    .from('brand_kit_reference_set_items')
    .select(ITEM_COLUMNS)
    .in('set_id', sets.map((set) => set.id))
    .order('position', { ascending: true })
  if (itemError) throw new Error(`reference sets: could not read the set items: ${itemError.message}`)
  const items = (itemRows ?? []) as ItemRow[]
  return sets.map((set) => setFromRow(set, items))
}

/** One set of the workspace, or null when the id is not one of its sets. */
export async function loadReferenceSet(
  client: SupabaseClient,
  workspaceId: string,
  setId: string,
): Promise<ReferenceSet | null> {
  if (!isUuid(setId)) return null
  const { data: setRow, error: setError } = await client
    .from('brand_kit_reference_sets')
    .select(SET_COLUMNS)
    .eq('client_workspace_id', workspaceId)
    .eq('id', setId)
    .maybeSingle()
  if (setError) throw new Error(`reference sets: could not read the set: ${setError.message}`)
  if (!setRow) return null
  const { data: itemRows, error: itemError } = await client
    .from('brand_kit_reference_set_items')
    .select(ITEM_COLUMNS)
    .eq('set_id', setId)
    .order('position', { ascending: true })
  if (itemError) throw new Error(`reference sets: could not read the set items: ${itemError.message}`)
  return setFromRow(setRow as SetRow, (itemRows ?? []) as ItemRow[])
}

/**
 * ENG-1727 — the carousel style profile last analysed for this set (`style_profile`, ENG-1540), or
 * null. A piece painted in a set that is not the kit's own reads it instead of re-analysing the set
 * on every render; the reader still checks it describes the set's current selection.
 */
export async function loadReferenceSetStyleProfile(
  client: SupabaseClient,
  workspaceId: string,
  setId: string,
): Promise<unknown | null> {
  if (!isUuid(setId)) return null
  const { data, error } = await client
    .from('brand_kit_reference_sets')
    .select('style_profile')
    .eq('client_workspace_id', workspaceId)
    .eq('id', setId)
    .maybeSingle()
  if (error) throw new Error(`reference sets: could not read the style profile: ${error.message}`)
  return (data as { style_profile?: unknown } | null)?.style_profile ?? null
}

/** ENG-1727 — keeps a set's analysed profile. Writing it touches no kit (the set triggers watch only its name). */
export async function saveReferenceSetStyleProfile(
  client: SupabaseClient,
  workspaceId: string,
  setId: string,
  profile: unknown,
): Promise<boolean> {
  if (!isUuid(setId)) return false
  const { data, error } = await client
    .from('brand_kit_reference_sets')
    .update({ style_profile: profile })
    .eq('client_workspace_id', workspaceId)
    .eq('id', setId)
    .select('id')
  if (error) throw new Error(`reference sets: could not save the style profile: ${error.message}`)
  return (data ?? []).length > 0
}

export type ReferenceSetSelection = Readonly<{
  /** Enabled, usable slides in position order — the kit's `style_reference_asset_ids`. */
  assetIds: string[]
  /** One entry per selected slide: `cover` / `closing` where set, `content` otherwise. */
  assignments: Array<{ asset_id: string; slide_class: 'cover' | 'content' | 'closing' }>
  slideCount: number
  /** The roles nobody holds — the screen warns, the renderer uses a brand-safe fallback. */
  missingRoles: ReferenceSetItemRole[]
}>

/**
 * What the kit's selection will be for this set — the same rule the database applies
 * (`strip_unusable_style_references`, migration 20260922_01): enabled items whose picture is an
 * image that exists and is not switched off, in position order.
 */
export function deriveReferenceSetSelection(
  set: Pick<ReferenceSet, 'items'>,
  usableById: ReadonlyMap<string, boolean | null>,
): ReferenceSetSelection {
  const selected = set.items.filter((item) =>
    item.enabled && usableById.has(item.assetId) && usableById.get(item.assetId) !== false,
  )
  const assetIds = selected.map((item) => item.assetId)
  const assignments = selected.map((item) => ({
    asset_id: item.assetId,
    slide_class: (item.role ?? 'content') as 'cover' | 'content' | 'closing',
  }))
  const missingRoles: ReferenceSetItemRole[] = []
  if (!selected.some((item) => item.role === 'cover')) missingRoles.push('cover')
  if (!selected.some((item) => item.role === 'closing')) missingRoles.push('closing')
  return { assetIds, assignments, slideCount: assetIds.length, missingRoles }
}

/** The eye of every image picture the set names, keyed by id; a picture that is gone is absent. */
export async function loadUsableByAssetId(
  client: SupabaseClient,
  workspaceId: string,
  assetIds: string[],
): Promise<Map<string, boolean | null>> {
  if (assetIds.length === 0) return new Map()
  const { data, error } = await client
    .from('brand_kit_assets')
    .select('id, is_usable')
    .eq('client_workspace_id', workspaceId)
    .eq('kind', 'image')
    .in('id', assetIds)
  if (error) throw new Error(`reference sets: could not read the pictures: ${error.message}`)
  return new Map(((data ?? []) as Array<{ id: string; is_usable: boolean | null }>).map((row) => [row.id, row.is_usable]))
}

/**
 * ENG-785 — make a set the kit's chosen style. The caller names the set; everything else (ids in
 * position order, Cover / Ending / content roles, count) is derived from the set's rows here AND
 * again by the database on the write (migration 20260922_01), so what is stored is what every
 * later read finds. Returns what was stored plus the roles nobody holds.
 */
export async function selectReferenceSetAsStyle(
  client: SupabaseClient,
  workspaceId: string,
  setId: string,
): Promise<{
  stored: Record<string, unknown>
  selection: ReferenceSetSelection
  set: ReferenceSet
  /** Slides the database left out because their picture went off between the read and the write. */
  switchedOffNow: string[]
}> {
  const set = await loadReferenceSet(client, workspaceId, setId)
  if (!set) throw new ReferenceSetError('Set not found', 404)
  // ENG-1893 — a look copied for one piece never becomes the brand's style by the back door.
  if (set.origin === ONE_OFF_SET_ORIGIN) {
    throw new ReferenceSetError('This look was copied for one piece only. Save it as a style set first.', 409)
  }
  const usable = await loadUsableByAssetId(client, workspaceId, set.items.map((item) => item.assetId))
  const selection = deriveReferenceSetSelection(set, usable)
  if (selection.assetIds.length === 0) {
    throw new ReferenceSetError('This set has no slide that can be a style — switch at least one on', 400)
  }
  if (selection.assetIds.length > MAX_REFERENCE_SET_SLIDES) {
    throw new ReferenceSetError(`A style can use at most ${MAX_REFERENCE_SET_SLIDES} slides — switch some off`, 400)
  }
  const { data: kit, error: kitError } = await client
    .from('brand_kits')
    .select('id, visual_identity')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (kitError || !kit) throw new ReferenceSetError('Brand kit not found', 404)
  const currentIdentity = (kit as { visual_identity?: Record<string, unknown> | null }).visual_identity ?? {}
  // A profile describes ONE selection; the previous one's goes with it.
  const {
    carousel_style_profile: _staleProfile,
    style_reference_assignments: _staleAssignments,
    ...identityWithoutProfile
  } = currentIdentity
  const { data: storedRows, error: updateError } = await client
    .from('brand_kits')
    .update({
      visual_identity: {
        ...identityWithoutProfile,
        style_reference_asset_ids: selection.assetIds,
        style_reference_slide_count: selection.slideCount,
        style_reference_complete: true,
        style_reference_kind: 'reference_set',
        style_reference_assignments: selection.assignments,
        style_reference_set_id: set.id,
        style_reference_set_name: set.name,
      },
      updated_at: new Date().toISOString(),
    })
    .eq('id', (kit as { id: string }).id)
    .select('visual_identity')
  if (updateError) throw new Error(`reference sets: could not save the style: ${updateError.message}`)
  const stored = ((storedRows ?? []) as Array<{ visual_identity?: Record<string, unknown> | null }>)[0]?.visual_identity ?? {}
  // ENG-1653: the chosen style is also the brand's default style set. The trigger from migration
  // 20261024_01 clears every other default. The label only; the style is already saved above.
  try {
    const { error: defaultError } = await client
      .from('brand_kit_reference_sets')
      .update({ is_style_default: true })
      .eq('id', set.id)
      .eq('client_workspace_id', workspaceId)
    if (defaultError) throw new Error(defaultError.message)
  } catch (error) {
    console.warn('[reference-sets] could not mark the chosen style as the default:', error instanceof Error ? error.message : error)
  }
  const storedIds = Array.isArray(stored.style_reference_asset_ids) ? (stored.style_reference_asset_ids as string[]) : []
  return { stored, selection, set, switchedOffNow: selection.assetIds.filter((id) => !storedIds.includes(id)) }
}

export class ReferenceSetError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409) {
    super(message)
    this.name = 'ReferenceSetError'
  }
}

/**
 * A new set from pictures the workspace owns, in the order given. Refuses a duplicate id, a
 * picture that is not this workspace's image, and more slides than one set can hold.
 */
export async function createReferenceSet(
  client: SupabaseClient,
  input: {
    workspaceId: string
    brandKitId: string
    name: string
    origin: ReferenceSetOrigin
    assetIds: string[]
    sourcePostUrl?: string | null
    ingestRunId?: string | null
  },
): Promise<ReferenceSet> {
  const ids = Array.from(new Set(input.assetIds))
  if (ids.length !== input.assetIds.length) throw new ReferenceSetError('A picture can be in a set only once', 400)
  if (ids.length > MAX_REFERENCE_SET_SLIDES) {
    throw new ReferenceSetError(`A set holds at most ${MAX_REFERENCE_SET_SLIDES} slides`, 400)
  }
  if (ids.some((id) => !isUuid(id))) throw new ReferenceSetError('Every picture id must be a valid id', 400)
  const restored = new Set<string>()
  if (ids.length > 0) {
    const owned = await loadUsableByAssetId(client, input.workspaceId, ids)
    const missing = ids.filter((id) => !owned.has(id))
    if (missing.length > 0) throw new ReferenceSetError('One or more pictures were not found', 404)
    // ENG-788 — a picture inside a set is never off by the grader's hand; the set's own per-slide
    // eye is the only way a slide goes dark. A picture that was off when it joined comes back on
    // and the item says so (a person's own eye-off cannot be told apart today — the ticket says
    // so — so every off picture comes back on, and the screen names how many).
    for (const id of ids) if (owned.get(id) === false) restored.add(id)
    if (restored.size > 0) await restoreSwitchedOffPictures(client, input.workspaceId, Array.from(restored))
  }
  const { data: setRow, error: setError } = await client
    .from('brand_kit_reference_sets')
    .insert({
      brand_kit_id: input.brandKitId,
      client_workspace_id: input.workspaceId,
      name: input.name,
      origin: input.origin,
      source_post_url: input.sourcePostUrl ?? null,
      ingest_run_id: input.ingestRunId ?? null,
    })
    .select(SET_COLUMNS)
    .single()
  if (setError || !setRow) {
    if (setError?.code === '23505') throw new ReferenceSetError('A set for this post already exists', 409)
    throw new Error(`reference sets: could not create the set: ${setError?.message ?? 'no row'}`)
  }
  const set = setRow as SetRow
  if (ids.length > 0) {
    const { error: itemError } = await client
      .from('brand_kit_reference_set_items')
      .insert(ids.map((assetId, position) => ({
        set_id: set.id,
        asset_id: assetId,
        position,
        restored_from_grader: restored.has(assetId),
      })))
    if (itemError) {
      // Leave no half-made set behind: the rows cascade with it.
      await client.from('brand_kit_reference_sets').delete().eq('id', set.id)
      throw new Error(`reference sets: could not add the slides: ${itemError.message}`)
    }
  }
  return (await loadReferenceSet(client, input.workspaceId, set.id)) as ReferenceSet
}

/** The set a scraped carousel became, if it has (keyed by its post URL within the kit). */
export async function findReferenceSetByPostUrl(
  client: SupabaseClient,
  workspaceId: string,
  sourcePostUrl: string,
): Promise<ReferenceSet | null> {
  const { data, error } = await client
    .from('brand_kit_reference_sets')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .eq('source_post_url', sourcePostUrl)
    .maybeSingle()
  if (error) throw new Error(`reference sets: could not look the post up: ${error.message}`)
  if (!data) return null
  return loadReferenceSet(client, workspaceId, (data as { id: string }).id)
}

/**
 * ENG-785 step 5 — a read-time carousel group (one Instagram post's slides, grouped from
 * `brand_kit_asset_sources`) becomes a persisted set the first time a person edits it. Idempotent:
 * the second call finds the set the first made. Slides come in `slide_index` order; a slide whose
 * picture is gone is simply absent.
 */
export async function materialiseCarouselSet(
  client: SupabaseClient,
  input: { workspaceId: string; brandKitId: string; ingestRunId: string; postKey: string; name?: string; origin?: ReferenceSetOrigin },
): Promise<{ set: ReferenceSet; created: boolean; restoredAssetIds: string[] }> {
  const { data: occurrenceRows, error } = await client
    .from('brand_kit_asset_sources')
    .select('asset_id, source_post_url, slide_index, slide_count, source_timestamp')
    .eq('brand_kit_id', input.brandKitId)
    .eq('ingest_run_id', input.ingestRunId)
    .eq('source_post_key', input.postKey)
    .order('slide_index', { ascending: true })
  if (error) throw new Error(`reference sets: could not read the carousel: ${error.message}`)
  const occurrences = (occurrenceRows ?? []) as Array<{
    asset_id: string
    source_post_url: string | null
    slide_index: number
    slide_count: number
    source_timestamp: string | null
  }>
  if (occurrences.length === 0) throw new ReferenceSetError('Carousel not found', 404)

  const postUrl = occurrences[0].source_post_url ?? `${input.ingestRunId}:${input.postKey}`
  const existing = await findReferenceSetByPostUrl(client, input.workspaceId, postUrl)
  // ENG-1893 — the same post was copied as a one-off look in chat first (one set per post): a person
  // saving it here means it is the brand's set now, so it stops being hidden.
  if (existing) {
    const set = existing.origin === ONE_OFF_SET_ORIGIN
      ? await keepOneOffSet(client, input.workspaceId, existing, input.origin && input.origin !== ONE_OFF_SET_ORIGIN ? input.origin : 'instagram_carousel')
      : existing
    return { set, created: false, restoredAssetIds: [] }
  }

  const assetIds: string[] = []
  for (const occurrence of occurrences) {
    if (!assetIds.includes(occurrence.asset_id)) assetIds.push(occurrence.asset_id)
  }
  const usable = await loadUsableByAssetId(client, input.workspaceId, assetIds)
  const present = assetIds.filter((id) => usable.has(id))
  if (present.length === 0) throw new ReferenceSetError('Carousel not found', 404)

  // ENG-788 — a slide the grader switched off comes back on when the carousel becomes a set
  // (`createReferenceSet` does that for every set and marks the item), so the toast can say so.
  const set = await createReferenceSet(client, {
    workspaceId: input.workspaceId,
    brandKitId: input.brandKitId,
    name: input.name ?? carouselSetName(occurrences[0].source_timestamp, postUrl),
    origin: input.origin ?? 'instagram_carousel',
    assetIds: present.slice(0, MAX_REFERENCE_SET_SLIDES),
    sourcePostUrl: postUrl,
    ingestRunId: input.ingestRunId,
  })
  return { set, created: true, restoredAssetIds: restoredAssetIdsOf(set) }
}

/**
 * ENG-1893 — a one-off look a person chose to keep becomes an ordinary set of the brand (shown in
 * the lists again). A set that is not one-off is returned as it is.
 */
export async function keepOneOffSet(
  client: SupabaseClient,
  workspaceId: string,
  set: ReferenceSet,
  origin: Exclude<ReferenceSetOrigin, typeof ONE_OFF_SET_ORIGIN> = 'instagram_post',
): Promise<ReferenceSet> {
  if (set.origin !== ONE_OFF_SET_ORIGIN) return set
  const { error } = await client
    .from('brand_kit_reference_sets')
    .update({ origin, updated_at: new Date().toISOString() })
    .eq('client_workspace_id', workspaceId)
    .eq('id', set.id)
    .eq('origin', ONE_OFF_SET_ORIGIN)
  if (error) throw new Error(`reference sets: could not keep the copied look: ${error.message}`)
  return { ...set, origin }
}

/**
 * ENG-1893 — the pictures that are only in one-off looks copied in chat: mirrored from someone else's
 * post (`ingest_run_id` null, `source_url` set — an upload has no source URL, a scrape has a run) and
 * in no set the brand keeps. They are hidden from the brand's own picture lists and never become its
 * fallback references. A picture that is also in a kept set, or that was the brand's own before
 * (dedupe on its bytes), is not in this set.
 */
export async function loadOneOffOnlyAssetIds(client: SupabaseClient, workspaceId: string): Promise<Set<string>> {
  const { data: oneOffRows, error: oneOffError } = await client
    .from('brand_kit_reference_sets')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .eq('origin', ONE_OFF_SET_ORIGIN)
  if (oneOffError) throw new Error(`reference sets: could not read the copied looks: ${oneOffError.message}`)
  const oneOffIds = ((oneOffRows ?? []) as Array<{ id: string }>).map((row) => row.id)
  if (oneOffIds.length === 0) return new Set()
  const { data: itemRows, error: itemError } = await client
    .from('brand_kit_reference_set_items')
    .select('asset_id')
    .in('set_id', oneOffIds)
  if (itemError) throw new Error(`reference sets: could not read the copied looks' slides: ${itemError.message}`)
  const candidates = Array.from(new Set(((itemRows ?? []) as Array<{ asset_id: string }>).map((row) => row.asset_id)))
  if (candidates.length === 0) return new Set()
  const [memberships, assets] = await Promise.all([
    client.from('brand_kit_reference_set_items').select('asset_id, set_id').in('asset_id', candidates),
    client
      .from('brand_kit_assets')
      .select('id')
      .eq('client_workspace_id', workspaceId)
      .in('id', candidates)
      .is('ingest_run_id', null)
      .not('source_url', 'is', null),
  ])
  if (memberships.error) throw new Error(`reference sets: could not read the slides' sets: ${memberships.error.message}`)
  if (assets.error) throw new Error(`reference sets: could not read the copied pictures: ${assets.error.message}`)
  const oneOff = new Set(oneOffIds)
  const kept = new Set(((memberships.data ?? []) as Array<{ asset_id: string; set_id: string }>)
    .filter((row) => !oneOff.has(row.set_id))
    .map((row) => row.asset_id))
  return new Set(((assets.data ?? []) as Array<{ id: string }>).map((row) => row.id).filter((id) => !kept.has(id)))
}

/**
 * ENG-2411 — the website or social reads a style set was built from. Such a read is an example,
 * often another company's posts (Proof & Crumb's sets came from three coffee shops), so its
 * pictures never become the brand's fallback references. The chosen set reaches the painter by its
 * own path, with its pictures blurred.
 */
export async function loadStyleSetSourceRunIds(client: SupabaseClient, workspaceId: string): Promise<Set<string>> {
  const { data, error } = await client
    .from('brand_kit_reference_sets')
    .select('ingest_run_id')
    .eq('client_workspace_id', workspaceId)
    .not('ingest_run_id', 'is', null)
  if (error) throw new Error(`reference sets: could not read where the sets came from: ${error.message}`)
  return new Set(((data ?? []) as Array<{ ingest_run_id: string | null }>).map((row) => row.ingest_run_id).filter((id): id is string => Boolean(id)))
}

/** The slides of a set that were off by the grader's hand and came back on by joining it (ENG-788). */
export function restoredAssetIdsOf(set: Pick<ReferenceSet, 'items'>): string[] {
  return set.items.filter((item) => item.restoredFromGrader).map((item) => item.assetId)
}

/**
 * ENG-788 — switch pictures back on and stamp the grader's attempt, so neither the upload-time
 * scorer nor the backlog cron decides their eye again. The set's per-slide `enabled` is the only
 * eye a set slide has from here.
 */
export async function restoreSwitchedOffPictures(client: SupabaseClient, workspaceId: string, assetIds: string[]): Promise<void> {
  if (assetIds.length === 0) return
  const { error } = await client
    .from('brand_kit_assets')
    .update({ is_usable: true, text_density_checked_at: new Date().toISOString() })
    .eq('client_workspace_id', workspaceId)
    .in('id', assetIds)
  if (error) throw new Error(`reference sets: could not switch the slides back on: ${error.message}`)
}

/** "Carousel · 22 Sep" — a scraped carousel's set name, from its post date when it has one. */
export function carouselSetName(sourceTimestamp: string | null, postUrl: string): string {
  const when = sourceTimestamp ? new Date(sourceTimestamp) : null
  const handle = /instagram\.com\/([^/?#]+)\/(?:p|reel|reels)\//i.exec(postUrl)?.[1]
  const who = handle && handle !== 'p' ? `@${handle}` : 'Carousel'
  if (!when || Number.isNaN(when.getTime())) return who
  return `${who} · ${dayAndMonth(when)}`
}

async function requireSet(client: SupabaseClient, workspaceId: string, setId: string): Promise<ReferenceSet> {
  const set = await loadReferenceSet(client, workspaceId, setId)
  if (!set) throw new ReferenceSetError('Set not found', 404)
  return set
}

export async function renameReferenceSet(
  client: SupabaseClient,
  workspaceId: string,
  setId: string,
  name: string,
): Promise<ReferenceSet> {
  await requireSet(client, workspaceId, setId)
  const { error } = await client
    .from('brand_kit_reference_sets')
    .update({ name, updated_at: new Date().toISOString() })
    .eq('client_workspace_id', workspaceId)
    .eq('id', setId)
  if (error) throw new Error(`reference sets: could not rename the set: ${error.message}`)
  return requireSet(client, workspaceId, setId)
}

/** New order = the array's order; must name every slide of the set exactly once. */
export async function reorderReferenceSet(
  client: SupabaseClient,
  workspaceId: string,
  setId: string,
  assetIds: string[],
): Promise<ReferenceSet> {
  const set = await requireSet(client, workspaceId, setId)
  const current = new Set(set.items.map((item) => item.assetId))
  const given = new Set(assetIds)
  if (given.size !== assetIds.length || given.size !== current.size || assetIds.some((id) => !current.has(id))) {
    throw new ReferenceSetError('The new order must name every slide of the set exactly once', 400)
  }
  const { error } = await client.rpc('brand_kit_reference_set_reorder', { p_set_id: setId, p_asset_ids: assetIds })
  if (error) throw new Error(`reference sets: could not reorder the set: ${error.message}`)
  return requireSet(client, workspaceId, setId)
}

/**
 * Give a slide a role, or take it away (`null`). One Cover and one Ending per set: the previous
 * holder loses it. ENG-705 — a slide switched off cannot hold a role.
 */
export async function setReferenceSetItemRole(
  client: SupabaseClient,
  workspaceId: string,
  setId: string,
  assetId: string,
  role: ReferenceSetItemRole | null,
): Promise<ReferenceSet> {
  const set = await requireSet(client, workspaceId, setId)
  const item = set.items.find((candidate) => candidate.assetId === assetId)
  if (!item) throw new ReferenceSetError('Slide not found in this set', 404)
  if (role && !item.enabled) {
    throw new ReferenceSetError('This slide is switched off — switch it on to make it the Cover or Ending', 400)
  }
  if (role) {
    const { error: clearError } = await client
      .from('brand_kit_reference_set_items')
      .update({ role: null })
      .eq('set_id', setId)
      .eq('role', role)
      .neq('asset_id', assetId)
    if (clearError) throw new Error(`reference sets: could not clear the previous ${role}: ${clearError.message}`)
  }
  const { error } = await client
    .from('brand_kit_reference_set_items')
    .update({ role })
    .eq('set_id', setId)
    .eq('asset_id', assetId)
  if (error) throw new Error(`reference sets: could not set the role: ${error.message}`)
  await touchSet(client, setId)
  return requireSet(client, workspaceId, setId)
}

/** The per-slide eye. Switching a slide off also takes its Cover / Ending role away (ENG-705). */
export async function setReferenceSetItemEnabled(
  client: SupabaseClient,
  workspaceId: string,
  setId: string,
  assetId: string,
  enabled: boolean,
): Promise<{ set: ReferenceSet; droppedRole: ReferenceSetItemRole | null }> {
  const set = await requireSet(client, workspaceId, setId)
  const item = set.items.find((candidate) => candidate.assetId === assetId)
  if (!item) throw new ReferenceSetError('Slide not found in this set', 404)
  const droppedRole = !enabled && item.role ? item.role : null
  const { error } = await client
    .from('brand_kit_reference_set_items')
    .update({ enabled, ...(droppedRole ? { role: null } : {}) })
    .eq('set_id', setId)
    .eq('asset_id', assetId)
  if (error) throw new Error(`reference sets: could not switch the slide: ${error.message}`)
  await touchSet(client, setId)
  return { set: await requireSet(client, workspaceId, setId), droppedRole }
}

/** Take a slide out of a set. The picture stays in the workspace. */
export async function removeReferenceSetItem(
  client: SupabaseClient,
  workspaceId: string,
  setId: string,
  assetId: string,
): Promise<ReferenceSet> {
  const set = await requireSet(client, workspaceId, setId)
  if (!set.items.some((candidate) => candidate.assetId === assetId)) {
    throw new ReferenceSetError('Slide not found in this set', 404)
  }
  const { error } = await client
    .from('brand_kit_reference_set_items')
    .delete()
    .eq('set_id', setId)
    .eq('asset_id', assetId)
  if (error) throw new Error(`reference sets: could not remove the slide: ${error.message}`)
  await touchSet(client, setId)
  return requireSet(client, workspaceId, setId)
}

/** Append a picture to a set, last. Roles are not carried. A picture already in it is left as is. */
export async function appendReferenceSetItem(
  client: SupabaseClient,
  workspaceId: string,
  setId: string,
  assetId: string,
  options: { restoredFromGrader?: boolean } = {},
): Promise<ReferenceSet> {
  const set = await requireSet(client, workspaceId, setId)
  if (set.items.some((candidate) => candidate.assetId === assetId)) return set
  if (set.items.length >= MAX_REFERENCE_SET_SLIDES) {
    throw new ReferenceSetError(`A set holds at most ${MAX_REFERENCE_SET_SLIDES} slides`, 400)
  }
  const owned = await loadUsableByAssetId(client, workspaceId, [assetId])
  if (!owned.has(assetId)) throw new ReferenceSetError('Picture not found', 404)
  // ENG-788 — the same rule as a new set: a picture that was off comes back on by joining.
  const restoredFromGrader = options.restoredFromGrader ?? owned.get(assetId) === false
  if (owned.get(assetId) === false) await restoreSwitchedOffPictures(client, workspaceId, [assetId])
  const position = set.items.reduce((max, item) => Math.max(max, item.position), -1) + 1
  const { error } = await client
    .from('brand_kit_reference_set_items')
    .insert({ set_id: setId, asset_id: assetId, position, restored_from_grader: restoredFromGrader })
  if (error) throw new Error(`reference sets: could not add the slide: ${error.message}`)
  await touchSet(client, setId)
  return requireSet(client, workspaceId, setId)
}

/** Move a slide from one set to another (appended last, no role). */
export async function moveReferenceSetItem(
  client: SupabaseClient,
  workspaceId: string,
  fromSetId: string,
  toSetId: string,
  assetId: string,
): Promise<{ from: ReferenceSet; to: ReferenceSet }> {
  if (fromSetId === toSetId) throw new ReferenceSetError('The slide is already in that set', 400)
  await requireSet(client, workspaceId, toSetId)
  const to = await appendReferenceSetItem(client, workspaceId, toSetId, assetId)
  const from = await removeReferenceSetItem(client, workspaceId, fromSetId, assetId)
  return { from, to }
}

/** Delete a set. Its pictures stay; a kit that had it selected loses the selection (database rule). */
export async function deleteReferenceSet(client: SupabaseClient, workspaceId: string, setId: string): Promise<void> {
  await requireSet(client, workspaceId, setId)
  const { error } = await client
    .from('brand_kit_reference_sets')
    .delete()
    .eq('client_workspace_id', workspaceId)
    .eq('id', setId)
  if (error) throw new Error(`reference sets: could not delete the set: ${error.message}`)
}

async function touchSet(client: SupabaseClient, setId: string): Promise<void> {
  await client.from('brand_kit_reference_sets').update({ updated_at: new Date().toISOString() }).eq('id', setId)
}
