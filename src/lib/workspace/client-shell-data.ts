import type { SupabaseClient } from '@supabase/supabase-js'
import { formatPublisherDisplayName } from '@/lib/clients/publisher-display-name'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'

/**
 * ENG-1073 — the only workspace fields the client shell needs. The staff layout selects the whole
 * `client_workspaces` row (agent config and custom instructions included) and hands it to a client
 * component; the client view must never receive that, so it reads this narrow shape instead.
 */
export const CLIENT_SHELL_SELECT = 'id, name, onboarding_status, workspace_content_stats (pending_review_count)'

export interface ClientShellData {
  workspaceName: string
  pendingCount: number
  waitingForLive: boolean
  viewerName: string | null
}

export async function loadClientShellData(
  workspaceClient: SupabaseClient,
  userClient: SupabaseClient,
  workspaceId: string,
  userId: string,
): Promise<ClientShellData | null> {
  const [workspaceResult, viewerResult] = await Promise.all([
    workspaceClient
      .from('client_workspaces')
      .select(CLIENT_SHELL_SELECT)
      .eq('id', workspaceId)
      .eq('workspace_kind', 'standard')
      .is('archived_at', null)
      .maybeSingle(),
    userClient.from('publishers').select('display_name, name').eq('id', userId).maybeSingle(),
  ])

  const workspace = workspaceResult.data as
    | {
        name: string | null
        onboarding_status?: string | null
        workspace_content_stats?: { pending_review_count?: number | null } | Array<{ pending_review_count?: number | null }> | null
      }
    | null
  if (!workspace) return null

  const stats = Array.isArray(workspace.workspace_content_stats)
    ? workspace.workspace_content_stats[0]
    : workspace.workspace_content_stats

  return {
    workspaceName: workspace.name?.trim() || 'Your workspace',
    pendingCount: Math.max(0, stats?.pending_review_count ?? 0),
    waitingForLive: !isWorkspaceUnlocked(workspace.onboarding_status ?? undefined),
    viewerName: formatPublisherDisplayName(viewerResult.data as { display_name?: string | null; name?: string | null } | null),
  }
}
