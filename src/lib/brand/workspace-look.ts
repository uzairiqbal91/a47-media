/**
 * ENG-2131 — the writes behind a brand workspace's look (colours, fonts, logo), shared by the Brand
 * screen's routes and `my_brand` in chat so both save the same rows the renderers read:
 *
 *   - colours: `brand_kits.color_overrides`, the roles that win over every learned colour
 *     (`applyManualColorOverrides` in carousel-theme.ts);
 *   - fonts: `brand_kit_font_selections`, one row per role (`loadWorkspaceFont`);
 *   - logo: a `brand_kit_assets` row with `kind = 'logo'` (the ad, reel and carousel marks; the Brand
 *     screen shows it, `loadBrandBook`), the previous one switched off.
 *
 * Callers authorize first (`resolveWorkspaceActor` + `forbidIfExternal`). Every write is scoped by the
 * workspace's own kit, never by a request field.
 */
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { parseBrandColorOverrides, type BrandColorOverrides } from '@/lib/brand/brand-color-overrides'
import { normalizeFontFamily } from '@/lib/brand/font-file'
import { BRAND_KIT_BUCKET, persistAsset, type MirroredAsset, type PersistedAsset } from '@/lib/ingest/mirror-images'
import { scoreUploadedBrandAsset } from '@/lib/ingest/score-brand-asset'
import { isStyleSetStoragePath } from '@/lib/content/carousel-style-reference-clean'

export type FontRole = 'heading' | 'body' | 'accent'

const UNIQUE_VIOLATION = '23505'

async function kitOfWorkspace(client: SupabaseClient, workspaceId: string): Promise<string | null> {
  const { data, error } = await client.from('brand_kits').select('id').eq('client_workspace_id', workspaceId).maybeSingle()
  if (error) throw new Error(`Brand kit read failed: ${error.message}`)
  return (data as { id?: string } | null)?.id ?? null
}

/**
 * The workspace's brand kit: the one it points at; else a kit already made for it but never linked (a
 * kit is one per workspace, `client_workspace_id` unique); else a new one. Two callers racing to make it
 * both end on the same kit (the loser re-reads after the unique violation). The kit is linked either way.
 */
export async function ensureWorkspaceBrandKitId(
  client: SupabaseClient,
  workspaceId: string,
  knownKitId: string | null,
): Promise<string> {
  if (knownKitId) return knownKitId
  let id = await kitOfWorkspace(client, workspaceId)
  if (!id) {
    // A client kit intentionally omits `publisher_id` (see app/api/w/[workspaceId]/brand-kit/route.ts).
    const { data, error } = await client.from('brand_kits').insert({ client_workspace_id: workspaceId }).select('id').single()
    if (error && (error as { code?: string }).code === UNIQUE_VIOLATION) id = await kitOfWorkspace(client, workspaceId)
    else if (error) throw new Error(`Brand kit could not be made: ${error.message}`)
    else id = (data as { id?: string } | null)?.id ?? null
  }
  if (!id) throw new Error('Brand kit could not be made: no id')
  const { error: linkError } = await client.from('client_workspaces').update({ brand_kit_id: id }).eq('id', workspaceId)
  if (linkError) throw new Error(`Brand kit could not be linked: ${linkError.message}`)
  return id
}

/**
 * Merge colour roles into the kit's `color_overrides`, keeping the roles not named. Throws on a value
 * `parseBrandColorOverrides` refuses (an unknown role or a bad hex), before anything is written.
 */
export async function mergeWorkspaceColorOverrides(
  client: SupabaseClient,
  brandKitId: string,
  colors: BrandColorOverrides,
): Promise<BrandColorOverrides> {
  const next = parseBrandColorOverrides(colors) ?? {}
  const { data, error } = await client.from('brand_kits').select('color_overrides').eq('id', brandKitId).maybeSingle()
  if (error) throw new Error(`Brand colours could not be read: ${error.message}`)
  let saved: BrandColorOverrides = {}
  try {
    saved = parseBrandColorOverrides((data as { color_overrides?: unknown } | null)?.color_overrides) ?? {}
  } catch {
    // A stored value the parser refuses is replaced by the roles given, never merged into.
  }
  const merged = { ...saved, ...next }
  const { error: saveError } = await client
    .from('brand_kits')
    .update({ color_overrides: merged, updated_at: new Date().toISOString() })
    .eq('id', brandKitId)
  if (saveError) throw new Error(`Brand colours could not be saved: ${saveError.message}`)
  return merged
}

