/**
 * ENG-1174 — `brand_reel_styles`: a brand's learned reel styles (see the migration). Service-role
 * only. The default is a confirmed learned style (`is_default`) or, with none, the built-in template
 * in `brand_kits.reel_template` (ENG-1036).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { DEFAULT_REEL_TEMPLATE, type ReelTemplateId } from './brand-reel-layout'
import { loadReelTemplate } from './reel-brand'
import { builtInRef, builtInTemplateOf, plannerTemplateFor, reelStyleRecipeSchema, type ReelStyleRecipe } from './reel-style-recipe'

export type ReelStyleStatus = 'learning' | 'ready' | 'confirmed' | 'failed'

export interface ReelStyleRow {
  id: string
  client_workspace_id: string
  name: string
  status: ReelStyleStatus
  recipe: ReelStyleRecipe | null
  description: string | null
  examples: Array<{ kind: 'link' | 'upload'; url?: string; storage_path?: string; error?: string; read?: unknown }>
  error: string | null
  is_default: boolean
  created_at: string
  confirmed_at: string | null
}

export const REEL_STYLE_COLUMNS = 'id, client_workspace_id, name, status, recipe, description, examples, error, is_default, created_at, confirmed_at'
/** A brand keeps at most this many learned styles. */
export const REEL_STYLES_MAX = 12

export async function listReelStyles(service: SupabaseClient, workspaceId: string): Promise<ReelStyleRow[]> {
  const { data, error } = await service.from('brand_reel_styles').select(REEL_STYLE_COLUMNS).eq('client_workspace_id', workspaceId).is('kit', null).order('created_at', { ascending: false }).limit(REEL_STYLES_MAX * 2)
  if (error) throw new Error(`brand_reel_styles read failed: ${error.message}`)
  return (data ?? []) as unknown as ReelStyleRow[]
}

export async function getReelStyle(service: SupabaseClient, workspaceId: string, id: string): Promise<ReelStyleRow | null> {
  const { data, error } = await service.from('brand_reel_styles').select(REEL_STYLE_COLUMNS).eq('client_workspace_id', workspaceId).eq('id', id).is('kit', null).maybeSingle()
  if (error) throw new Error(`brand_reel_styles read failed: ${error.message}`)
  return (data as unknown as ReelStyleRow | null) ?? null
}

export interface ResolvedReelStyle {
  /** `builtin:<template>` or the learned style's id. */
  ref: string
  /** The planner template the reel is laid out with. */
  template: ReelTemplateId
  /** A learned style's recipe; null for a built-in (drawn exactly as Phase 1 drew it). */
  recipe: ReelStyleRecipe | null
  styleId: string | null
  name: string
  /** A specific learned style was asked for and is gone (deleted or unconfirmed): this is the default instead. */
  wantedMissing?: boolean
}

/**
 * The style a reel is made in: the one asked for (a reviewer's switch, ENG-1175) when it is the
 * brand's own and confirmed, else the brand's default. A read that fails falls back to template 1 —
 * a reel in the house style beats no reel.
 */
export async function resolveReelStyle(service: SupabaseClient, workspaceId: string, brandKitId: string | null, wanted?: string | null): Promise<ResolvedReelStyle> {
  const builtIn = (template: ReelTemplateId): ResolvedReelStyle => ({ ref: builtInRef(template), template, recipe: null, styleId: null, name: BUILT_IN_NAMES[template] })
  const wantedBuiltIn = builtInTemplateOf(wanted)
  if (wantedBuiltIn) return builtIn(wantedBuiltIn)
  const learned = async (filter: { id: string } | { is_default: true }): Promise<ResolvedReelStyle | null> => {
    let query = service.from('brand_reel_styles').select(REEL_STYLE_COLUMNS).eq('client_workspace_id', workspaceId).eq('status', 'confirmed').is('kit', null)
    query = 'id' in filter ? query.eq('id', filter.id) : query.eq('is_default', true)
    const { data, error } = await query.limit(1).maybeSingle()
    if (error) throw new Error(`brand_reel_styles read failed: ${error.message}`)
    const row = data as unknown as ReelStyleRow | null
    const recipe = row?.recipe ? reelStyleRecipeSchema.safeParse(row.recipe) : null
    return row && recipe?.success ? { ref: row.id, template: plannerTemplateFor(recipe.data), recipe: recipe.data, styleId: row.id, name: row.name } : null
  }
  const wantedLearned = wanted && /^[0-9a-f-]{36}$/i.test(wanted) ? wanted : null
  try {
    // A wanted style that is gone, unconfirmed or another brand's falls back to THIS brand's default
    // (and says so: a reviewer's switch to it must not quietly re-make the video in another look).
    const exact = wantedLearned ? await learned({ id: wantedLearned }) : null
    if (exact) return exact
    const fallback = await learned({ is_default: true })
    if (fallback) return { ...fallback, ...(wantedLearned ? { wantedMissing: true } : {}) }
  } catch (error) {
    // A read that FAILED is not "no style": a change asked for a particular look is refused (the
    // caller keeps the previous video) rather than made in the wrong one.
    if (wanted) throw error
    console.error('[reel-style-store] learned style read failed; built-in used', { workspaceId, error: (error as Error).message })
  }
  const template = await loadReelTemplate(service, brandKitId).catch(() => DEFAULT_REEL_TEMPLATE)
  return { ...builtIn(template), ...(wantedLearned ? { wantedMissing: true } : {}) }
}

export const BUILT_IN_NAMES: Record<ReelTemplateId, string> = {
  headline_top: 'Headline on top',
  headline_strip: 'Headline strip',
  brand_frame: 'Brand frame',
}
