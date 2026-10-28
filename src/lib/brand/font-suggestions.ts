/**
 * ENG-1552 — the "find my fonts" run for a brand kit: start it, store what it found, read it back in
 * the shape the font picker screen uses (contract on ENG-1552, 28 Oct). Crops and previews are
 * PNGs in the private brand-kit bucket, signed at read.
 */
import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'
import { findBrandFonts, renderInFace, sheetWords, type FontMatch, type FontRole, type PictureSource, type RoleSuggestion } from './font-finder'

/** A run still "running" after this was abandoned (the function ended): another may start. */
export const SUGGESTIONS_STALE_MS = 10 * 60_000
const SIGNED_URL_SECONDS = 60 * 60

type StoredSample = { cropPath: string; text: string; from: PictureSource; assetId: string }
type StoredMatch = {
  fontId: string
  kind: 'catalog' | 'upload'
  family: string
  category: string
  weight: number
  confidence: number
  closeness: FontMatch['closeness']
  previewPath: string | null
}
export type StoredRole = { samples: StoredSample[]; matches: StoredMatch[] }
type StoredResult = Partial<Record<FontRole, StoredRole | null>>

type SuggestionRow = {
  status: 'running' | 'ready' | 'failed'
  error: string | null
  pictures_read: number
  result: StoredResult | null
  updated_at: string
}

export type FontSuggestionsView = {
  status: 'none' | 'running' | 'ready' | 'failed'
  error: string | null
  updatedAt: string | null
  picturesRead: number
  roles: Record<FontRole, null | {
    samples: Array<{ imageUrl: string; text: string; from: PictureSource }>
    matches: Array<Omit<StoredMatch, 'previewPath'> & { previewUrl: string | null }>
    current: { fontId: string; kind: 'catalog' | 'upload'; family: string; source: 'manual' | 'detector' | 'fallback' } | null
  }>
}

/**
 * Marks a run as started. False when one is already running (and not stale): the caller says 409.
 * The update only wins over a finished or abandoned row, and the insert only wins when there is
 * none, so two starts at once cannot both run.
 */
export async function claimFontSuggestions(
  service: SupabaseClient,
  input: { workspaceId: string; brandKitId: string; actorUserId: string },
): Promise<boolean> {
  const now = new Date()
  const fields = { status: 'running', error: null, pictures_read: 0, started_by: input.actorUserId, started_at: now.toISOString(), updated_at: now.toISOString() }
  const stale = new Date(now.getTime() - SUGGESTIONS_STALE_MS).toISOString()
  const { data: updated, error } = await service
    .from('brand_font_suggestions')
    .update(fields)
    .eq('brand_kit_id', input.brandKitId)
    .eq('client_workspace_id', input.workspaceId)
    .or(`status.neq.running,updated_at.lt.${stale}`)
    .select('brand_kit_id')
  if (error) throw new Error(`font suggestions: could not start: ${error.message}`)
  if (updated && updated.length > 0) return true
  const { error: insertError } = await service
    .from('brand_font_suggestions')
    .insert({ brand_kit_id: input.brandKitId, client_workspace_id: input.workspaceId, result: {}, ...fields })
  if (!insertError) return true
  if (insertError.code === '23505') return false
  throw new Error(`font suggestions: could not start: ${insertError.message}`)
}

/** The previous run's files, removed once a new run has stored its own. */
function storedPaths(result: StoredResult | null | undefined): string[] {
  return Object.values(result ?? {}).flatMap((role) => [
    ...(role?.samples ?? []).map((sample) => sample.cropPath),
    ...(role?.matches ?? []).map((match) => match.previewPath).filter((path): path is string => Boolean(path)),
  ])
}

async function upload(service: SupabaseClient, path: string, png: Buffer) {
  const { error } = await service.storage.from(BRAND_KIT_BUCKET).upload(path, png, { contentType: 'image/png', upsert: true })
  if (error) throw new Error(`font suggestions: could not store a picture: ${error.message}`)
}

