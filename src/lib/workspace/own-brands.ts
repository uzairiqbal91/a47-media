/**
 * ENG-2108 / ENG-2131 — a person's brands: their own non-personal, standard, unarchived workspaces, made in
 * chat (`add_brand`) or in Mission Control. Only ever read for the signed-in person (`created_by = userId`),
 * so nobody sees another person's brand.
 *
 * ENG-2131: the full list is the same set `add_brand`'s SQL checks a new name and the brand limit against
 * (`create_brand_workspace` / `claim_personal_workspace_as_brand`: `created_by`, `is_personal = false`,
 * `archived_at is null`). It used to keep only brands made in chat, so a staff member who owned five
 * Mission Control workspaces was told "already has a brand called Kettle & Co" by add_brand while
 * my_brand listed none of them. `workspace_kind = 'standard'` stays: a preview workspace cannot be opened
 * (`resolveWorkspaceActor` refuses it), so it is never offered as a brand.
 *
 * `openableOnly` keeps only the brands a customer can open as their own (`canOpenOwnBrand`, the rule the
 * client view uses): the Brands page, its sidebar row and make_ad's auto-pick for a non-staff person.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { canOpenOwnBrand } from './client-view'
import { isWorkspaceUnlocked } from './workspace-types'

export type OwnBrand = {
  id: string
  name: string
  live: boolean
  href: string
  /** 'chat' for a brand made with add_brand, 'mission_control' for every other one (ENG-2109). */
  origin: 'chat' | 'mission_control'
}

/** The brands read, newest first, and how many there are in all (more than `brands` when cut off). */
export type OwnBrandList = { brands: OwnBrand[]; total: number }

export type OwnBrandListOptions = { openableOnly?: boolean }

/** A customer may have 5; a staff member may own many more, so a long list is cut and says so. */
export const MAX_LISTED_BRANDS = 50

export async function listOwnBrands(
  service: SupabaseClient,
  userId: string,
  options: OwnBrandListOptions = {},
): Promise<OwnBrandList> {
  let query = service
    .from('client_workspaces')
    .select('id, name, onboarding_status, origin, is_personal', { count: 'exact' })
    .eq('created_by', userId)
    .eq('workspace_kind', 'standard')
    .is('archived_at', null)
    .eq('is_personal', false)
  if (options.openableOnly) query = query.eq('origin', 'chat')
  const { data, error, count } = await query
    .order('created_at', { ascending: false })
    .limit(MAX_LISTED_BRANDS)
  if (error) throw new Error(`Brand list read failed: ${error.message}`)
  type Row = { id: string; name: string | null; onboarding_status: string | null; origin?: string | null; is_personal?: boolean | null }
  const rows = ((data ?? []) as Row[]).filter((row) => !options.openableOnly || canOpenOwnBrand(row))
  const brands = rows.map((row): OwnBrand => ({
    id: row.id,
    name: row.name?.trim() || 'Untitled brand',
    live: isWorkspaceUnlocked(row.onboarding_status ?? undefined),
    href: `/w/${row.id}/approvals`,
    origin: row.origin === 'chat' ? 'chat' : 'mission_control',
  }))
  return { brands, total: Math.max(count ?? brands.length, brands.length) }
}

/** One brand in a chat reply: "- Kettle & Co (id), made in Mission Control, voice not set up yet". */
export function ownBrandLine(brand: OwnBrand): string {
  const madeIn = brand.origin === 'mission_control' ? ', made in Mission Control' : ''
  return `- ${brand.name} (${brand.id})${madeIn}${brand.live ? '' : ', voice not set up yet'}`
}

/** The line a reply adds when the list was cut off, or null. */
export function truncatedBrandsLine(list: OwnBrandList): string | null {
  return list.total > list.brands.length
    ? `Showing the newest ${list.brands.length} of ${list.total} brands. For one not listed, pass its workspaceId.`
    : null
}

/**
 * For the sidebar: whether to show Brands. One count, no rows, so it is cheap on every dashboard render.
 * A failed read hides the row rather than breaking the page.
 */
export async function hasOwnBrands(
  service: SupabaseClient,
  userId: string,
  options: OwnBrandListOptions = {},
): Promise<boolean> {
  try {
    let query = service
      .from('client_workspaces')
      .select('id', { count: 'exact', head: true })
      .eq('created_by', userId)
      .eq('workspace_kind', 'standard')
      .is('archived_at', null)
      .eq('is_personal', false)
    if (options.openableOnly) query = query.eq('origin', 'chat')
    const { count, error } = await query
    if (error) throw new Error(error.message)
    return (count ?? 0) > 0
  } catch (error) {
    console.error('[own-brands] brand check failed', error instanceof Error ? error.message : 'unknown')
    return false
  }
}
