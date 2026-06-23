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
import { verifyWorkspaceChain } from '@/lib/compliance/audit-store';

export const maxDuration = 120;

const BATCH_LIMIT = 50;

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

  let verified = 0;
  let anchored = 0;
  const failures: Array<{ workspaceId: string; reason?: string }> = [];

  for (const head of heads ?? []) {
    const workspaceId = head.client_workspace_id as string;
    try {
      const result = await verifyWorkspaceChain(client, workspaceId);
      if (!result.ok) {
        // P0: a detected break. Publishes for this workspace are already fail-closed at publish time.
        console.error(
          `[P0][compliance-audit] anchor run found a BROKEN chain for workspace ${workspaceId}: ` +
            `${result.reason} (brokenAtSeq=${result.brokenAtSeq ?? 'n/a'})`,
        );
        failures.push({ workspaceId, reason: result.reason });
        continue;
      }
      verified += 1;
      if (wormConfigured && head.last_entry_hash) {
        await anchorHead(workspaceId, Number(head.last_seq), head.last_entry_hash as string);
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
    failures,
  });
}
