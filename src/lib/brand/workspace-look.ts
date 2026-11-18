/**
 * ENG-2131 — the writes behind a brand workspace's look (colours, fonts, logo), shared by the Brand
 * screen's routes and `my_brand` in chat so both save the same rows the renderers read:
 *
 *   - colours: `brand_kits.color_overrides`, the roles that win over every learned colour
 *     (`applyManualColorOverrides` in carousel-theme.ts);
 *   - fonts: `brand_kit_font_selections`, one row per role (`loadWorkspaceFont`);
 *   - logo: a `brand_kit_assets` row with `kind = 'logo'` (the ad, reel and carousel marks), the previous
 *     one switched off.
 *
 * Callers authorize first (`resolveWorkspaceActor` + `forbidIfExternal`). Every write is scoped by the
 * workspace's own kit id, read from the workspace row, never from a request.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { parseBrandColorOverrides, type BrandColorOverrides } from '@/lib/brand/brand-color-overrides'
import { normalizeFontFamily } from '@/lib/brand/font-file'
import { persistAsset, type MirroredAsset, type PersistedAsset } from '@/lib/ingest/mirror-images'

export type FontRole = 'heading' | 'body' | 'accent'

/** The workspace's brand kit, made (as the Brand screen's upload routes do) when it has none. */
export async function ensureWorkspaceBrandKitId(
  client: SupabaseClient,
  workspaceId: string,
  knownKitId: string | null,
): Promise<string> {
  if (knownKitId) return knownKitId
  // A client kit intentionally omits `publisher_id` (see ../../app/api/w/[workspaceId]/brand-kit/route.ts).
  const { data, error } = await client.from('brand_kits').insert({ client_workspace_id: workspaceId }).select('id').single()
  const id = (data as { id?: string } | null)?.id
  if (error || !id) throw new Error(`Brand kit could not be made: ${error?.message ?? 'no id'}`)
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

/** The active catalogue face of a family, closest to the weight the role renders at. */
export async function catalogFontForFamily(
  client: SupabaseClient,
  family: string,
  weight: number,
): Promise<{ id: string; family: string } | null> {
  const key = normalizeFontFamily(family)
  if (!key) return null
  const { data, error } = await client
    .from('system_font_catalog')
    .select('id, family_name, font_weight')
    .eq('family_key', key)
    .eq('status', 'active')
  if (error) throw new Error(`Font catalogue could not be read: ${error.message}`)
  const rows = (data ?? []) as Array<{ id: string; family_name: string; font_weight: number | null }>
  const best = rows.sort((a, b) => Math.abs((a.font_weight ?? 400) - weight) - Math.abs((b.font_weight ?? 400) - weight))[0]
  return best ? { id: best.id, family: best.family_name } : null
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
 * Store a stored picture as the workspace's one active logo. Previous logos are switched off rather than
 * turned into generic image references, so an old mark never leaks into style conditioning; a picture
 * already stored as an image (content-addressed dedupe) is promoted to the logo.
 */
export async function saveWorkspaceLogo(
  client: SupabaseClient,
  params: { workspaceId: string; brandKitId: string; asset: MirroredAsset },
): Promise<PersistedAsset> {
  await client
    .from('brand_kit_assets')
    .update({ is_usable: false })
    .eq('client_workspace_id', params.workspaceId)
    .eq('kind', 'logo')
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
  await client.from('brand_kit_assets').update({ kind: 'logo', is_usable: true }).eq('id', persisted.id)
  return persisted
}
