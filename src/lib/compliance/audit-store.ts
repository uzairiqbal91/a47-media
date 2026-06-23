/**
 * Compliance audit store (U2 / R6, R7) — the app-side wrapper over the atomic
 * append_compliance_audit_and_transition RPC, chain loading, and verification.
 *
 * The HMAC is computed HERE (audit-chain.ts) over the server-resolved content and passed
 * into the RPC; the DB never sees the key (KTD3). `actorId` MUST be the authenticated
 * session uid resolved by the calling route (never a request-body value) — AE14.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type AuditChainRow,
  type AuditEntryContent,
  type ChainVerifyResult,
  HMAC_SCHEMA_VERSION,
  computeGenesisPrevHash,
  computePayloadHmac,
  isAuditKeyConfigured,
  verifyChain,
} from './audit-chain';

// Loosely-typed client: this module is called with the service-role client.
type DbClient = SupabaseClient<any, any, any>;

export class AuditChainBrokenError extends Error {
  result: ChainVerifyResult;
  workspaceId: string;
  constructor(workspaceId: string, result: ChainVerifyResult) {
    super(`compliance audit chain verification failed for workspace ${workspaceId}: ${result.reason ?? 'unknown'}`);
    this.name = 'AuditChainBrokenError';
    this.workspaceId = workspaceId;
    this.result = result;
  }
}

export interface AppendParams {
  clientWorkspaceId: string;
  /** null for a workspace-level event with no specific piece */
  compliancePieceId: string | null;
  /** CAS guard on compliance_pieces.version; null to skip (audit-only / first-touch) */
  expectedVersion: number | null;
  /** target status; null = append audit row only, no piece mutation */
  newStatus: string | null;
  action: string;
  decision?: string | null;
  /** server-resolved authenticated uid — the legally-attributable actor. null ⇒ a system action
   * (e.g. the publish-rollup cron): the DB actor_id column is left null, while the SIGNED content
   * records the literal 'system' for the audit trail. */
  actorId: string | null;
  rulesetSnapshotId?: string | null;
  renderedOutputHash?: string | null;
  detail?: Record<string, unknown>;
  /** required when action === 'approve' */
  approval?: { approverName: string; approvedArtifactHash: string } | null;
}

export interface AppendResult {
  seq: number | null;
  entryHash?: string | null;
  approvalId?: string | null;
  pieceVersion?: number | null;
  alreadyApproved?: boolean;
}

function buildContent(params: AppendParams): AuditEntryContent {
  return {
    hmacSchemaVersion: HMAC_SCHEMA_VERSION,
    clientWorkspaceId: params.clientWorkspaceId,
    compliancePieceId: params.compliancePieceId,
    action: params.action,
    decision: params.decision ?? null,
    actorId: params.actorId ?? 'system',
    rulesetSnapshotId: params.rulesetSnapshotId ?? null,
    renderedOutputHash: params.renderedOutputHash ?? null,
    detail: params.detail ?? {},
  };
}

async function workspaceCreatedAtIso(client: DbClient, workspaceId: string): Promise<string> {
  const { data, error } = await client
    .from('client_workspaces')
    .select('created_at')
    .eq('id', workspaceId)
    .single();
  if (error || !data?.created_at) {
    throw new Error(`cannot resolve created_at for workspace ${workspaceId}: ${error?.message ?? 'not found'}`);
  }
  // Normalise to a canonical ISO string so the genesis is reproducible at verify time.
  return new Date(data.created_at as string).toISOString();
}

/**
 * Append one audit row + apply the gate transition atomically. Throws if the audit key is
 * not configured (fail loud, never silently skip the audit — R6/R7).
 */
