import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type AuditChainRow,
  type AuditEntryContent,
  HMAC_SCHEMA_VERSION,
  UNSIGNED_HMAC_KEY_VERSION,
  UNSIGNED_PAYLOAD_HMAC,
  canonicalize,
  computeEntryHash,
  computeGenesisPrevHash,
  computePayloadHmac,
  sha256Hex,
} from '@/lib/compliance/audit-chain';
import {
  AuditChainBrokenError,
  appendAuditAndTransition,
  assertChainHealthyForPublish,
  invalidateWorkspaceCheckpoint,
  loadWorkspaceChainRowsAfter,
  verifyWorkspaceChainFrom,
} from '@/lib/compliance/audit-store';

const WS = '11111111-1111-1111-1111-111111111111';
const WS_CREATED = '2026-06-01T00:00:00.000Z';

const ENV_KEYS = ['COMPLIANCE_AUDIT_HMAC_KEYS', 'COMPLIANCE_AUDIT_HMAC_KEY', 'COMPLIANCE_AUDIT_HMAC_KEY_VERSION'] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  process.env.COMPLIANCE_AUDIT_HMAC_KEYS = JSON.stringify({ '1': 'key-material-v1', '2': 'key-material-v2' });
  process.env.COMPLIANCE_AUDIT_HMAC_KEY_VERSION = '2';
  delete process.env.COMPLIANCE_AUDIT_HMAC_KEY;
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.restoreAllMocks();
});

function content(seq: number, overrides: Partial<AuditEntryContent> = {}): AuditEntryContent {
  return {
    hmacSchemaVersion: HMAC_SCHEMA_VERSION,
    clientWorkspaceId: WS,
    compliancePieceId: '22222222-2222-2222-2222-222222222222',
    action: 'approve',
    decision: 'approved',
    actorId: '33333333-3333-3333-3333-333333333333',
    rulesetSnapshotId: '44444444-4444-4444-4444-444444444444',
    renderedOutputHash: sha256Hex(`artifact-${seq}`),
    detail: { note: `entry ${seq}` },
    ...overrides,
  };
}

/** Full chain seq 1..n (DB column shape, as compliance_audit_log rows). */
function buildDbChain(n: number): { dbRows: any[]; rows: AuditChainRow[]; genesisPrev: string } {
  const genesisPrev = computeGenesisPrevHash(WS, WS_CREATED);
  const dbRows: any[] = [];
  const rows: AuditChainRow[] = [];
  let prev = genesisPrev;
  for (let seq = 1; seq <= n; seq++) {
    const c = content(seq);
    const { hmac, keyVersion, canonical } = computePayloadHmac(c);
    const entryHash = computeEntryHash(prev, seq, hmac);
    dbRows.push({
      seq,
      prev_hash: prev,
      entry_hash: entryHash,
      payload_hmac: hmac,
      hmac_key_version: keyVersion,
      content_canonical: canonical,
      content: c,
    });
    rows.push({ seq, prevHash: prev, entryHash, payloadHmac: hmac, hmacKeyVersion: keyVersion, canonical, content: c });
    prev = entryHash;
  }
  return { dbRows, rows, genesisPrev };
}

/**
 * Minimal fake Supabase client supporting exactly the query chains the store uses:
 *   - client_workspaces .select().eq().single()  → { created_at }
 *   - compliance_audit_log .select().eq().order()                  (full load)
 *   - compliance_audit_log .select().eq().gt('seq', k).order()     (tail load) — RECORDS the bound
 *   - compliance_audit_chain_head .select().eq().maybeSingle()     (checkpoint read)
 *   - compliance_audit_chain_head .update().eq()                   (checkpoint advance)
 */
