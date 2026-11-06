/**
 * #344 — the staged retirement of the legacy per-user `brand_kits` population.
 *
 * Every legacy reader used `.eq('publisher_id', user.id)`. Nulling `publisher_id` (the Stage-2 data
 * migration) breaks all of them BY FILTER ALONE — independent of RLS (CLAUDE.md brand-kit contract).
 * So this is the read-compat layer they all move onto BEFORE that migration runs:
 *
 *   - {@link resolvePersonalBrandKit} — a READ: the user's PERSONAL workspace kit
 *     (`client_workspace_id`), with a FALLBACK to the legacy publisher kit (`publisher_id`) while both
 *     populations coexist. No side effects (reads never provision).
 *   - {@link getOrCreatePersonalBrandKitId} — a WRITE target: the same workspace-first / legacy-in-place
 *     resolution, creating a FRESH workspace kit only when the user has NEITHER (so a self-serve user's
 *     existing brand data is written in place, never silently replaced by an empty kit; Stage 2
 *     migrates the row wholesale later).
 *
 * Authorization is the resolveWorkspaceActor OWNER arm, inlined: {@link findPersonalWorkspaceId} scopes
 * to `created_by = userId`, so a service-role caller can only ever reach the user's OWN personal
 * workspace kit. No #357 user-JWT RLS path is touched — this is the whole point of the owner-arm
 * insight (a non-staff user's brand data is migrated to the workspace model + read through service-role
 * routes WITHOUT re-opening the staff-only gate).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { findPersonalWorkspaceId, provisionPersonalWorkspace } from '@/lib/workspace/provision-personal-workspace'
import { DEFAULT_BRAND_COLORS, type BrandColors } from '@/types/brand-kit'

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/
const COLOR_SLOTS = ['primary', 'secondary', 'accent', 'background', 'text'] as const satisfies readonly (keyof BrandColors)[]

/** The five colour roles, in palette order. Invalid values are skipped. */
export function brandColorsFromHexes(hexes: readonly string[]): BrandColors {
  const colors: BrandColors = { ...DEFAULT_BRAND_COLORS }
  const clean = hexes.filter((hex) => HEX_COLOR.test(hex))
  for (const [index, slot] of COLOR_SLOTS.entries()) {
    const hex = clean[index]
    if (hex) colors[slot] = hex
  }
  return colors
}

export type BrandKitSource = 'workspace' | 'legacy' | 'none'

export interface ResolvedBrandKit {
  /** The resolved brand_kit row (selected columns), or null when the user has no kit yet. */
  kit: Record<string, unknown> | null
  /** The user's personal workspace id, if one is provisioned (else null). */
  workspaceId: string | null
  source: BrandKitSource
}

/**
 * READ a user's brand kit, workspace-first with a legacy publisher-kit fallback. `columns` is a raw
 * PostgREST select string (defaults to `*`). Never throws — returns `{ kit: null, source: 'none' }`
 * on any miss.
 */
export async function resolvePersonalBrandKit(
  serviceClient: SupabaseClient,
  userId: string,
  columns = '*',
): Promise<ResolvedBrandKit> {
  try {
    const workspaceId = await findPersonalWorkspaceId(serviceClient, userId)
    if (workspaceId) {
      const { data: wsKit } = await serviceClient
        .from('brand_kits')
        .select(columns)
        .eq('client_workspace_id', workspaceId)
        .maybeSingle()
      if (wsKit) return { kit: wsKit as unknown as Record<string, unknown>, workspaceId, source: 'workspace' }
    }
    const { data: legacyKit } = await serviceClient
      .from('brand_kits')
      .select(columns)
      .eq('publisher_id', userId)
      .maybeSingle()
    if (legacyKit) return { kit: legacyKit as unknown as Record<string, unknown>, workspaceId, source: 'legacy' }
    return { kit: null, workspaceId, source: 'none' }
  } catch {
    return { kit: null, workspaceId: null, source: 'none' }
  }
}

