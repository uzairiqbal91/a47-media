import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type AuditChainRow,
  type AuditEntryContent,
  HMAC_SCHEMA_VERSION,
  UNSIGNED_HMAC_KEY_VERSION,
  UNSIGNED_PAYLOAD_HMAC,
  canonicalize,
  prepareAuditPayload,
  computeEntryHash,
  computeGenesisPrevHash,
  computePayloadHmac,
  isAuditKeyConfigured,
  loadAuditKeys,
  sha256Hex,
  verifyChain,
  verifyChainFrom,
  verifyPayloadHmac,
} from '@/lib/compliance/audit-chain';

const WS = '11111111-1111-1111-1111-111111111111';
const WS_CREATED = '2026-06-01T00:00:00.000Z';

const ENV_KEYS = ['COMPLIANCE_AUDIT_HMAC_KEYS', 'COMPLIANCE_AUDIT_HMAC_KEY', 'COMPLIANCE_AUDIT_HMAC_KEY_VERSION'] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  // Two key versions to exercise rotation: new rows sign with v2, old rows verify under v1.
  process.env.COMPLIANCE_AUDIT_HMAC_KEYS = JSON.stringify({ '1': 'key-material-v1', '2': 'key-material-v2' });
  process.env.COMPLIANCE_AUDIT_HMAC_KEY_VERSION = '2';
  delete process.env.COMPLIANCE_AUDIT_HMAC_KEY;
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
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

/** Simulate the DB append RPC: derive seq/prev_hash, store app-computed payload_hmac, compute entry_hash. */
function buildChain(n: number, keyVersion?: number): { rows: AuditChainRow[]; genesisPrev: string } {
  const genesisPrev = computeGenesisPrevHash(WS, WS_CREATED);
  const rows: AuditChainRow[] = [];
  let prev = genesisPrev;
  for (let seq = 1; seq <= n; seq++) {
    const c = content(seq);
    const { hmac, keyVersion: usedVersion, canonical } = computePayloadHmac(c, keyVersion);
    const entryHash = computeEntryHash(prev, seq, hmac);
    rows.push({ seq, prevHash: prev, entryHash, payloadHmac: hmac, hmacKeyVersion: usedVersion, canonical, content: c });
    prev = entryHash;
  }
  return { rows, genesisPrev };
}

describe('audit-chain HMAC', () => {
  it('FAILS verification when the signed content is tampered (test-first invariant)', () => {
    const c = content(1);
    const { hmac, keyVersion, canonical } = computePayloadHmac(c);
    expect(verifyPayloadHmac(canonical, hmac, keyVersion)).toBe(true);

    const tamperedCanonical = canonicalize({ ...c, decision: 'rejected' });
    expect(verifyPayloadHmac(tamperedCanonical, hmac, keyVersion)).toBe(false);
  });

  it('canonicalize is key-order independent', () => {
    const a = canonicalize({ b: 1, a: { d: 4, c: 3 } });
    const b = canonicalize({ a: { c: 3, d: 4 }, b: 1 });
    expect(a).toBe(b);
  });

  it('rejects non-finite numbers in the signed payload', () => {
    expect(() => computePayloadHmac(content(1, { detail: { x: Infinity } }))).toThrow();
  });

  it('signs new rows with the current key version (2)', () => {
    const { keyVersion } = computePayloadHmac(content(1));
    expect(keyVersion).toBe(2);
  });

  it('verifies a v1-signed row after rotation to v2 (key-version-aware retention)', () => {
    const c = content(1);
    const { hmac, canonical } = computePayloadHmac(c, 1);
    expect(verifyPayloadHmac(canonical, hmac, 1)).toBe(true); // old key retained
    // a v1 hmac must NOT verify under v2
    expect(verifyPayloadHmac(canonical, hmac, 2)).toBe(false);
  });

  it('genesis is key-independent and reproducible', () => {
    const g1 = computeGenesisPrevHash(WS, WS_CREATED);
    process.env.COMPLIANCE_AUDIT_HMAC_KEY_VERSION = '1';
    const g2 = computeGenesisPrevHash(WS, WS_CREATED);
    expect(g1).toBe(g2); // unchanged across key-version changes
  });
});