/** The active catalogue face of a family: upright first, then the one closest to the role's weight. */
export async function catalogFontForFamily(
  client: SupabaseClient,
  family: string,
  weight: number,
): Promise<{ id: string; family: string } | null> {
  const key = normalizeFontFamily(family)
  if (!key) return null
  const { data, error } = await client
    .from('system_font_catalog')
    .select('id, family_name, font_weight, font_style')
    .eq('family_key', key)
    .eq('status', 'active')
  if (error) throw new Error(`Font catalogue could not be read: ${error.message}`)
  const rows = (data ?? []) as Array<{ id: string; family_name: string; font_weight: number | null; font_style: string | null }>
  const italic = (row: (typeof rows)[number]) => ((row.font_style ?? 'normal') === 'normal' ? 0 : 1)
  const best = rows.sort((a, b) =>
    italic(a) - italic(b) || Math.abs((a.font_weight ?? 400) - weight) - Math.abs((b.font_weight ?? 400) - weight))[0]
  return best ? { id: best.id, family: best.family_name } : null
}

/** Letters only, for comparing font names: "Baskervville" and "Libre Baskerville" share most of their pairs. */
function letterPairs(value: string): string[] {
  const letters = value.toLowerCase().replace(/[^a-z]/g, '')
  return Array.from({ length: Math.max(letters.length - 1, 0) }, (_, i) => letters.slice(i, i + 2))
}

function nameLikeness(a: string, b: string): number {
  const left = letterPairs(a)
  const right = letterPairs(b)
  if (left.length === 0 || right.length === 0) return 0
  const pool = [...right]
  let shared = 0
  for (const pair of left) {
    const at = pool.indexOf(pair)
    if (at >= 0) { shared++; pool.splice(at, 1) }
  }
  return (2 * shared) / (left.length + right.length)
}

/**
 * ENG-2147 — the type a requested name says it is, when it says ("Source Sans Pro" is a sans, "Roboto
 * Slab" a serif), so a suggestion never crosses types on a shared word.
 */
function requestedCategory(family: string): 'serif' | 'sans' | null {
  const words = family.toLowerCase()
  if (/\bsans\b|\bgrotesk\b|\bgothic\b/.test(words)) return 'sans'
  if (/\bserif\b|\bslab\b|\bantiqua\b/.test(words)) return 'serif'
  return null
}

function sameType(asked: 'serif' | 'sans', category: string): boolean {
  return asked === 'serif' ? category === 'serif' : category === 'sans' || category === 'condensed_sans'
}

/**
 * ENG-2147 — when a font is not in A47's catalogue: the active families, and the one whose name is
 * closest to the one asked for, of the same type when the name says its type (null when none is close
 * enough to be a sensible suggestion).
 */
export async function closestCatalogFamily(
  client: SupabaseClient,
  family: string,
): Promise<{ closest: string | null; families: string[] }> {
  const { data, error } = await client
    .from('system_font_catalog')
    .select('family_name, category')
    .eq('status', 'active')
    .limit(1000)
  if (error) throw new Error(`Font catalogue could not be read: ${error.message}`)
  const byFamily = new Map<string, string>()
  for (const row of (data ?? []) as Array<{ family_name: string; category: string | null }>) byFamily.set(row.family_name, row.category ?? '')
  const families = [...byFamily.keys()].sort()
  const asked = requestedCategory(family)
  let closest: string | null = null
  let best = 0
  for (const candidate of families) {
    if (asked && !sameType(asked, byFamily.get(candidate) ?? '')) continue
    const score = nameLikeness(family, candidate)
    if (score > best) { best = score; closest = candidate }
  }
  return { closest: best >= 0.6 ? closest : null, families }
}