export type PersonalBrandKitWriteTarget =
  | { ok: true; brandKitId: string; workspaceId: string | null; source: BrandKitSource }
  | { ok: false; reason: string }

/**
 * Resolve the brand_kit id a WRITE (lazy-create / update) should target: the user's existing kit
 * (workspace-first, else the legacy publisher kit IN PLACE), else a freshly-created WORKSPACE kit on
 * their (provisioned) personal workspace. Writing to the existing kit preserves the user's data; the
 * fresh-create branch only runs when they have no kit at all.
 */
export async function getOrCreatePersonalBrandKitId(
  serviceClient: SupabaseClient,
  userId: string,
): Promise<PersonalBrandKitWriteTarget> {
  try {
    // 1. Existing workspace kit.
    const workspaceId = await findPersonalWorkspaceId(serviceClient, userId)
    if (workspaceId) {
      const { data: wsKit } = await serviceClient
        .from('brand_kits')
        .select('id')
        .eq('client_workspace_id', workspaceId)
        .maybeSingle()
      if (wsKit) return { ok: true, brandKitId: (wsKit as { id: string }).id, workspaceId, source: 'workspace' }
    }

    // 2. Legacy publisher kit — write in place (Stage 2 migrates the row wholesale later).
    const { data: legacyKit } = await serviceClient
      .from('brand_kits')
      .select('id')
      .eq('publisher_id', userId)
      .maybeSingle()
    if (legacyKit) return { ok: true, brandKitId: (legacyKit as { id: string }).id, workspaceId, source: 'legacy' }

    // 3. Neither — provision the personal workspace + create a fresh workspace-scoped kit (publisher_id
    //    NULL, so it's invisible to any still-legacy `.eq('publisher_id')` reader; keeps both link
    //    directions consistent).
    const prov = await provisionPersonalWorkspace(userId, serviceClient)
    if (!prov.ok) return { ok: false, reason: prov.reason }
    const { data: created, error } = await serviceClient
      .from('brand_kits')
      // Seed the app's editorial default palette, not the table's legacy DB default (blue #3B82F6) —
      // a POST that supplies no colors would otherwise leave the fresh kit on the wrong brand palette.
      .insert({ client_workspace_id: prov.workspaceId, colors: DEFAULT_BRAND_COLORS })
      .select('id')
      .single()
    if (error || !created) return { ok: false, reason: error?.message ?? 'brand kit create failed' }
    const brandKitId = (created as { id: string }).id
    await serviceClient
      .from('client_workspaces')
      .update({ brand_kit_id: brandKitId })
      .eq('id', prov.workspaceId)
      .is('brand_kit_id', null)
    return { ok: true, brandKitId, workspaceId: prov.workspaceId, source: 'workspace' }
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) }
  }
}

export type PersonalBrandFieldPatch = {
  colors?: BrandColors
  avatar_url?: string | null
  guidelines?: string | null
  visual_identity?: Record<string, unknown>
}

/**
 * Write the caller's own kit, by the id from {@link getOrCreatePersonalBrandKitId}.
 * Only keys present on `patch` are updated.
 */
export async function savePersonalBrandFields(
  serviceClient: SupabaseClient,
  userId: string,
  patch: PersonalBrandFieldPatch,
): Promise<{ ok: true; brandKitId: string } | { ok: false; reason: string }> {
  const target = await getOrCreatePersonalBrandKitId(serviceClient, userId)
  if (!target.ok) return target
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if ('colors' in patch) update.colors = patch.colors
  if ('avatar_url' in patch) update.avatar_url = patch.avatar_url
  if ('guidelines' in patch) update.guidelines = patch.guidelines
  if ('visual_identity' in patch) update.visual_identity = patch.visual_identity
  const { error } = await serviceClient
    .from('brand_kits')
    .update(update)
    .eq('id', target.brandKitId)
  if (error) return { ok: false, reason: error.message }
  return { ok: true, brandKitId: target.brandKitId }
}
