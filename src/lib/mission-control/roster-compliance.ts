/**
 * ENG-288 — the compliance state a roster row needs to stop a client sitting unpublishable in silence.
 *
 * WHY THIS EXISTS. Daman Markets was marked regulated on 2026-08-04 with zero approvers. A regulated
 * piece needs an independent compliance approval, so all 19 of its articles were correctly and
 * permanently blocked at publish — and nothing said so anywhere. The only symptom was a per-piece
 * `not_approved` error that reads like a one-off. Five days, nineteen articles, no signal.
 *
 * TWO approvers is the practical minimum, not one. `gate.ts` refuses an approver who is the piece's
 * creator or last editor, so a single approver can never clear their own work — and on a small team the
 * approvers are also the authors. One approver is a valid configuration only when that person never
 * writes; nothing distinguishes the two cases, so the roster warns below two and lets the operator
 * judge.
 *
 * A FAILED READ IS NOT A ZERO. `unknown` exists so a degraded read renders nothing. Reporting "0
 * approvers" because a query failed would be a false alarm on a correctly-configured client — the same
 * discipline `roster-writer-constraints.ts` applies, and the same one this codebase has paid for
 * repeatedly: a claim about a workspace needs evidence about that workspace.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export type RosterComplianceState =
  /** Regulated, with `approvers` active grants. `approvers < 2` is the state worth warning about. */
  | { status: 'regulated'; approvers: number; jurisdiction: string }
  /** No jurisdiction configured — the compliance gate is a strict no-op for this workspace. */
  | { status: 'not_regulated' }
  /** The read failed or returned nothing usable. Renders nothing; never a claim. */
  | { status: 'unknown' }

/** Below this, a regulated workspace cannot clear work its approvers also authored. */
export const MIN_HEALTHY_APPROVERS = 2

async function loadStates(
  client: SupabaseClient,
  workspaceIds: string[],
): Promise<Map<string, RosterComplianceState>> {
  const states = new Map<string, RosterComplianceState>()
  if (workspaceIds.length === 0) return states

  const { data: configs, error: configErr } = await client
    .from('compliance_workspace_config')
    .select('client_workspace_id, jurisdiction')
    .in('client_workspace_id', workspaceIds)
  if (configErr) throw new Error(`config read failed: ${configErr.message}`)

  // A row with a NULL jurisdiction is not regulated — `regulated` means a jurisdiction is present,
  // the same test `assertPublishAllowed` applies. A config row alone does not make a client regulated.
  const regulated = new Map<string, string>()
  for (const c of configs ?? []) {
    const j = (c as { jurisdiction?: string | null }).jurisdiction
    if (typeof j === 'string' && j.trim() !== '') {
      regulated.set(c.client_workspace_id as string, j)
    }
  }

  // Every workspace with no jurisdiction is settled here, without a second query.
  for (const id of workspaceIds) {
    if (!regulated.has(id)) states.set(id, { status: 'not_regulated' })
  }
  if (regulated.size === 0) return states

  const { data: approvers, error: approverErr } = await client
    .from('compliance_workspace_approvers')
    .select('client_workspace_id')
    .in('client_workspace_id', [...regulated.keys()])
    // A revoked grant is not an approver. Omitting this would count history as capability.
    .is('revoked_at', null)
  if (approverErr) throw new Error(`approver read failed: ${approverErr.message}`)

  const counts = new Map<string, number>()
  for (const a of approvers ?? []) {
    const id = a.client_workspace_id as string
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }

  for (const [id, jurisdiction] of regulated) {
    // Absent from `counts` means zero grants — which is the case this whole module exists for, and is
    // a real answer rather than a missing one, because the query succeeded.
    states.set(id, { status: 'regulated', approvers: counts.get(id) ?? 0, jurisdiction })
  }
  return states
}

export async function loadRosterComplianceStates(
  client: SupabaseClient,
  workspaceIds: string[],
): Promise<Map<string, RosterComplianceState>> {
  try {
    return await loadStates(client, workspaceIds)
  } catch (err) {
    console.error('[roster-compliance] loader threw; all rows degrade to unknown', {
      error: (err as Error).message,
    })
    const states = new Map<string, RosterComplianceState>()
    for (const id of workspaceIds) states.set(id, { status: 'unknown' })
    return states
  }
}