describe('verifyChain', () => {
  it('accepts a well-formed chain', () => {
    const { rows, genesisPrev } = buildChain(5);
    expect(verifyChain(rows, genesisPrev)).toMatchObject({ ok: true, rowsChecked: 5 });
  });

  it('detects content tampering of a middle row (canonical bytes altered)', () => {
    const { rows, genesisPrev } = buildChain(5);
    rows[2] = { ...rows[2], canonical: canonicalize({ ...rows[2].content, decision: 'rejected' }) };
    const res = verifyChain(rows, genesisPrev);
    expect(res.ok).toBe(false);
    expect(res.brokenAtSeq).toBe(3);
    expect(res.reason).toMatch(/payload HMAC mismatch/);
  });

  it('a chain survives key rotation (genesis key-independent; old key retained)', () => {
    const { rows, genesisPrev } = buildChain(3, 1); // signed under v1
    process.env.COMPLIANCE_AUDIT_HMAC_KEY_VERSION = '2'; // rotate current → v2 (v1 retained)
    expect(verifyChain(rows, genesisPrev)).toMatchObject({ ok: true, rowsChecked: 3 });
  });

  it('detects a dropped row (seq gap → table loss)', () => {
    const { rows, genesisPrev } = buildChain(5);
    const missing = [rows[0], rows[1], rows[3], rows[4]]; // drop seq 3
    const res = verifyChain(missing, genesisPrev);
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/seq gap/);
  });

  it('detects a broken prev_hash linkage', () => {
    const { rows, genesisPrev } = buildChain(3);
    // recompute entry_hash so the row is internally consistent but mis-linked
    const forgedPrev = sha256Hex('forged');
    const forgedEntry = computeEntryHash(forgedPrev, rows[1].seq, rows[1].payloadHmac);
    rows[1] = { ...rows[1], prevHash: forgedPrev, entryHash: forgedEntry };
    const res = verifyChain(rows, genesisPrev);
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/prev_hash does not link|chain fork/);
  });

  it('detects a forged genesis (wrong genesis prev_hash)', () => {
    const { rows } = buildChain(3);
    const res = verifyChain(rows, sha256Hex('not-the-real-genesis'));
    expect(res.ok).toBe(false);
    expect(res.brokenAtSeq).toBe(1);
  });
});

describe('verifyChainFrom — tail verify from a trusted checkpoint (U4)', () => {
  it('accepts an intact tail past checkpoint k linking to its entry_hash', () => {
    const { rows } = buildChain(6);
    const k = 3;
    const tail = rows.slice(k); // seq 4,5,6
    expect(verifyChainFrom(tail, k, rows[k - 1].entryHash)).toMatchObject({ ok: true, rowsChecked: 3 });
  });

  it('an empty tail is a cheap ok', () => {
    const { rows } = buildChain(4);
    expect(verifyChainFrom([], 4, rows[3].entryHash)).toMatchObject({ ok: true, rowsChecked: 0 });
  });

  it('rejects a tail whose first row does not link to the trusted hash', () => {
    const { rows } = buildChain(6);
    const tail = rows.slice(3);
    const res = verifyChainFrom(tail, 3, sha256Hex('wrong-checkpoint'));
    expect(res.ok).toBe(false);
    expect(res.brokenAtSeq).toBe(4);
    expect(res.reason).toMatch(/trusted checkpoint|fork/);
  });

  it('detects content tampering inside the tail', () => {
    const { rows } = buildChain(6);
    const tail = rows.slice(3).map((r) => ({ ...r }));
    tail[1] = { ...tail[1], canonical: canonicalize({ ...tail[1].content, decision: 'rejected' }) }; // seq 5
    const res = verifyChainFrom(tail, 3, rows[2].entryHash);
    expect(res.ok).toBe(false);
    expect(res.brokenAtSeq).toBe(5);
    expect(res.reason).toMatch(/payload HMAC mismatch/);
  });

  it('detects a seq gap (dropped row) inside the tail', () => {
    const { rows } = buildChain(6);
    const tail = [rows[3], rows[5]]; // seq 4 then 6 (drop 5)
    const res = verifyChainFrom(tail, 3, rows[2].entryHash);
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/seq gap/);
  });
});

describe('key configuration', () => {
  it('isAuditKeyConfigured reflects env presence', () => {
    expect(isAuditKeyConfigured()).toBe(true);
    delete process.env.COMPLIANCE_AUDIT_HMAC_KEYS;
    delete process.env.COMPLIANCE_AUDIT_HMAC_KEY;
    expect(isAuditKeyConfigured()).toBe(false);
    expect(loadAuditKeys()).toBeNull();
  });

  it('supports the single-key fallback as version 1', () => {
    delete process.env.COMPLIANCE_AUDIT_HMAC_KEYS;
    delete process.env.COMPLIANCE_AUDIT_HMAC_KEY_VERSION;
    process.env.COMPLIANCE_AUDIT_HMAC_KEY = 'solo-key';
    const set = loadAuditKeys();
    expect(set?.currentVersion).toBe(1);
    expect(set?.keys.get(1)).toBe('solo-key');
  });

  it('prepareAuditPayload writes unsigned sentinels when no HMAC key is set', () => {
    delete process.env.COMPLIANCE_AUDIT_HMAC_KEYS;
    delete process.env.COMPLIANCE_AUDIT_HMAC_KEY;
    const signed = prepareAuditPayload(content(1, { actorEmail: 'kaho@a47.ai', action: 'reject' }));
    expect(signed.hmac).toBe(UNSIGNED_PAYLOAD_HMAC);
    expect(signed.keyVersion).toBe(UNSIGNED_HMAC_KEY_VERSION);
    expect(signed.canonical).toContain('kaho@a47.ai');
    expect(signed.canonical).toContain('reject');
  });
});
