import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizeFontFamily } from './font-file'

export type WorkspaceFontRole = 'heading' | 'body' | 'accent'
export type WorkspaceFontSource = 'workspace_upload' | 'system_catalog'
export type WorkspaceFontSelectionSource = 'manual' | 'detector' | 'fallback' | 'uploaded_match'

interface StoredFontRow {
  id?: string
  family_name: string
  family_key: string
  detected_aliases?: string[] | null
  storage_path: string
  mime_type: string
  font_weight?: number | null
  font_style?: string | null
  validation_metadata?: { role?: string; variable?: boolean } | null
}

export interface WorkspaceResolvedFont {
  family: string
  file: string
  dataUrl: string
  weight: number
  style: string
  source: WorkspaceFontSource
  selectionSource: WorkspaceFontSelectionSource
  confidence: number | null
  exact: boolean
  fallbackReason?: string
  variable: boolean
  /** ENG-1796 — the brand saved this font for the role (by hand, from its brand book, or picked in the finder). */
  chosen?: boolean
}

export interface WorkspaceFontResolutionOptions {
  /**
   * Licensed catalogue family to use when visual analysis only produced a broad category or a
   * browser-generic stack. Explicit workspace selections and exact uploaded-family matches still
   * take precedence.
   */
  catalogFallbackFamily?: string
}

const FONT_COLUMNS = 'id, family_name, family_key, detected_aliases, storage_path, mime_type, font_weight, font_style, validation_metadata'
const CATALOG_COLUMNS = 'id, family_name, family_key, storage_path, mime_type, font_weight, font_style, validation_metadata'

function requestedKey(requestedFamily: string): string {
  return normalizeFontFamily(requestedFamily.split(',')[0] ?? requestedFamily)
}

function distance(row: StoredFontRow, requestedWeight: number): number {
  return Math.abs((row.font_weight ?? 400) - requestedWeight)
}

/**
 * ENG-2203 review: nearest weight, and between faces at the same weight, the given style first
 * (upright unless the saved face is italic). A variable family's normal and italic rows are both
 * stored at 400, and the database returned the italic one first, so a brand that chose Bodoni Moda
 * was drawn in Bodoni Moda Italic.
 */
function byWeightThenStyle(requestedWeight: number, style = 'normal') {
  const off = (row: StoredFontRow) => ((row.font_style ?? 'normal') === style ? 0 : 1)
  return (a: StoredFontRow, b: StoredFontRow) => distance(a, requestedWeight) - distance(b, requestedWeight) || off(a) - off(b)
}

export function chooseExactFontRow(
  rows: StoredFontRow[],
  requestedFamily: string,
  requestedWeight = 400,
): StoredFontRow | null {
  const key = requestedKey(requestedFamily)
  return rows.filter((candidate) =>
    candidate.family_key === key ||
    (candidate.detected_aliases ?? []).some((alias) => normalizeFontFamily(alias) === key),
  ).sort(byWeightThenStyle(requestedWeight))[0] ?? null
}

export function chooseWorkspaceFontRow(
  rows: StoredFontRow[],
  requestedFamily: string,
  role: WorkspaceFontRole = 'heading',
  requestedWeight = 400,
): StoredFontRow | null {
  const exact = chooseExactFontRow(rows, requestedFamily, requestedWeight)
  if (exact) return exact
  return rows
    .filter((candidate) => candidate.validation_metadata?.role === role)
    .sort(byWeightThenStyle(requestedWeight))[0] ?? null
}

async function downloadFont(
  client: SupabaseClient,
  row: StoredFontRow,
  metadata: Omit<WorkspaceResolvedFont, 'family' | 'file' | 'dataUrl' | 'weight' | 'style' | 'variable'>,
  requestedWeight: number,
): Promise<WorkspaceResolvedFont | null> {
  const { data: blob, error } = await client.storage.from('brand-fonts').download(row.storage_path)
  if (error || !blob) return null
  const bytes = Buffer.from(await blob.arrayBuffer())
  return {
    family: row.family_name,
    file: row.storage_path,
    dataUrl: `data:${row.mime_type};base64,${bytes.toString('base64')}`,
    weight: row.validation_metadata?.variable ? requestedWeight : row.font_weight ?? 400,
    style: row.font_style ?? 'normal',
    variable: Boolean(row.validation_metadata?.variable),
    ...metadata,
  }
}

async function closestFamilyFace(
  client: SupabaseClient,
  table: 'brand_kit_fonts' | 'system_font_catalog',
  selected: StoredFontRow,
  requestedWeight: number,
  workspaceId?: string,
): Promise<StoredFontRow> {
  let query = client.from(table).select(table === 'brand_kit_fonts' ? FONT_COLUMNS : CATALOG_COLUMNS)
    .eq('family_key', selected.family_key).eq('status', 'active')
  if (workspaceId) query = query.eq('client_workspace_id', workspaceId)
  const { data } = await query
  const rows = (data ?? []) as unknown as StoredFontRow[]
  return rows.sort(byWeightThenStyle(requestedWeight, selected.font_style ?? 'normal'))[0] ?? selected
}