async function storeRole(service: SupabaseClient, folder: string, role: FontRole, found: RoleSuggestion): Promise<StoredRole> {
  const samples: StoredSample[] = []
  for (const [index, sample] of found.samples.entries()) {
    const cropPath = `${folder}/${role}-sample-${index}.png`
    await upload(service, cropPath, sample.crop)
    samples.push({ cropPath, text: sample.text, from: sample.picture.from, assetId: sample.picture.assetId })
  }
  const words = sheetWords(found.samples[0]!.text)
  const matches: StoredMatch[] = []
  for (const [index, match] of found.matches.entries()) {
    const preview = await renderInFace(match.face, words, 900, 120, 64)
    const previewPath = preview ? `${folder}/${role}-match-${index}.png` : null
    if (preview && previewPath) await upload(service, previewPath, preview)
    matches.push({
      fontId: match.face.fontId,
      kind: match.face.kind,
      family: match.face.family,
      category: match.face.category,
      weight: match.face.weight,
      confidence: match.confidence,
      closeness: match.closeness,
      previewPath,
    })
  }
  return { samples, matches }
}

/** Runs the finder and stores its answer (or its failure) on the claimed row. Never throws. */
export async function runFontSuggestions(
  service: SupabaseClient,
  input: { workspaceId: string; brandKitId: string },
): Promise<void> {
  const keyed = () => service.from('brand_font_suggestions')
  try {
    const { data: previous } = await keyed().select('result').eq('brand_kit_id', input.brandKitId).maybeSingle()
    const found = await findBrandFonts(service, {
      ...input,
      attribution: { workspaceId: input.workspaceId },
      onProgress: async (picturesRead) => {
        await keyed().update({ pictures_read: picturesRead, updated_at: new Date().toISOString() }).eq('brand_kit_id', input.brandKitId)
      },
    })
    const folder = `${input.workspaceId}/${input.brandKitId}/font-suggestions/${randomUUID()}`
    const result: StoredResult = { heading: null, body: null }
    for (const role of ['heading', 'body'] as const) {
      const suggestion = found.roles[role]
      if (suggestion) result[role] = await storeRole(service, folder, role, suggestion)
    }
    const { error } = await keyed()
      .update({ status: 'ready', error: null, pictures_read: found.picturesRead, result, updated_at: new Date().toISOString() })
      .eq('brand_kit_id', input.brandKitId)
    if (error) throw new Error(error.message)
    const old = storedPaths((previous as { result?: StoredResult } | null)?.result)
    if (old.length) await service.storage.from(BRAND_KIT_BUCKET).remove(old)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[font-suggestions] run failed', { brandKitId: input.brandKitId, error: message })
    await keyed()
      .update({ status: 'failed', error: 'The font finder could not finish. Try again in a few minutes.', updated_at: new Date().toISOString() })
      .eq('brand_kit_id', input.brandKitId)
  }
}

type SelectionRow = { role: string; system_font_id: string | null; uploaded_font_id: string | null; selection_source: 'manual' | 'detector' | 'fallback' }