function makeClient(opts: {
  dbRows: any[];
  checkpoint?: { checkpoint_seq: number; checkpoint_entry_hash: string | null; full_verified_at?: string | null };
  checkpointError?: { message: string };
}) {
  const calls = { tailGt: [] as number[], fullLoads: 0, updates: [] as any[] };

  function auditLogQuery() {
    let gtBound: number | null = null;
    const builder: any = {
      eq() {
        return builder;
      },
      gt(_col: string, val: number) {
        gtBound = val;
        return builder;
      },
      order() {
        if (gtBound == null) {
          calls.fullLoads += 1;
          return Promise.resolve({ data: opts.dbRows, error: null });
        }
        calls.tailGt.push(gtBound);
        return Promise.resolve({ data: opts.dbRows.filter((r) => r.seq > (gtBound as number)), error: null });
      },
    };
    return builder;
  }

  function chainHeadQuery() {
    const builder: any = {
      // read path
      eq() {
        return builder;
      },
      maybeSingle() {
        if (opts.checkpointError) return Promise.resolve({ data: null, error: opts.checkpointError });
        return Promise.resolve({ data: opts.checkpoint ?? null, error: null });
      },
    };
    return builder;
  }

  function chainHeadUpdate(patch: any) {
    return {
      eq() {
        calls.updates.push(patch);
        return Promise.resolve({ error: null });
      },
    };
  }

  function workspacesQuery() {
    const builder: any = {
      eq() {
        return builder;
      },
      single() {
        return Promise.resolve({ data: { created_at: WS_CREATED }, error: null });
      },
    };
    return builder;
  }

  const client: any = {
    from(table: string) {
      if (table === 'compliance_audit_log') {
        return { select: () => auditLogQuery() };
      }
      if (table === 'compliance_audit_chain_head') {
        return {
          select: () => chainHeadQuery(),
          update: (patch: any) => chainHeadUpdate(patch),
        };
      }
      if (table === 'client_workspaces') {
        return { select: () => workspacesQuery() };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };
  return { client, calls };
}

describe('verifyWorkspaceChainFrom — tail-only incremental verify (#265)', () => {
  it('verifies an intact tail from checkpoint k and loads ONLY rows seq > k', async () => {
    const { dbRows, rows } = buildDbChain(6);
    const k = 4;
    const trustedHash = rows[k - 1].entryHash; // entry_hash at seq=4
    const { client, calls } = makeClient({ dbRows });

    const res = await verifyWorkspaceChainFrom(client, WS, k, trustedHash);

    expect(res.ok).toBe(true);
    expect(res.rowsChecked).toBe(2); // only seq 5,6
    // assert the query bound: rows <= k were NOT loaded, and no full genesis load happened
    expect(calls.tailGt).toEqual([4]);
    expect(calls.fullLoads).toBe(0);
  });

  it('empty tail (no new rows since checkpoint) → cheap ok, still no full scan', async () => {
    const { dbRows, rows } = buildDbChain(4);
    const k = 4;
    const trustedHash = rows[3].entryHash;
    const { client, calls } = makeClient({ dbRows });

    const res = await verifyWorkspaceChainFrom(client, WS, k, trustedHash);
    expect(res.ok).toBe(true);
    expect(res.rowsChecked).toBe(0);
    expect(calls.tailGt).toEqual([4]);
    expect(calls.fullLoads).toBe(0);
  });

  it('tamper at seq > k → broken tail (caught on the hot path)', async () => {
    const { dbRows, rows } = buildDbChain(6);
    const k = 4;
    const trustedHash = rows[3].entryHash;
    // tamper the canonical bytes of seq=5 (content tamper → HMAC mismatch)
    dbRows[4] = { ...dbRows[4], content_canonical: canonicalize({ ...rows[4].content, decision: 'rejected' }) };
    const { client } = makeClient({ dbRows });

    const res = await verifyWorkspaceChainFrom(client, WS, k, trustedHash);
    expect(res.ok).toBe(false);
    expect(res.brokenAtSeq).toBe(5);
    expect(res.reason).toMatch(/payload HMAC mismatch/);
  });

  it('tail forked off a WRONG trusted hash → broken at first tail row', async () => {
    const { dbRows } = buildDbChain(6);
    const { client } = makeClient({ dbRows });
    const res = await verifyWorkspaceChainFrom(client, WS, 4, sha256Hex('not-the-real-checkpoint'));
    expect(res.ok).toBe(false);
    expect(res.brokenAtSeq).toBe(5);
    expect(res.reason).toMatch(/trusted checkpoint|fork/);
  });

  it('no checkpoint (seq 0) → degrades to a FULL genesis verify (fail-closed, more work not less)', async () => {
    const { dbRows } = buildDbChain(5);
    const { client, calls } = makeClient({ dbRows });
    const res = await verifyWorkspaceChainFrom(client, WS, 0, '');
    expect(res.ok).toBe(true);
    expect(res.rowsChecked).toBe(5);
    expect(calls.fullLoads).toBe(1); // walked genesis
    expect(calls.tailGt).toEqual([]);
  });
});

describe('loadWorkspaceChainRowsAfter — query bound (#265)', () => {
  it('only returns rows with seq > afterSeq', async () => {
    const { dbRows } = buildDbChain(6);
    const { client, calls } = makeClient({ dbRows });
    const tail = await loadWorkspaceChainRowsAfter(client, WS, 3);
    expect(tail.map((r) => r.seq)).toEqual([4, 5, 6]);
    expect(calls.tailGt).toEqual([3]);
  });
});

describe('assertChainHealthyForPublish — checkpoint-driven, fail-closed (#265)', () => {
  it('intact tail past the stored checkpoint → resolves, loads only the tail', async () => {
    const { dbRows, rows } = buildDbChain(6);
    const { client, calls } = makeClient({
      dbRows,
      checkpoint: { checkpoint_seq: 4, checkpoint_entry_hash: rows[3].entryHash, full_verified_at: WS_CREATED },
    });
    await expect(assertChainHealthyForPublish(client, WS)).resolves.toBeUndefined();
    expect(calls.tailGt).toEqual([4]); // hot path only re-HMACs seq 5,6
    expect(calls.fullLoads).toBe(0);
  });

  it('tamper at seq > checkpoint → publish BLOCKED (throws AuditChainBrokenError)', async () => {
    const { dbRows, rows } = buildDbChain(6);
    dbRows[5] = { ...dbRows[5], content_canonical: canonicalize({ ...rows[5].content, decision: 'rejected' }) };
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { client } = makeClient({
      dbRows,
      checkpoint: { checkpoint_seq: 4, checkpoint_entry_hash: rows[3].entryHash, full_verified_at: WS_CREATED },
    });
    await expect(assertChainHealthyForPublish(client, WS)).rejects.toBeInstanceOf(AuditChainBrokenError);
    expect(errSpy).toHaveBeenCalled(); // P0 signal emitted
  });

  it('a genuinely broken chain with NO checkpoint still fail-closes (full verify blocks)', async () => {
    const { dbRows, rows } = buildDbChain(5);
    // break linkage on seq=3
    const forgedPrev = sha256Hex('forged');
    dbRows[2] = {
      ...dbRows[2],
      prev_hash: forgedPrev,
      entry_hash: computeEntryHash(forgedPrev, 3, rows[2].payloadHmac),
    };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { client, calls } = makeClient({
      dbRows,
      checkpoint: { checkpoint_seq: 0, checkpoint_entry_hash: null, full_verified_at: null },
    });
    await expect(assertChainHealthyForPublish(client, WS)).rejects.toBeInstanceOf(AuditChainBrokenError);
    expect(calls.fullLoads).toBe(1); // degraded to full genesis verify
  });

  it('checkpoint READ error (migration unapplied) → degrades to full genesis verify (fail-closed)', async () => {
    const { dbRows } = buildDbChain(4);
    const { client, calls } = makeClient({
      dbRows,
      checkpointError: { message: 'column compliance_audit_chain_head.checkpoint_seq does not exist' },
    });
    await expect(assertChainHealthyForPublish(client, WS)).resolves.toBeUndefined();
    expect(calls.fullLoads).toBe(1);
    expect(calls.tailGt).toEqual([]);
  });
});

describe('appendAuditAndTransition — plain audit without HMAC', () => {
  const PIECE = '22222222-2222-2222-2222-222222222222';
  const ACTOR = '33333333-3333-3333-3333-333333333333';

  function clearHmacEnv() {
    delete process.env.COMPLIANCE_AUDIT_HMAC_KEYS;
    delete process.env.COMPLIANCE_AUDIT_HMAC_KEY;
    delete process.env.COMPLIANCE_AUDIT_HMAC_KEY_VERSION;
  }

  it('completes the transition and writes an unsigned audit row when HMAC env is unset', async () => {
    clearHmacEnv();
    const rpc = vi.fn(async () => ({
      data: { seq: 7, entry_hash: 'plain-entry', piece_version: 4 },
      error: null,
    }));
    const { client } = makeClient({ dbRows: [] });
    (client as { rpc: typeof rpc }).rpc = rpc;

    const result = await appendAuditAndTransition(client, {
      clientWorkspaceId: WS,
      compliancePieceId: PIECE,
      expectedVersion: 3,
      newStatus: 'rejected',
      action: 'reject',
      decision: 'off-brief',
      actorId: ACTOR,
      actorEmail: 'approver@a47.ai',
      detail: { reason: 'off-brief' },
    });

    expect(result).toEqual({
      seq: 7,
      entryHash: 'plain-entry',
      approvalId: null,
      pieceVersion: 4,
      alreadyApproved: false,
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0]).toBe('append_compliance_audit_and_transition');
    const args = rpc.mock.calls[0][1] as Record<string, unknown>;
    expect(args.p_payload_hmac).toBe(UNSIGNED_PAYLOAD_HMAC);
    expect(args.p_hmac_key_version).toBe(UNSIGNED_HMAC_KEY_VERSION);
    expect(args.p_action).toBe('reject');
    expect(args.p_decision).toBe('off-brief');
    expect(args.p_actor_id).toBe(ACTOR);
    const content = args.p_content as Record<string, unknown>;
    expect(content.action).toBe('reject');
    expect(content.actorId).toBe(ACTOR);
    expect(content.actorEmail).toBe('approver@a47.ai');
    expect(content.decision).toBe('off-brief');
    expect(content.detail).toEqual({ reason: 'off-brief' });
    expect(typeof args.p_content_canonical).toBe('string');
    expect(String(args.p_content_canonical)).toContain('approver@a47.ai');
  });

  it('persists retract action + reason + session actor, ignoring any extra detail identity', async () => {
    clearHmacEnv();
    const rpc = vi.fn(async () => ({
      data: { seq: 8, entry_hash: 'retract-entry', piece_version: 5 },
      error: null,
    }));
    const { client } = makeClient({ dbRows: [] });
    (client as { rpc: typeof rpc }).rpc = rpc;

    await appendAuditAndTransition(client, {
      clientWorkspaceId: WS,
      compliancePieceId: PIECE,
      expectedVersion: 4,
      newStatus: 'retracted',
      action: 'retract',
      decision: 'legal hold',
      actorId: ACTOR,
      actorEmail: 'staff@a47.ai',
      detail: { reason: 'legal hold', actorId: 'body-forged-id', actorEmail: 'forged@evil.test' },
    });

    const args = rpc.mock.calls[0][1] as Record<string, unknown>;
    const content = args.p_content as Record<string, unknown>;
    expect(content.action).toBe('retract');
    expect(content.actorId).toBe(ACTOR);
    expect(content.actorEmail).toBe('staff@a47.ai');
    expect(content.decision).toBe('legal hold');
    expect(args.p_actor_id).toBe(ACTOR);
    expect(args.p_payload_hmac).toBe(UNSIGNED_PAYLOAD_HMAC);
  });

  it('assertChainHealthyForPublish is a no-op without HMAC keys (does not fail closed)', async () => {
    clearHmacEnv();
    const { client, calls } = makeClient({ dbRows: [] });
    await expect(assertChainHealthyForPublish(client, WS)).resolves.toBeUndefined();
    expect(calls.fullLoads).toBe(0);
    expect(calls.tailGt).toEqual([]);
  });
});

describe('invalidateWorkspaceCheckpoint — reset on detected break (#266 / adv-02)', () => {
  it('resets checkpoint_seq=0 + entry_hash=null so the publish path degrades to full verify', async () => {
    const { dbRows } = buildDbChain(1);
    const { client, calls } = makeClient({ dbRows });
    const ok = await invalidateWorkspaceCheckpoint(client, WS);
    expect(ok).toBe(true);
    // The anchor cron calls this on a BROKEN chain; resetting the trusted checkpoint forces the
    // next publish to re-walk genesis (re-detecting the break) instead of trusting a stale tip.
    expect(calls.updates).toContainEqual({ checkpoint_seq: 0, checkpoint_entry_hash: null });
  });
});
