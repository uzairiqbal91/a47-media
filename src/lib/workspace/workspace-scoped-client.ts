import { createServiceClient } from '@/lib/supabase/server'

/**
 * Creates a workspace-scoped service client that verifies ownership.
 *
 * TRIAGE #288: Tool executors never get raw service client without
 * first verifying the user owns the workspace.
 *
 * Returns the verified workspace, the client, and the workspaceId.
 * Callers add `.eq('client_workspace_id', workspaceId)` to their queries.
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
    /** The Supabase service client (RLS bypassed — ownership already verified) */
    client,
    /** The verified workspaceId for query filters */
    workspaceId,
  }
}
