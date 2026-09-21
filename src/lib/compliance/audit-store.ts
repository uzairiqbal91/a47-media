/**
 * Compliance audit store (U2 / R6, R7) — the app-side wrapper over the atomic
 * append_compliance_audit_and_transition RPC, chain loading, and verification.
 *
 * Each transition writes a plain audit row: actor (session uid + email), action, reason,
 * and created_at. HMAC signing is optional. `actorId` / `actorEmail` MUST come from the
 * authenticated session (never a request-body value) — AE14.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type AuditChainRow,
  type AuditEntryContent,
  type ChainVerifyResult,
  HMAC_SCHEMA_VERSION,
  computeGenesisPrevHash,
  isAuditKeyConfigured,
  prepareAuditPayload,
  verifyChain,
  verifyChainFrom,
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
   * (e.g. the publish-rollup cron): the DB actor_id column is left null, while content.actorId
   * records the literal 'system' for the audit trail. */
  actorId: string | null;
  /** server-resolved session email. null when the actor is a system job or email is unavailable. */
  actorEmail?: string | null;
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
    actorEmail: params.actorEmail ?? null,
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
 * Append one audit row + apply the gate transition atomically.
 * HMAC is optional: missing keys write an unsigned row and still complete the transition.
 */
export async function appendAuditAndTransition(client: DbClient, params: AppendParams): Promise<AppendResult> {
  const content = buildContent(params);
  const { hmac, keyVersion, canonical } = prepareAuditPayload(content);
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

/**
 * Load ONLY the chain tail — rows with `seq > afterSeq` — in ascending seq order (U4 / #265, #266).
 * This is the hot-path loader: it deliberately does NOT load from genesis, so the publish guard
 * and the anchor cron only re-HMAC rows added since the last trusted checkpoint.
 */
export async function loadWorkspaceChainRowsAfter(
  client: DbClient,
  workspaceId: string,
  afterSeq: number,
): Promise<AuditChainRow[]> {
  const { data, error } = await client
    .from('compliance_audit_log')
    .select('seq, prev_hash, entry_hash, payload_hmac, hmac_key_version, content_canonical, content')
    .eq('client_workspace_id', workspaceId)
    .gt('seq', afterSeq) // tail-only — the O(N−k) bound the whole feature rests on
    .order('seq', { ascending: true });
  if (error) throw new Error(`load audit chain tail failed: ${error.message}`);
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

/** The trusted checkpoint the incremental verify resumes from. seq=0 ⇒ none yet (verify from genesis). */
export interface ChainCheckpoint {
  seq: number;
  entryHash: string | null;
  /** ISO of the last full genesis→head re-verify (the witness path). null ⇒ never. */
  fullVerifiedAt: string | null;
}

/**
 * Read the last trusted checkpoint `{seq, entry_hash}` advanced by the anchor cron (U4 / KTD3).
 * Stored on `compliance_audit_chain_head.checkpoint_{seq,entry_hash}` (migration 20260624_002 —
 * APPLIED to prod green-dog 2026-06-24). If the columns are ever absent (e.g. a fresh environment
 * before the migration runs) the read degrades fail-closed to a full genesis verify. Returns
 * {seq:0} when there is no usable checkpoint.
 */
export async function loadWorkspaceCheckpoint(client: DbClient, workspaceId: string): Promise<ChainCheckpoint> {
  const { data, error } = await client
    .from('compliance_audit_chain_head')
    .select('checkpoint_seq, checkpoint_entry_hash, full_verified_at')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle();
  if (error) {
    // Column-missing (migration unapplied) or any other read error ⇒ no checkpoint ⇒ full verify.
    // Fail-closed by degradation: we verify MORE (genesis), never less. Distinguish the benign
    // migration-unapplied case (expected, silent) from a GENUINE read error — the latter silently
    // turns every publish O(N), so log it (observable) rather than degrade invisibly.
    const benignMissingColumn = /column .*checkpoint_seq.* does not exist|could not find the .*column/i.test(error.message ?? '');
    if (!benignMissingColumn) {
      console.warn(
        `[compliance-audit] checkpoint read failed for workspace ${workspaceId} (${error.message}); ` +
          `degrading to FULL genesis verify on the publish hot path until it recovers.`,
      );
    }
    return { seq: 0, entryHash: null, fullVerifiedAt: null };
  }
  const seq = data?.checkpoint_seq == null ? 0 : Number(data.checkpoint_seq);
  const entryHash = (data?.checkpoint_entry_hash as string | null) ?? null;
  const fullVerifiedAt = (data?.full_verified_at as string | null) ?? null;
  // A checkpoint is only usable if we have BOTH a positive seq and the hash to link the tail to.
  if (seq <= 0 || !entryHash) return { seq: 0, entryHash: null, fullVerifiedAt };
  return { seq, entryHash, fullVerifiedAt };
}

/**
 * Incremental verify (U4 / #265, #266): verify only rows `seq > trustedSeq` and that they link
 * back to `trustedHash`. O(N−k). The caller supplies a checkpoint it trusts (last anchored
 * {seq,hash}). Keeps the full-genesis `verifyWorkspaceChain` for the cold/audit path.
 *
 * Fail-closed contract: this CANNOT see tampering at or below `trustedSeq` — that is the anchor
 * cron's job (it re-walks genesis before advancing the checkpoint). A broken TAIL still returns
 * !ok here and blocks the publish.
 */
export async function verifyWorkspaceChainFrom(
  client: DbClient,
  workspaceId: string,
  trustedSeq: number,
  trustedHash: string,
): Promise<ChainVerifyResult> {
  if (trustedSeq <= 0 || !trustedHash) {
    // No real checkpoint — degrade to a full genesis verify (fail-closed: verify everything).
    return verifyWorkspaceChain(client, workspaceId);
  }
  const rows = await loadWorkspaceChainRowsAfter(client, workspaceId, trustedSeq);
  return verifyChainFrom(rows, trustedSeq, trustedHash);
}

/**
 * Advance the trusted checkpoint to `{seq, entryHash}` (U4 / #266) — called by the anchor cron
 * ONLY after a clean verify (full genesis on first/forced run, incremental otherwise). Never
 * advances on a broken chain. Best-effort: a write failure (e.g. migration 20260624_002 unapplied)
 * is logged and the next run retries — the publish path stays fail-closed (degrades to full verify).
 */
export async function advanceWorkspaceCheckpoint(
  client: DbClient,
  workspaceId: string,
  seq: number,
  entryHash: string,
  opts?: { didFullVerify?: boolean },
): Promise<boolean> {
  if (seq <= 0 || !entryHash) return false;
  const nowIso = new Date().toISOString();
  const patch: Record<string, unknown> = {
    checkpoint_seq: seq,
    checkpoint_entry_hash: entryHash,
    checkpoint_at: nowIso,
  };
  // Only stamp full_verified_at when the advance was backed by a genesis→head re-walk. This is
  // what gates the next forced full re-verify (the sub-checkpoint witness cadence).
  if (opts?.didFullVerify) patch.full_verified_at = nowIso;
  const { error } = await client
    .from('compliance_audit_chain_head')
    .update(patch)
    .eq('client_workspace_id', workspaceId);
  if (error) {
    console.warn(
      `[compliance-audit] could not advance checkpoint for workspace ${workspaceId} ` +
        `(migration 20260624_002 may be unapplied): ${error.message}. Publish stays fail-closed via full verify.`,
    );
    return false;
  }
  return true;
}

/**
 * Invalidate (reset to seq 0) the trusted checkpoint for a workspace — called when the anchor cron
 * detects a BROKEN chain. Without this, a tamper AT/BELOW the current checkpoint stays *detectable*
 * (the cron's P0 log) but not *blocking*: the publish hot path keeps trusting the pinned checkpoint
 * and verifies only the tail past it, so it never re-walks the tampered region. Resetting the
 * checkpoint forces `assertChainHealthyForPublish` to degrade to a FULL genesis verify, which
 * re-detects the break and fail-closes the publish (R7). Best-effort: a write failure leaves the
 * stale checkpoint, but the cron re-detects and re-invalidates on its next run.
 */
export async function invalidateWorkspaceCheckpoint(client: DbClient, workspaceId: string): Promise<boolean> {
  const { error } = await client
    .from('compliance_audit_chain_head')
    .update({ checkpoint_seq: 0, checkpoint_entry_hash: null })
    .eq('client_workspace_id', workspaceId);
  if (error) {
    console.warn(
      `[compliance-audit] could not invalidate checkpoint for workspace ${workspaceId}: ${error.message}. ` +
        `Publish stays fail-closed (the broken tail is still caught at/after the checkpoint).`,
    );
    return false;
  }
  return true;
}

/**
 * Publish-time chain check (R7): when HMAC keys are configured, verify the chain before
 * allowing a publish/retract. On a detected break, page P0 and THROW. When keys are unset,
 * this is a no-op — transitions must not fail closed on missing HMAC.
 *
 * Hot-path cost (U4 / #265): verifies only the TAIL past the last trusted checkpoint instead of
 * re-HMAC'ing genesis→head on every publish. The checkpoint is advanced by the anchor cron after
 * a clean FULL verify, so:
 *   • a tampered row PAST the checkpoint → caught HERE → publish blocked;
 *   • a tampered row AT/BELOW the checkpoint → NOT visible here (trusted), but caught by the
 *     hourly anchor cron's full-genesis re-verify before it would ever advance the checkpoint.
 * With no checkpoint yet (fresh chain / migration unapplied) this degrades to a full genesis
 * verify — strictly more work, never less (fail-closed).
 */
export async function assertChainHealthyForPublish(client: DbClient, workspaceId: string): Promise<void> {
  // Plain-audit mode: no HMAC key means no signed-chain gate. Transitions and publish must
  // still succeed; the audit row itself is the record (who / action / reason / when).
  if (!isAuditKeyConfigured()) return;
  const checkpoint = await loadWorkspaceCheckpoint(client, workspaceId);
  const result = await verifyWorkspaceChainFrom(client, workspaceId, checkpoint.seq, checkpoint.entryHash ?? '');
  if (!result.ok) {
    // P0 incident signal — wire to the pager/alerting sink. Loud, structured, greppable.
    console.error(
      `[P0][compliance-audit] chain verification FAILED for workspace ${workspaceId}: ${result.reason} ` +
        `(brokenAtSeq=${result.brokenAtSeq ?? 'n/a'}). Fail-closed: blocking publishes for this workspace.`,
    );
    throw new AuditChainBrokenError(workspaceId, result);
  }
}
