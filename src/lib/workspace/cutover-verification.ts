/**
 * Cutover verification — TRIAGE #299.
 *
 * Verifies that all rows in workspace-scoped tables have been assigned
 * a client_workspace_id, making it safe to SET NOT NULL.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

export interface TableVerification {
  table: string
  total: number
  assigned: number
  remaining: number
  ready: boolean
}

export interface CutoverReport {
  ready: boolean
  tables: TableVerification[]
  workspaceCount: number
  timestamp: string
}

const WORKSPACE_SCOPED_TABLES = [
  'runs',
  'content_outputs',
  'lenses',
  'brand_kits',
  'automations',
  'social_connections',
  'ai_video_generations',
  'brand_documents',
  'user_templates',
]

/**
 * Check all workspace-scoped tables for NULL client_workspace_id rows.
 * Returns a report indicating whether it's safe to SET NOT NULL.
 */
export async function verifyCutoverReadiness(
  client: SupabaseClient
): Promise<CutoverReport> {
  const tables: TableVerification[] = []

  for (const table of WORKSPACE_SCOPED_TABLES) {
    const { count: total } = await client
      .from(table)
      .select('*', { count: 'exact', head: true })

    const { count: assigned } = await client
      .from(table)
      .select('*', { count: 'exact', head: true })
      .not('client_workspace_id', 'is', null)

    const totalCount = total ?? 0
    const assignedCount = assigned ?? 0
    const remaining = totalCount - assignedCount

    tables.push({
      table,
      total: totalCount,
      assigned: assignedCount,
      remaining,
      ready: remaining === 0,
    })
  }

  const { count: workspaceCount } = await client
    .from('client_workspaces')
    .select('*', { count: 'exact', head: true })
    .eq('workspace_kind', 'standard')
    .is('archived_at', null)

  return {
    ready: tables.every((t) => t.ready),
    tables,
    workspaceCount: workspaceCount ?? 0,
    timestamp: new Date().toISOString(),
  }
}