export async function loadWorkspaceFont(
  client: SupabaseClient,
  workspaceId: string | null,
  role: WorkspaceFontRole,
  requestedFamily: string,
  requestedWeight: number,
  options: WorkspaceFontResolutionOptions = {},
): Promise<WorkspaceResolvedFont | null> {
  if (!workspaceId) return null
  const key = requestedKey(requestedFamily)
  const { data: selection } = await client
    .from('brand_kit_font_selections')
    .select('system_font_id, uploaded_font_id, selection_source, match_confidence')
    .eq('client_workspace_id', workspaceId)
    .eq('role', role)
    .maybeSingle()
  const selected = selection as {
    system_font_id?: string | null
    uploaded_font_id?: string | null
    selection_source?: WorkspaceFontSelectionSource | null
    match_confidence?: number | null
  } | null

  if (selected?.uploaded_font_id) {
    const { data } = await client.from('brand_kit_fonts').select(FONT_COLUMNS)
      .eq('id', selected.uploaded_font_id).eq('client_workspace_id', workspaceId).eq('status', 'active').maybeSingle()
    if (data) {
      const face = await closestFamilyFace(client, 'brand_kit_fonts', data as unknown as StoredFontRow, requestedWeight, workspaceId)
      const downloaded = await downloadFont(client, face, {
        source: 'workspace_upload', selectionSource: selected.selection_source ?? 'manual',
        confidence: selected.match_confidence ?? null, exact: face.family_key === key, chosen: true,
        ...(face.family_key === key ? {} : { fallbackReason: 'manual_family_override' }),
      }, requestedWeight)
      if (downloaded) return downloaded
    }
  }
  if (selected?.system_font_id) {
    const { data } = await client.from('system_font_catalog').select(CATALOG_COLUMNS)
      .eq('id', selected.system_font_id).eq('status', 'active').maybeSingle()
    if (data) {
      const face = await closestFamilyFace(client, 'system_font_catalog', data as unknown as StoredFontRow, requestedWeight)
      const downloaded = await downloadFont(client, face, {
        source: 'system_catalog', selectionSource: selected.selection_source ?? 'manual',
        confidence: selected.match_confidence ?? null, exact: face.family_key === key, chosen: true,
        ...(face.family_key === key ? {} : { fallbackReason: 'manual_family_override' }),
      }, requestedWeight)
      if (downloaded) return downloaded
    }
  }

  const { data } = await client.from('brand_kit_fonts').select(FONT_COLUMNS)
    .eq('client_workspace_id', workspaceId).eq('status', 'active').order('created_at', { ascending: false })
  const workspaceRows = (data ?? []) as unknown as StoredFontRow[]
  const exactWorkspaceRow = chooseExactFontRow(workspaceRows, requestedFamily, requestedWeight)
  if (exactWorkspaceRow) {
    const downloaded = await downloadFont(client, exactWorkspaceRow, {
      source: 'workspace_upload', selectionSource: 'uploaded_match', confidence: 1, exact: true,
    }, requestedWeight)
    if (downloaded) return downloaded
  }

  const catalogRequests = Array.from(new Set([
    requestedFamily,
    options.catalogFallbackFamily,
  ].filter((family): family is string => Boolean(family?.trim()))))
  if (catalogRequests.length > 0) {
    const catalogKeys = catalogRequests.map(requestedKey)
    const { data: catalogData } = await client.from('system_font_catalog').select(CATALOG_COLUMNS)
      .in('family_key', catalogKeys).eq('status', 'active')
    const catalogRows = (catalogData ?? []) as unknown as StoredFontRow[]
    for (const [requestIndex, family] of catalogRequests.entries()) {
      const catalogRow = chooseExactFontRow(catalogRows, family, requestedWeight)
      if (!catalogRow) continue
      const face = await closestFamilyFace(client, 'system_font_catalog', catalogRow, requestedWeight)
      const isDetectedFamily = requestIndex === 0
      const downloaded = await downloadFont(client, face, {
        source: 'system_catalog', selectionSource: 'detector',
        confidence: isDetectedFamily ? 1 : 0.7,
        exact: isDetectedFamily,
        ...(isDetectedFamily ? {} : { fallbackReason: `system_catalog_${role}_category_fallback` }),
      }, requestedWeight)
      if (downloaded) return downloaded
    }
  }

  const row = chooseWorkspaceFontRow(workspaceRows, requestedFamily, role, requestedWeight)
  if (!row) return null
  return downloadFont(client, row, {
    source: 'workspace_upload', selectionSource: 'uploaded_match', confidence: null,
    exact: row.family_key === key,
    ...(row.family_key === key ? {} : { fallbackReason: `workspace_${role}_fallback` }),
  }, requestedWeight)
}

export async function loadWorkspaceHeadingFont(
  client: SupabaseClient,
  workspaceId: string | null,
  requestedFamily: string,
): Promise<WorkspaceResolvedFont | null> {
  return loadWorkspaceFont(client, workspaceId, 'heading', requestedFamily, 800)
}
