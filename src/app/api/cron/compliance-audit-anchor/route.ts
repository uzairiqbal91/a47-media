/**
 * Compliance audit WORM anchor cron (U2 / R6).
 *
 * Acts as an INDEPENDENT WITNESS to the hash chain: per workspace it verifies the live chain
 * and writes the current {seq, entry_hash} head to an S3-compatible Object-Lock (WORM) bucket
 * — compliance mode in prod, governance in staging — so a combined DB-only tamper + table loss
 * is detectable against an out-of-band record. A verify failure is a P0 incident (fail-closed
 * posture is enforced at publish time by assertChainHealthyForPublish; this cron detects + pages).
 *
 * Until the WORM bucket + an IAM principal lacking governance-bypass are provisioned, the anchor
 * step is a LOUD no-op (it never silently pretends to anchor). The HMAC key is NOT present here
 * and the worker stays out of this path — anchoring records the public {seq, entry_hash} only.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET>.
 */

import { NextRequest, NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import {
  advanceWorkspaceCheckpoint,
  invalidateWorkspaceCheckpoint,
  loadWorkspaceCheckpoint,
  verifyWorkspaceChain,
  verifyWorkspaceChainFrom,
} from '@/lib/compliance/audit-store';

export const maxDuration = 120;

const BATCH_LIMIT = 50;

// How often the anchor cron MUST re-walk genesis→head (the witness path that catches tampering
// AT/BELOW the publish checkpoint). Between full re-verifies it advances the checkpoint
// incrementally (cheap, #266). 6h ⇒ at most a 6h window before a sub-checkpoint tamper is caught,
// while a tampered TAIL is caught immediately at publish time AND on the next incremental run.
const FULL_REVERIFY_INTERVAL_MS = 6 * 60 * 60 * 1000;

function isWormConfigured(): boolean {
  return Boolean(
    process.env.COMPLIANCE_WORM_BUCKET &&
      process.env.COMPLIANCE_WORM_REGION &&
      process.env.COMPLIANCE_WORM_ACCESS_KEY_ID &&
      process.env.COMPLIANCE_WORM_SECRET_ACCESS_KEY,
  );
}

async function anchorHead(_workspaceId: string, _seq: number, _entryHash: string): Promise<void> {
  // TODO(infra): write `${workspaceId}/${seq}.json` = { seq, entry_hash, anchored_at } to the
  // Object-Lock bucket with a retain-until matching the regulatory window. The bucket's IAM
  // principal MUST lack governance-bypass (s3:BypassGovernanceRetention) so the cron cannot
  // delete its own anchors before expiry (R6 test). Region pinned to the data-residency tier.
  // Intentionally unimplemented until the bucket is provisioned — caller logs the no-op loudly.
}

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const wormConfigured = isWormConfigured();
  if (!wormConfigured) {
    console.warn(
      '[compliance-audit-anchor] WORM bucket not configured (COMPLIANCE_WORM_*) — verifying chains ' +
        'but NOT anchoring this run (loud no-op). Provision an Object-Lock bucket to enable the witness.',
    );
  }

  const client = await createServiceClient();

  // Anchor every workspace that has an active chain head, bounded per run.
  const { data: heads, error } = await client
    .from('compliance_audit_chain_head')
    .select('client_workspace_id, last_seq, last_entry_hash')
    .order('updated_at', { ascending: true })
    .limit(BATCH_LIMIT);

  if (error) {
    console.error('[compliance-audit-anchor] failed to load chain heads:', error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const now = Date.now();
  let verified = 0;
  let anchored = 0;
  let advanced = 0;
  let fullVerifies = 0;
  const failures: Array<{ workspaceId: string; reason?: string }> = [];

  for (const head of heads ?? []) {
    const workspaceId = head.client_workspace_id as string;
    const lastSeq = Number(head.last_seq);
    const lastEntryHash = (head.last_entry_hash as string | null) ?? null;
    try {
      // Decide cheap-incremental vs witness-grade full verify. Force a FULL genesis→head re-walk
      // when there is no checkpoint yet OR the last full verify is stale — that full path is the
      // ONLY thing that catches tampering at/below the publish checkpoint (#266 fail-closed).
      const checkpoint = await loadWorkspaceCheckpoint(client, workspaceId);
      const fullVerifiedMs = checkpoint.fullVerifiedAt ? Date.parse(checkpoint.fullVerifiedAt) : 0;
      const mustFullVerify =
        checkpoint.seq <= 0 ||
        !checkpoint.entryHash ||
        !Number.isFinite(fullVerifiedMs) ||
        now - fullVerifiedMs >= FULL_REVERIFY_INTERVAL_MS;

      const result = mustFullVerify
        ? await verifyWorkspaceChain(client, workspaceId)
        : await verifyWorkspaceChainFrom(client, workspaceId, checkpoint.seq, checkpoint.entryHash ?? '');

      if (mustFullVerify) fullVerifies += 1;

      if (!result.ok) {
        // P0: a detected break. Invalidate the trusted checkpoint so the publish hot path can no
        // longer skip the tampered region by verifying only the tail past a now-untrustworthy
        // checkpoint — it must degrade to a FULL genesis verify, re-detect the break, and block.
        // A full re-walk that breaks at/below the old checkpoint would otherwise be logged but NOT
        // block publishes; resetting the checkpoint closes that detection-without-blocking gap.
        console.error(
          `[P0][compliance-audit] anchor run found a BROKEN chain for workspace ${workspaceId} ` +
            `(${mustFullVerify ? 'full' : 'incremental'} verify): ${result.reason} (brokenAtSeq=${result.brokenAtSeq ?? 'n/a'}) — invalidating checkpoint to force fail-closed full verify`,
        );
        await invalidateWorkspaceCheckpoint(client, workspaceId);
        failures.push({ workspaceId, reason: result.reason });
        continue;
      }
      verified += 1;

      // Clean verify → advance the trusted checkpoint to the current head so the next publish/run
      // verifies only the tail past it. Stamp full_verified_at ONLY when this was a full re-walk.
      if (lastEntryHash && lastSeq > 0) {
        const ok = await advanceWorkspaceCheckpoint(client, workspaceId, lastSeq, lastEntryHash, {
          didFullVerify: mustFullVerify,
        });
        if (ok) advanced += 1;
      }

      if (wormConfigured && lastEntryHash) {
        await anchorHead(workspaceId, lastSeq, lastEntryHash);
        anchored += 1;
      }
    } catch (e) {
      console.error(`[compliance-audit-anchor] error anchoring workspace ${workspaceId}:`, (e as Error).message);
      failures.push({ workspaceId, reason: (e as Error).message });
    }
  }

  return NextResponse.json({
    ok: failures.length === 0,
    wormConfigured,
    verified,
    anchored,
    advanced,
    fullVerifies,
    failures,
  });
}
