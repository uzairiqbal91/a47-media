import type { SupabaseClient } from '@supabase/supabase-js'

export async function approveLearningRule(
  client: SupabaseClient,
  params: { ruleId: string; workspaceId: string; actorUserId: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { ruleId, workspaceId, actorUserId } = params
  const nowIso = new Date().toISOString()

  const { data, error } = await client
    .from('workspace_learning_rules')
    .update({
      status: 'applied',
      resolved_by: actorUserId,
      resolved_at: nowIso,
    })
    .eq('id', ruleId)
    .eq('client_workspace_id', workspaceId)
    .eq('status', 'proposed')
    .select('id')
    .maybeSingle()

  if (error || !data) {
    return { ok: false, error: 'Proposed rule not found' }
  }

  return { ok: true }
}

export async function dismissLearningRule(
  client: SupabaseClient,
  params: { ruleId: string; workspaceId: string; actorUserId: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { ruleId, workspaceId, actorUserId } = params
  const nowIso = new Date().toISOString()

  const { data, error } = await client
    .from('workspace_learning_rules')
    .update({
      status: 'dismissed',
      resolved_by: actorUserId,
      resolved_at: nowIso,
    })
    .eq('id', ruleId)
    .eq('client_workspace_id', workspaceId)
    .eq('status', 'proposed')
    .select('id')
    .maybeSingle()

  if (error || !data) {
    return { ok: false, error: 'Proposed rule not found' }
  }

  return { ok: true }
}

export async function revertLearningRule(
  client: SupabaseClient,
  params: { ruleId: string; workspaceId: string; actorUserId: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { ruleId, workspaceId, actorUserId } = params
  const nowIso = new Date().toISOString()

  const { data, error } = await client
    .from('workspace_learning_rules')
    .update({
      status: 'reverted',
      resolved_by: actorUserId,
      resolved_at: nowIso,
    })
    .eq('id', ruleId)
    .eq('client_workspace_id', workspaceId)
    .eq('status', 'applied')
    .select('id')
    .maybeSingle()

  if (error || !data) {
    return { ok: false, error: 'Applied rule not found' }
  }

  return { ok: true }
}
