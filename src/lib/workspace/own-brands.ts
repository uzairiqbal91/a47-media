/**
 * ENG-2108 / ENG-2131 — a person's brands: their own non-personal, standard, unarchived workspaces, made in
 * chat (`add_brand`) or in Mission Control. Only ever read for the signed-in person (`created_by = userId`),
 * so nobody sees another person's brand.
 *
 * ENG-2131: the same set `add_brand`'s SQL checks a new name and the brand limit against
 * (`create_brand_workspace` / `claim_personal_workspace_as_brand`: `created_by`, `is_personal = false`,
 * `archived_at is null`). It used to keep only brands made in chat, so a staff member who owned five
 * Mission Control workspaces was told "already has a brand called Kettle & Co" by add_brand while
 * my_brand listed none of them. `workspace_kind = 'standard'` stays: a preview workspace cannot be opened
 * (`resolveWorkspaceActor` refuses it), so it is never offered as a brand.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { isWorkspaceUnlocked } from './workspace-types'

export type OwnBrand = {
  id: string
  name: string
  live: boolean
  href: string
  /** 'chat' for a brand made with add_brand, 'mission_control' for every other one (ENG-2109). */
  origin: 'chat' | 'mission_control'
}

/** Every brand a customer can have fits in one read (the limit is 5). */
const MAX_LISTED = 50

export async function listOwnBrands(service: SupabaseClient, userId: string): Promise<OwnBrand[]> {
  const { data, error } = await service
    .from('client_workspaces')
    .select('id, name, onboarding_status, origin')
    .eq('created_by', userId)
    .eq('workspace_kind', 'standard')
    .is('archived_at', null)
    .eq('is_personal', false)
    .order('created_at', { ascending: true })
    .limit(MAX_LISTED)
  if (error) throw new Error(`Brand list read failed: ${error.message}`)
  return ((data ?? []) as Array<{ id: string; name: string | null; onboarding_status: string | null; origin?: string | null }>).map((row) => ({
    id: row.id,
    name: row.name?.trim() || 'Untitled brand',
    live: isWorkspaceUnlocked(row.onboarding_status ?? undefined),
    href: `/w/${row.id}/approvals`,
    origin: row.origin === 'chat' ? 'chat' : 'mission_control',
  }))
}

/** One brand in a chat reply: "- Kettle & Co (id), made in Mission Control, voice not set up yet". */
export function ownBrandLine(brand: OwnBrand): string {
  const madeIn = brand.origin === 'mission_control' ? ', made in Mission Control' : ''
  return `- ${brand.name} (${brand.id})${madeIn}${brand.live ? '' : ', voice not set up yet'}`
}

/**
 * For the sidebar: whether to show Brands. One count, no rows, so it is cheap on every dashboard render.
 * A failed read hides the row rather than breaking the page.
 */
export async function hasOwnBrands(service: SupabaseClient, userId: string): Promise<boolean> {
  try {
    const { count, error } = await service
      .from('client_workspaces')
      .select('id', { count: 'exact', head: true })
      .eq('created_by', userId)
      .eq('workspace_kind', 'standard')
      .is('archived_at', null)
      .eq('is_personal', false)
    if (error) throw new Error(error.message)
    return (count ?? 0) > 0
  } catch (error) {
    console.error('[own-brands] brand check failed', error instanceof Error ? error.message : 'unknown')
    return false
  }
}
