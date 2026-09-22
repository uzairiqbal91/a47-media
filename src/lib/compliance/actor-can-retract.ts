import type { SupabaseClient } from '@supabase/supabase-js'

type DbClient = SupabaseClient<any, any, any>

/**
 * Same staff-or-approver predicate as POST /api/compliance/[pieceId]/retract, without needing
 * a loaded piece. Used by feed/detail so the UI can hide Retract instead of walking into a 403.
 */
export async function actorCanRetract(
  client: DbClient,
  workspaceId: string,
  userId: string,
): Promise<boolean> {
  const [{ data: pub }, { data: appr }] = await Promise.all([
    client.from('publishers').select('is_staff').eq('id', userId).maybeSingle(),
    client
      .from('compliance_workspace_approvers')
      .select('id')
      .eq('client_workspace_id', workspaceId)
      .eq('approver_id', userId)
      .is('revoked_at', null)
      .maybeSingle(),
  ])
  return Boolean(pub?.is_staff) || Boolean(appr)
}