/** The last run, in the screen's shape, with fresh signed URLs and the fonts chosen today. */
export async function readFontSuggestions(
  service: SupabaseClient,
  input: { workspaceId: string; brandKitId: string },
): Promise<FontSuggestionsView> {
  const [{ data: row, error }, { data: selections }] = await Promise.all([
    service.from('brand_font_suggestions')
      .select('status, error, pictures_read, result, updated_at')
      .eq('brand_kit_id', input.brandKitId)
      .eq('client_workspace_id', input.workspaceId)
      .maybeSingle(),
    service.from('brand_kit_font_selections')
      .select('role, system_font_id, uploaded_font_id, selection_source')
      .eq('brand_kit_id', input.brandKitId)
      .eq('client_workspace_id', input.workspaceId),
  ])
  if (error) throw new Error(`font suggestions: could not read: ${error.message}`)
  const empty: FontSuggestionsView = { status: 'none', error: null, updatedAt: null, picturesRead: 0, roles: { heading: null, body: null } }
  const stored = row as SuggestionRow | null
  if (!stored) return empty
  const abandoned = stored.status === 'running' && Date.now() - new Date(stored.updated_at).getTime() > SUGGESTIONS_STALE_MS
  const view: FontSuggestionsView = {
    ...empty,
    status: abandoned ? 'failed' : stored.status,
    error: abandoned ? 'The last run stopped before it finished. Try again.' : stored.error,
    updatedAt: stored.updated_at,
    picturesRead: stored.pictures_read,
  }
  if (view.status !== 'ready') return view
  const result = stored.result ?? {}
  const paths = storedPaths(result)
  const signed = new Map<string, string>()
  if (paths.length) {
    const { data } = await service.storage.from(BRAND_KIT_BUCKET).createSignedUrls(paths, SIGNED_URL_SECONDS)
    for (const item of data ?? []) if (item.path && item.signedUrl) signed.set(item.path, item.signedUrl)
  }
  const chosen = await currentFonts(service, (selections ?? []) as SelectionRow[])
  for (const role of ['heading', 'body'] as const) {
    const saved = result[role]
    if (!saved) continue
    view.roles[role] = {
      samples: saved.samples.flatMap((sample) => {
        const imageUrl = signed.get(sample.cropPath)
        return imageUrl ? [{ imageUrl, text: sample.text, from: sample.from }] : []
      }),
      matches: saved.matches.map(({ previewPath, ...match }) => ({ ...match, previewUrl: previewPath ? signed.get(previewPath) ?? null : null })),
      current: chosen.get(role) ?? null,
    }
  }
  return view
}

async function currentFonts(service: SupabaseClient, selections: SelectionRow[]) {
  const out = new Map<string, NonNullable<FontSuggestionsView['roles']['heading']>['current']>()
  const catalogIds = selections.map((row) => row.system_font_id).filter((id): id is string => Boolean(id))
  const uploadIds = selections.map((row) => row.uploaded_font_id).filter((id): id is string => Boolean(id))
  const [{ data: catalog }, { data: uploads }] = await Promise.all([
    catalogIds.length ? service.from('system_font_catalog').select('id, family_name').in('id', catalogIds) : Promise.resolve({ data: [] }),
    uploadIds.length ? service.from('brand_kit_fonts').select('id, family_name').in('id', uploadIds) : Promise.resolve({ data: [] }),
  ])
  const names = new Map([...(catalog ?? []), ...(uploads ?? [])].map((font: { id: string; family_name: string }) => [font.id, font.family_name]))
  for (const row of selections) {
    const fontId = row.system_font_id ?? row.uploaded_font_id
    if (!fontId) continue
    out.set(row.role, { fontId, kind: row.system_font_id ? 'catalog' : 'upload', family: names.get(fontId) ?? '', source: row.selection_source })
  }
  return out
}

/** The stored match a pick names, so a pick saves the run's own confidence, never the request's. */
export async function suggestedMatch(
  service: SupabaseClient,
  input: { workspaceId: string; brandKitId: string; role: FontRole; fontId: string },
): Promise<{ match: StoredMatch; rank: number; samples: string[] } | null> {
  const { data } = await service.from('brand_font_suggestions')
    .select('status, result')
    .eq('brand_kit_id', input.brandKitId)
    .eq('client_workspace_id', input.workspaceId)
    .maybeSingle()
  const row = data as { status?: string; result?: StoredResult } | null
  if (row?.status !== 'ready') return null
  const role = row.result?.[input.role]
  const rank = role?.matches.findIndex((match) => match.fontId === input.fontId) ?? -1
  if (!role || rank < 0) return null
  return { match: role.matches[rank]!, rank: rank + 1, samples: role.samples.map((sample) => sample.assetId) }
}
