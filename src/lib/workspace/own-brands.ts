/**
 * ENG-2108 — the brands a customer created for themselves in chat (`add_brand`): their own non-personal,
 * standard, unarchived workspaces. Only ever read for the signed-in person (`created_by = userId`), so a
 * customer never sees another customer's brand. Staff and invited clients use Mission Control instead.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { isWorkspaceUnlocked } from './workspace-types'

export type OwnBrand = { id: string; name: string; live: boolean; href: string }

/** Every brand a customer can have fits in one read (the limit is 5). */
const MAX_LISTED = 50

export async function listOwnBrands(service: SupabaseClient, userId: string): Promise<OwnBrand[]> {
  const { data, error } = await service
    .from('client_workspaces')
    .select('id, name, onboarding_status')
    .eq('created_by', userId)
    .eq('workspace_kind', 'standard')
    .is('archived_at', null)
    .eq('is_personal', false)
    .eq('origin', 'chat')
    .order('created_at', { ascending: true })
    .limit(MAX_LISTED)
  if (error) throw new Error(`Brand list read failed: ${error.message}`)
  return ((data ?? []) as Array<{ id: string; name: string | null; onboarding_status: string | null }>).map((row) => ({
    id: row.id,
    name: row.name?.trim() || 'Untitled brand',
    live: isWorkspaceUnlocked(row.onboarding_status ?? undefined),
    href: `/w/${row.id}/approvals`,
  }))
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
    .eq('origin', 'chat')
    if (error) throw new Error(error.message)
    return (count ?? 0) > 0
  } catch (error) {
    console.error('[own-brands] brand check failed', error instanceof Error ? error.message : 'unknown')
    return false
  }
}
