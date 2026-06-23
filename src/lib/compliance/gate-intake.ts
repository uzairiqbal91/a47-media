/**
 * Compliance gate intake (U5 / R1, R8, KTD7) — routes a freshly generated piece into the gate.
 *
 * After a successful generation in a REGULATED workspace (one with a configured jurisdiction),
 * this creates the draft compliance_piece bound server-side to the run's workspace + the current
 * content_output, and stamps the content language. The binding is derived from the run row on the
 * server — NEVER from the request body (AE: binding cannot be overridden by the client). For
 * non-regulated runs (no client_workspace_id, or no jurisdiction) it is a strict no-op, so the
 * existing content flow is unchanged.
 *
 * Disclaimer injection + the advisory check run at SUBMIT (gate.submitForApproval); the genesis
 * audit append starts at submit too, so generation does not depend on the audit key being set.
 */

import type { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ContentGenContext } from '@/lib/content/types';

type DbClient = SupabaseClient<any, any, any>;

/**
 * Bind a freshly generated run into the compliance gate (param-based core). Shared by the HTTP
 * content route (via {@link enterComplianceGateForRun}) AND the agent's generate_full_pipeline tool,
 * so BOTH generation paths enter the gate — the agent is no longer a parallel state machine that
 * skips intake. Strict no-op for non-regulated runs. The binding derives from the run row on the
 * server, never from caller input (KTD7).
 */
export async function bindRunIntoComplianceGate(
  serviceClient: DbClient,
  runId: string,
  userId: string,
  language = 'en',
): Promise<{ created: boolean; reason?: string }> {
  // Resolve the workspace binding from the run row on the server (not the request body).
  const { data: runRow } = await serviceClient
    .from('runs')
    .select('client_workspace_id')
    .eq('id', runId)
    .maybeSingle();
  const workspaceId = runRow?.client_workspace_id as string | null | undefined;
  if (!workspaceId) return { created: false, reason: 'not_client_workspace' };

  // Regulated-ness DERIVES from the workspace jurisdiction (KTD7), not from any request input.
  const { data: cfg } = await serviceClient
    .from('compliance_workspace_config')
    .select('jurisdiction')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle();
  if (!cfg?.jurisdiction) return { created: false, reason: 'not_regulated' };

  // The just-generated current content_output for this run.
  const { data: output } = await serviceClient
    .from('content_outputs')
    .select('id')
    .eq('run_id', runId)
    .eq('is_current', true)
    .maybeSingle();
  if (!output) return { created: false, reason: 'no_current_output' };

  await serviceClient.from('content_outputs').update({ language }).eq('id', output.id);

  // Idempotent: uq_compliance_piece_content_output guarantees one piece per output.
  const { data: existing } = await serviceClient
    .from('compliance_pieces')
    .select('id')
    .eq('content_output_id', output.id)
    .maybeSingle();
  if (existing) return { created: false, reason: 'already_bound' };

  const { error } = await serviceClient.from('compliance_pieces').insert({
    client_workspace_id: workspaceId,
    content_output_id: output.id,
    created_by: userId,
    last_editor_id: userId,
    status: 'draft',
    language,
  });
  if (error) throw new Error(`failed to create compliance piece: ${error.message}`);
  return { created: true };
}

export async function enterComplianceGateForRun(ctx: ContentGenContext): Promise<{ created: boolean; reason?: string }> {
  return bindRunIntoComplianceGate(ctx.serviceClient, ctx.runId, ctx.user.id, ctx.language ?? 'en');
}

/**
 * Route helper: run intake after a generation response, but only on success, and never let an
 * intake failure break the (already successful) generation — log loudly instead. The publish
 * chokepoint (U6) is the hard gate, so an un-bound regulated piece is fail-safe (cannot publish),
 * just absent from the queue until re-generated/repaired.
 */
export async function intakeAfterGeneration(ctx: ContentGenContext, resp: NextResponse): Promise<NextResponse> {
  if (resp.ok) {
    try {
      const result = await enterComplianceGateForRun(ctx);
      if (result.created) {
        console.log(`[compliance-intake] bound run ${ctx.runId} into the gate (draft)`);
      }
    } catch (e) {
      console.error(`[compliance-intake] failed to bind run ${ctx.runId} into the gate:`, (e as Error).message);
    }
  }
  return resp;
}
