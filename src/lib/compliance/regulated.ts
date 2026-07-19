import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Is this a REGULATED client workspace (a configured compliance jurisdiction)? A binding approval or
 * publish on regulated content must go through the compliance gate (submit → independent approval →
 * gated publish, with separation-of-duties) — never a shadow `review_status` flip. Non-regulated
 * workspaces are unaffected.
 *
 * Shared by the agent tool executors AND the human review route so both gate on the same signal
 * (previously module-private to agent-tools.ts).
 */
export async function isRegulatedWorkspace(
  serviceClient: SupabaseClient,
  workspaceId: string,
): Promise<boolean> {
  const { data } = await serviceClient
    .from('compliance_workspace_config')
    .select('jurisdiction')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  return Boolean((data as { jurisdiction?: string } | null)?.jurisdiction)
}