/** Save one role's font, the one row per kit and role the fonts route writes. */
export async function selectWorkspaceFont(
  client: SupabaseClient,
  params: {
    workspaceId: string
    brandKitId: string
    role: FontRole
    systemFontId: string | null
    uploadedFontId: string | null
    actorUserId: string
    /** A pick from "find my fonts" (ENG-1552): the run's own confidence, rank and samples. */
    detected?: { confidence: number; metadata: Record<string, unknown> } | null
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await client.from('brand_kit_font_selections').upsert({
    brand_kit_id: params.brandKitId,
    client_workspace_id: params.workspaceId,
    role: params.role,
    system_font_id: params.systemFontId,
    uploaded_font_id: params.uploadedFontId,
    selection_source: params.detected ? 'detector' : 'manual',
    match_confidence: params.detected ? params.detected.confidence : 1,
    detection_metadata: params.detected ? params.detected.metadata : {},
    created_by: params.actorUserId,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'brand_kit_id,role' })
  return error ? { ok: false, error: error.message } : { ok: true }
}

/**
 * Picture bytes (already checked to be a raster image) into the brand kit's bucket at the
 * content-addressed, workspace-keyed path the upload route uses. `sourceUrl` is provenance only: pass a
 * durable link, never a signed one.
 */
export async function storeBrandPicture(
  client: SupabaseClient,
  params: { workspaceId: string; brandKitId: string; bytes: Buffer; mime: string; ext: string; sourceUrl: string },
): Promise<MirroredAsset> {
  const sha1 = createHash('sha1').update(params.bytes).digest('hex')
  const storagePath = `${params.workspaceId}/${params.brandKitId}/${sha1}.${params.ext}`
  const { error } = await client.storage.from(BRAND_KIT_BUCKET).upload(storagePath, params.bytes, { contentType: params.mime, upsert: true })
  if (error) throw new Error(`Picture could not be stored: ${error.message}`)
  return { storagePath, sha1, sourceUrl: params.sourceUrl }
}

/** Which step of saving a reference photo failed: the file, or its row. */
export class ReferenceImageSaveError extends Error {
  constructor(readonly stage: 'upload' | 'persist' | 'read', message: string) {
    super(message)
    this.name = 'ReferenceImageSaveError'
  }
}

/** Where a picture already in the brand kit is, so a reply never claims it was added. */
export type PicturePlacement =
  | { kind: 'brand_photo' }
  | { kind: 'logo' }
  | { kind: 'set'; setName: string | null }
  | { kind: 'read'; source: string | null }
  /** ENG-2419 — one of a style round's painted slides that no set uses yet (removed 30 days unsaved). */
  | { kind: 'style_preview' }

export type SavedReferenceImage = {
  id: string
  /** The same picture was already in the brand kit (content-addressed): nothing was stored or graded again. */
  reused: boolean
  placement: PicturePlacement
  brandKitId: string
  /** After the text grader: false when it switched the photo off (or a person had). */
  usable: boolean
  textDensity: number | null
}

type ExistingPicture = { id: string; kind: string; ingest_run_id: string | null; is_usable: boolean | null; text_density: number | null; storage_path: string | null }

const EXISTING_COLUMNS = 'id, kind, ingest_run_id, is_usable, text_density, storage_path'

/**
 * ENG-2419 (Andre, 27 Nov) — a style round's painted slide that nothing else keeps: a preview of a
 * letter not saved, which the round's 30-day cleanup may remove. A photo with its bytes is not added as
 * a brand photo; the person is told to save that set instead.
 *
 * The same keeps as the cleanup (`clean_up_style_round`): a plain picture in a `style-sets/` folder, in
 * no set, brought in by no read (a read whose bytes matched keeps it), and not in the style selection.
 * A failed read answers false, so the person is never told to save a set on a guess.
 */
export async function isUnsavedStylePreview(
  client: SupabaseClient,
  row: { id: string; kind: string; ingest_run_id: string | null; storage_path?: string | null },
  brandKitId: string,
): Promise<boolean> {
  if (row.kind !== 'image' || row.ingest_run_id || !isStyleSetStoragePath(row.storage_path)) return false
  const [item, source, kit] = await Promise.all([
    client.from('brand_kit_reference_set_items').select('set_id').eq('asset_id', row.id).limit(1).maybeSingle(),
    client.from('brand_kit_asset_sources').select('asset_id').eq('asset_id', row.id).limit(1).maybeSingle(),
    client.from('brand_kits').select('visual_identity').eq('id', brandKitId).maybeSingle(),
  ])
  if (item.error || source.error || kit.error || item.data || source.data) return false
  return !JSON.stringify((kit.data as { visual_identity?: unknown } | null)?.visual_identity ?? null).includes(row.id)
}

/** The words for a picture that is a style round's unsaved painted slide. */
export const STYLE_PREVIEW_REPLY = 'This picture is one of the slides A47 painted for a style round, so it was not added as a brand photo. Save that set to keep it.'

/** The kit's row for this picture's bytes (one per kit and sha1), or null. Throws on a failed read. */
async function pictureInKit(client: SupabaseClient, brandKitId: string, sha1: string): Promise<ExistingPicture | null> {
  const { data, error } = await client.from('brand_kit_assets').select(EXISTING_COLUMNS).eq('brand_kit_id', brandKitId).eq('sha1', sha1).maybeSingle()
  if (error) throw new Error(`Brand pictures could not be read: ${error.message}`)
  return (data as ExistingPicture | null) ?? null
}

/** Whether any row still points at this stored file. Unknown counts as yes: a file is never removed on a guess. */
async function fileInUse(client: SupabaseClient, storagePath: string): Promise<boolean> {
  const { count, error } = await client.from('brand_kit_assets').select('id', { count: 'exact', head: true }).eq('storage_path', storagePath)
  return Boolean(error) || (count ?? 1) > 0
}

/**
 * Remove a file THIS call stored, after its row could not be saved, unless some row uses it (a picture of
 * the same bytes saved meanwhile). Never throws.
 */
export async function removeUnusedPicture(client: SupabaseClient, storagePath: string): Promise<void> {
  try {
    if (await fileInUse(client, storagePath)) return
    const { error } = await client.storage.from(BRAND_KIT_BUCKET).remove([storagePath])
    if (error) console.error('[workspace-look] failed to roll back uploaded object:', error.message)
  } catch (error) {
    console.error('[workspace-look] failed to roll back uploaded object:', (error as Error).message)
  }
}

async function placementOf(client: SupabaseClient, row: ExistingPicture, brandKitId: string): Promise<PicturePlacement> {
  if (row.kind === 'logo') return { kind: 'logo' }
  const { data: item } = await client.from('brand_kit_reference_set_items').select('set_id').eq('asset_id', row.id).limit(1).maybeSingle()
  const setId = (item as { set_id?: string } | null)?.set_id
  if (setId) {
    const { data: set } = await client.from('brand_kit_reference_sets').select('name').eq('id', setId).maybeSingle()
    return { kind: 'set', setName: (set as { name?: string } | null)?.name ?? null }
  }
  if (await isUnsavedStylePreview(client, row, brandKitId)) return { kind: 'style_preview' }
  if (row.ingest_run_id) {
    const { data: run } = await client.from('brand_kit_ingest_runs').select('source_type').eq('id', row.ingest_run_id).maybeSingle()
    return { kind: 'read', source: (run as { source_type?: string } | null)?.source_type ?? null }
  }
  return { kind: 'brand_photo' }
}

type Grader = (client: SupabaseClient, input: { brandKitId: string; sha1: string }) => Promise<void>

async function gradedState(client: SupabaseClient, id: string): Promise<{ usable: boolean; textDensity: number | null }> {
  const { data } = await client.from('brand_kit_assets').select('is_usable, text_density').eq('id', id).maybeSingle()
  const row = data as { is_usable?: boolean | null; text_density?: number | null } | null
  return { usable: row?.is_usable !== false, textDensity: typeof row?.text_density === 'number' ? row.text_density : null }
}

/**
 * ENG-2173 — one brand photo, exactly as one file dropped on the Brand screen (not in a set): stored in
 * the kit's private bucket at the content-addressed path, saved as a `kind = 'image'` row with no ingest
 * run (which marks it uploaded), then graded for text (#345) so a text-heavy picture is kept out of image
 * conditioning. The bytes must already be checked to be a raster picture under the size cap.
 *
 * The kit is asked for the picture's bytes FIRST (as the promote route does). When it already holds them
 * (an uploaded photo, a picture read from the website or social pages, a set slide or the logo) nothing
 * is stored, no file is touched, and the row is left as it is; only an uploaded photo the grader never
 * scored is graded. A file this call stored is removed after a failed row only when no row uses it.
 */
export async function saveWorkspaceReferenceImage(
  client: SupabaseClient,
  params: {
    workspaceId: string
    brandKitId: string | null
    bytes: Buffer
    mime: string
    ext: string
    /** Provenance only: a durable link, or '' for an upload. */
    sourceUrl: string
  },
  deps: { score?: Grader } = {},
): Promise<SavedReferenceImage> {
  const brandKitId = await ensureWorkspaceBrandKitId(client, params.workspaceId, params.brandKitId)
  const score = deps.score ?? scoreUploadedBrandAsset
  const sha1 = createHash('sha1').update(params.bytes).digest('hex')
  let existing: ExistingPicture | null
  try {
    existing = await pictureInKit(client, brandKitId, sha1)
  } catch (error) {
    throw new ReferenceImageSaveError('read', (error as Error).message)
  }

  if (!existing) {
    let asset: MirroredAsset
    try {
      asset = await storeBrandPicture(client, { ...params, brandKitId })
    } catch (error) {
      throw new ReferenceImageSaveError('upload', (error as Error).message)
    }
    let persisted: PersistedAsset
    try {
      persisted = await persistAsset(
        client,
        { brandKitId, clientWorkspaceId: params.workspaceId, ingestRunId: null, sourceUrl: asset.sourceUrl, kind: 'image', caption: null },
        asset,
      )
    } catch (error) {
      await removeUnusedPicture(client, asset.storagePath)
      throw new ReferenceImageSaveError('persist', (error as Error).message)
    }
    if (!persisted.reused) {
      // Best effort and never throws: an unscored photo fails open (still usable).
      await score(client, { brandKitId, sha1 })
      return { id: persisted.id, reused: false, placement: { kind: 'brand_photo' }, brandKitId, ...(await gradedState(client, persisted.id)) }
    }
    // Someone saved the same bytes between the read and the insert: report their row. The file stored
    // here goes when that row is at another path (ENG-2419 review: never left with no row).
    existing = await pictureInKit(client, brandKitId, sha1).catch(() => null)
    if (existing && existing.storage_path !== asset.storagePath) await removeUnusedPicture(client, asset.storagePath)
    if (!existing) return { id: persisted.id, reused: true, placement: { kind: 'brand_photo' }, brandKitId, ...(await gradedState(client, persisted.id)) }
  }

  const placement = await placementOf(client, existing, brandKitId)
  if (placement.kind === 'brand_photo' && existing.text_density === null) {
    await score(client, { brandKitId, sha1 })
    return { id: existing.id, reused: true, placement, brandKitId, ...(await gradedState(client, existing.id)) }
  }
  return {
    id: existing.id,
    reused: true,
    placement,
    brandKitId,
    usable: existing.is_usable !== false,
    textDensity: existing.text_density,
  }
}

/**
 * Make a stored picture the workspace's one active logo. The new logo is saved and switched on FIRST;
 * only then are the others switched off, so a failure never leaves the brand with no usable logo. If
 * switching the others off fails, the new one is switched back off (the old logo stays the one in use)
 * and this throws. A picture already stored as an image (content-addressed dedupe) is promoted.
 */
export async function saveWorkspaceLogo(
  client: SupabaseClient,
  params: { workspaceId: string; brandKitId: string; asset: MirroredAsset },
): Promise<PersistedAsset> {
  const persisted = await persistAsset(
    client,
    {
      brandKitId: params.brandKitId,
      clientWorkspaceId: params.workspaceId,
      ingestRunId: null,
      sourceUrl: params.asset.sourceUrl,
      kind: 'logo',
      caption: null,
    },
    params.asset,
  )
  // A reused row (the same picture stored before) is put back as it was if this fails later, so undoing
  // never switches off a logo that was already the one in use.
  let before: { kind: string; is_usable: boolean | null } = { kind: 'logo', is_usable: false }
  if (persisted.reused) {
    const { data, error } = await client.from('brand_kit_assets').select('kind, is_usable').eq('id', persisted.id).maybeSingle()
    if (error || !data) throw new Error(`The stored picture could not be read: ${error?.message ?? 'missing'}`)
    before = data as typeof before
  }
  const { error: promoteError } = await client.from('brand_kit_assets').update({ kind: 'logo', is_usable: true }).eq('id', persisted.id)
  if (promoteError) throw new Error(`The new logo could not be switched on: ${promoteError.message}`)
  const { error: retireError } = await client
    .from('brand_kit_assets')
    .update({ is_usable: false })
    .eq('client_workspace_id', params.workspaceId)
    .eq('kind', 'logo')
    .neq('id', persisted.id)
  if (retireError) {
    const { error: undoError } = await client.from('brand_kit_assets').update(before).eq('id', persisted.id)
    if (undoError) console.error('[workspace-look] new logo left on beside the old one', undoError.message)
    throw new Error(`The previous logo could not be switched off: ${retireError.message}`)
  }
  return persisted
}