export async function appendAuditAndTransition(client: DbClient, params: AppendParams): Promise<AppendResult> {
  if (!isAuditKeyConfigured()) {
    throw new Error('Compliance audit HMAC key not configured — refusing to transition without a signed audit trail');
  }
  const content = buildContent(params);
  const { hmac, keyVersion, canonical } = computePayloadHmac(content);
  const createdIso = await workspaceCreatedAtIso(client, params.clientWorkspaceId);
  const genesisPrevHash = computeGenesisPrevHash(params.clientWorkspaceId, createdIso);

  const { data, error } = await client.rpc('append_compliance_audit_and_transition', {
    p_client_workspace_id: params.clientWorkspaceId,
    p_compliance_piece_id: params.compliancePieceId,
    p_expected_version: params.expectedVersion,
    p_new_status: params.newStatus,
    p_action: params.action,
    p_decision: params.decision ?? null,
    p_actor_id: params.actorId,
    p_ruleset_snapshot_id: params.rulesetSnapshotId ?? null,
    p_rendered_output_hash: params.renderedOutputHash ?? null,
    p_content: content,
    p_content_canonical: canonical,
    p_payload_hmac: hmac,
    p_hmac_key_version: keyVersion,
    p_hmac_schema_version: HMAC_SCHEMA_VERSION,
    p_genesis_prev_hash: genesisPrevHash,
    p_approval: params.approval
      ? { approver_name: params.approval.approverName, approved_artifact_hash: params.approval.approvedArtifactHash }
      : null,
  });

  if (error) throw new Error(`append_compliance_audit_and_transition failed: ${error.message}`);
  const r = (data ?? {}) as Record<string, unknown>;
  return {
    seq: r.seq == null ? null : Number(r.seq),
    entryHash: (r.entry_hash as string) ?? null,
    approvalId: (r.approval_id as string) ?? null,
    pieceVersion: r.piece_version == null ? null : Number(r.piece_version),
    alreadyApproved: Boolean(r.already_approved),
  };
}

/** Load the full per-workspace chain in ascending seq order, mapped for verifyChain. */
export async function loadWorkspaceChainRows(client: DbClient, workspaceId: string): Promise<AuditChainRow[]> {
  const { data, error } = await client
    .from('compliance_audit_log')
    .select('seq, prev_hash, entry_hash, payload_hmac, hmac_key_version, content_canonical, content')
    .eq('client_workspace_id', workspaceId)
    .order('seq', { ascending: true });
  if (error) throw new Error(`load audit chain failed: ${error.message}`);
  return (data ?? []).map((row: any) => ({
    seq: Number(row.seq),
    prevHash: row.prev_hash,
    entryHash: row.entry_hash,
    payloadHmac: row.payload_hmac,
    hmacKeyVersion: row.hmac_key_version,
    canonical: row.content_canonical as string,
    content: row.content as AuditEntryContent,
  }));
}

/** Verify a workspace's chain end-to-end (HMAC + linkage + seq monotonicity + genesis). */
export async function verifyWorkspaceChain(client: DbClient, workspaceId: string): Promise<ChainVerifyResult> {
  const createdIso = await workspaceCreatedAtIso(client, workspaceId);
  const genesis = computeGenesisPrevHash(workspaceId, createdIso);
  const rows = await loadWorkspaceChainRows(client, workspaceId);
  return verifyChain(rows, genesis);
}

/**
 * Fail-closed publish gate (R7): verify the chain before allowing a publish/retract for the
 * workspace. On a detected break, page P0 and THROW — the workspace's publishes are blocked
 * until the incident is resolved. (Posture chosen 2026-06-19: fail-closed.)
 */
export async function assertChainHealthyForPublish(client: DbClient, workspaceId: string): Promise<void> {
  const result = await verifyWorkspaceChain(client, workspaceId);
  if (!result.ok) {
    // P0 incident signal — wire to the pager/alerting sink. Loud, structured, greppable.
    console.error(
      `[P0][compliance-audit] chain verification FAILED for workspace ${workspaceId}: ${result.reason} ` +
        `(brokenAtSeq=${result.brokenAtSeq ?? 'n/a'}). Fail-closed: blocking publishes for this workspace.`,
    );
    throw new AuditChainBrokenError(workspaceId, result);
  }
}
