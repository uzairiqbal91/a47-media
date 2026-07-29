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

/** Load applied rules for agent prompt — workspace-scoped, bounded. */
export async function loadAppliedLearningRules(
  client: SupabaseClient,
  workspaceId: string,
  limit = 20,
): Promise<Array<{ rule_text: string; failure_signature: string }>> {
  const { data, error } = await client
    .from('workspace_learning_rules')
    .select('rule_text, failure_signature')
    .eq('client_workspace_id', workspaceId)
    .eq('status', 'applied')
    .order('resolved_at', { ascending: false })
    .limit(limit)

  if (error || !data) return []

  return data.map((row) => ({
    rule_text: String(row.rule_text),
    failure_signature: String(row.failure_signature),
  }))
}

export function formatAppliedRulesForPrompt(
  rules: Array<{ rule_text: string; failure_signature: string }>,
  maxChars = 3000,
): string | null {
  if (rules.length === 0) return null

  const lines: string[] = []
  let used = 0

  for (const rule of rules) {
    const line = `- ${rule.rule_text} (${rule.failure_signature})`
    if (used + line.length + 1 > maxChars) break
    lines.push(line)
    used += line.length + 1
  }

  return lines.length > 0 ? lines.join('\n') : null
}
