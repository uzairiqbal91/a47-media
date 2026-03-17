import { createServiceClient } from '@/lib/supabase/server'

/**
 * Creates a workspace-scoped service client that verifies ownership
 * and provides helpers that auto-append workspace filters.
 *
 * TRIAGE #288: Tool executors never get raw service client.
 * This wrapper verifies the user owns the workspace before
 * returning scoped query helpers.
 */
export async function createWorkspaceScopedClient(
  workspaceId: string,
  userId: string
) {
  const client = await createServiceClient()

  // Verify ownership (throws if not owner)
  const { data: workspace, error } = await client
    .from('client_workspaces')
    .select('id, name, slug')
    .eq('id', workspaceId)
    .eq('created_by', userId)
    .is('archived_at', null)
    .single()

  if (error || !workspace) {
    throw new Error('Not workspace owner or workspace not found')
  }

  return {
    /** The verified workspace record */
    workspace,

    /** The underlying Supabase client (use scoped helpers instead when possible) */
    client,

    /** workspaceId for manual queries */
    workspaceId,

    /**
     * Query a workspace-scoped table with the workspace filter auto-appended.
     * Usage: scopedFrom('runs').select('*') — automatically adds .eq('client_workspace_id', workspaceId)
     */
    scopedFrom(table: string) {
      return {
        select(columns = '*') {
          return client
            .from(table)
            .select(columns)
            .eq('client_workspace_id', workspaceId)
        },
        insert(data: Record<string, unknown> | Array<Record<string, unknown>>) {
          const rows = Array.isArray(data) ? data : [data]
          const scoped = rows.map((row) => ({
            ...row,
            client_workspace_id: workspaceId,
          }))
          return client.from(table).insert(scoped)
        },
        update(data: Record<string, unknown>) {
          return client
            .from(table)
            .update(data)
            .eq('client_workspace_id', workspaceId)
        },
        delete() {
          return client
            .from(table)
            .delete()
            .eq('client_workspace_id', workspaceId)
        },
      }
    },
  }
}
