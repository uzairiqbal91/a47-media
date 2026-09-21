/**
 * Compliance audit chain — optional HMAC + chain verification (U2 / KTD3, R6, R7).
 *
 * Product model (2026-09): gate transitions persist a plain audit row (actor, action, reason,
 * timestamp). HMAC signing is optional. Missing COMPLIANCE_AUDIT_HMAC_* must not fail a
 * submit / approve / reject / retract / publish. When keys are present, the app still computes
 * `payload_hmac = HMAC_SHA256(key, canonical(content))` and the DB derives
 * `entry_hash = sha256(prev_hash || seq || payload_hmac)`. When keys are absent, append uses
 * UNSIGNED sentinels so the existing NOT NULL RPC/columns keep working without a migration.
 */

import { createHmac, createHash, timingSafeEqual } from 'node:crypto';

/** Bump when the canonical signed-content shape changes; old rows verify against their own tag. */
export const HMAC_SCHEMA_VERSION = 1;

/** Sentinel for the genesis link (seq 0). Real seq starts at 1. */
export const GENESIS_SEQ = 0;

/** Stored when HMAC keys are unset so the existing RPC can still INSERT (columns stay NOT NULL). */
export const UNSIGNED_PAYLOAD_HMAC = 'unsigned';
export const UNSIGNED_HMAC_KEY_VERSION = 0;

/**
 * The content of one audit entry. When HMAC keys are configured this object is what is signed.
 * `actorId` / `actorEmail` are resolved server-side from auth.getUser() and never from a request body.
 */
export interface AuditEntryContent {
  hmacSchemaVersion: number;
  clientWorkspaceId: string;
  compliancePieceId: string | null;
  action: string; // gate transition: 'submit' | 'approve' | 'reject' | 'edit_void' | 'publish' | 'retract' | ...
  decision: string | null; // 'approved' | 'rejected' | reason text | null
  actorId: string; // server-resolved auth uid — the legally-attributable actor
  /** Session email when the route had one. Optional on historical rows. */
  actorEmail?: string | null;
  rulesetSnapshotId: string | null;
  renderedOutputHash: string | null;
  /** Free-form context (prompts, model versions, channel outcomes, reason). Must be JSON-stable. */
  detail: Record<string, unknown>;
}

export interface AuditKey {
  version: number;
  /** raw key material (utf8 or hex string from env) */
  key: string;
}

export class AuditKeyNotConfiguredError extends Error {
  constructor(message = 'Compliance audit HMAC key is not configured') {
    super(message);
    this.name = 'AuditKeyNotConfiguredError';
  }
}

/**
 * Load the key set from env. Key-version-aware (R6): old keys are retained for the full
 * retention window so historical rows still verify after rotation.
 *
 *   COMPLIANCE_AUDIT_HMAC_KEYS         JSON map { "1": "<hex-or-utf8>", "2": "..." }  (preferred)
 *   COMPLIANCE_AUDIT_HMAC_KEY_VERSION  current version to sign new rows with (default: max key)
 *   COMPLIANCE_AUDIT_HMAC_KEY          single-key fallback, treated as version 1
 *
 * The key's trust domain MUST be distinct from SUPABASE_SERVICE_ROLE_KEY, CRON_SECRET, and
 * the WORM bucket credentials — co-locating them in one Vercel env collapses the boundary (KTD3).
 */
export function loadAuditKeys(): { keys: Map<number, string>; currentVersion: number } | null {
  const keys = new Map<number, string>();

  const mapRaw = process.env.COMPLIANCE_AUDIT_HMAC_KEYS;
  if (mapRaw) {
    try {
      const parsed = JSON.parse(mapRaw) as Record<string, string>;
      for (const [v, k] of Object.entries(parsed)) {
        const version = Number(v);
        if (Number.isInteger(version) && typeof k === 'string' && k.length > 0) {
          keys.set(version, k);
        }
      }
    } catch {
      // fall through to single-key fallback
    }
  }

  const single = process.env.COMPLIANCE_AUDIT_HMAC_KEY;
  if (single && single.length > 0 && !keys.has(1)) {
    keys.set(1, single);
  }

  if (keys.size === 0) return null;

  const envVersion = Number(process.env.COMPLIANCE_AUDIT_HMAC_KEY_VERSION);
  const currentVersion =
    Number.isInteger(envVersion) && keys.has(envVersion)
      ? envVersion
      : Math.max(...Array.from(keys.keys()));

  return { keys, currentVersion };
}

/** True when at least one HMAC key is present. Signing is optional; transitions must not require this. */
export function isAuditKeyConfigured(): boolean {
  return loadAuditKeys() !== null;
}

/**
 * Canonical payload for the append RPC. Signs when keys exist; otherwise writes unsigned sentinels
 * so the existing NOT NULL HMAC columns / RPC still accept the row.
 */
export function prepareAuditPayload(content: AuditEntryContent): {
  hmac: string;
  keyVersion: number;
  canonical: string;
} {
  if (!isAuditKeyConfigured()) {
    return {
      hmac: UNSIGNED_PAYLOAD_HMAC,
      keyVersion: UNSIGNED_HMAC_KEY_VERSION,
      canonical: canonicalize(content),
    };
  }
  return computePayloadHmac(content);
}

function requireKey(version: number): string {
  const set = loadAuditKeys();
  if (!set) throw new AuditKeyNotConfiguredError();
  const key = set.keys.get(version);
  if (!key) throw new AuditKeyNotConfiguredError(`No audit HMAC key for version ${version}`);
  return key;
}

/**
 * Deterministic, key-sorted canonical JSON. Stable across runs/processes so the HMAC is
 * reproducible at verify time. Reject non-finite numbers (JSON would emit null and silently
 * change the signed bytes).
 */
export function canonicalize(value: unknown): string {
  return JSON.stringify(sortDeep(value));
}

function sortDeep(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error('Cannot canonicalize a non-finite number in an audit entry');
    }
    return value;
  }
  if (Array.isArray(value)) return value.map(sortDeep);
  const obj = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(obj).sort()) out[k] = sortDeep(obj[k]);
  return out;
}

/** sha256 hex of a string or buffer — used for rendered-artifact hashing (R3) and the DB-mirrored linkage. */
export function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

/**
 * HMAC over the canonical signed content. Returns hex + the key version used + the EXACT
 * canonical string that was signed. The caller MUST persist `canonical` verbatim and verify
 * against those bytes — re-canonicalizing the jsonb-roundtripped content is unsafe because
 * Postgres numeric/jsonb normalization can diverge from JS Number stringification.
 */
export function computePayloadHmac(
  content: AuditEntryContent,
  keyVersion?: number,
): { hmac: string; keyVersion: number; canonical: string } {
  const set = loadAuditKeys();
  if (!set) throw new AuditKeyNotConfiguredError();
  const version = keyVersion ?? set.currentVersion;
  const key = set.keys.get(version);
  if (!key) throw new AuditKeyNotConfiguredError(`No audit HMAC key for version ${version}`);
  const canonical = canonicalize(content);
  const hmac = createHmac('sha256', key).update(canonical).digest('hex');
  return { hmac, keyVersion: version, canonical };
}

/**
 * Timing-safe verify of a stored payload HMAC against the EXACT stored canonical string
 * (compliance_audit_log.content_canonical). Never pass a re-canonicalized object here.
 */
export function verifyPayloadHmac(canonical: string, storedHmac: string, keyVersion: number): boolean {
  const key = requireKey(keyVersion);
  const expected = createHmac('sha256', key).update(canonical).digest('hex');
  return timingSafeHexEqual(expected, storedHmac);
}

/**
 * DB-mirrored chain linkage. MUST byte-match the RPC's core sha256():
 *   encode(sha256( convert_to(prev_hash || seq::text || payload_hmac, 'UTF8') ), 'hex')
 */
export function computeEntryHash(prevHash: string, seq: number, payloadHmac: string): string {
  return sha256Hex(`${prevHash}${seq}${payloadHmac}`);
}

/**
 * Genesis prev_hash for a workspace's first append. KEY-INDEPENDENT by design: the genesis
 * only needs to be deterministic + workspace-bound, so it can be recomputed at verify time
 * regardless of the current key version (keying it created a rotation hazard — verify would
 * recompute with the new key and mismatch every pre-rotation chain at seq=1). Tamper-evidence
 * at seq=1 comes from THAT row's keyed payload_hmac being folded into its entry_hash; a forged
 * fresh genesis is still detected (verify recomputes this exact value, and forged rows still
 * fail their HMAC under the retained keys).
 */
export function computeGenesisPrevHash(clientWorkspaceId: string, workspaceCreatedAtIso: string): string {
  return sha256Hex(`genesis:${clientWorkspaceId}:${workspaceCreatedAtIso}`);
}

/** A persisted audit row, as read back for verification. */
export interface AuditChainRow {
  seq: number;
  prevHash: string;
  entryHash: string;
  payloadHmac: string;
  hmacKeyVersion: number;
  /** the EXACT canonical string the HMAC covers (compliance_audit_log.content_canonical) */
  canonical: string;
  /** the structured content (jsonb), for the schema-version sanity check + display */
  content: AuditEntryContent;
}

export interface ChainVerifyResult {
  ok: boolean;
  rowsChecked: number;
  brokenAtSeq?: number;
  reason?: string;
}

/**
 * Verify a full per-workspace chain (rows in ascending seq order). Checks, for each row:
 *   1. payload_hmac recomputes under its key version (content tamper-evidence — needs the key);
 *   2. entry_hash recomputes from (prev_hash, seq, payload_hmac) (linkage/seq integrity);
 *   3. prev_hash links to the previous row's entry_hash (the genesis prev_hash for the first row);
 *   4. seq is strictly +1 monotonic (detects a dropped/duplicated row → table loss).
 */
export function verifyChain(
  rows: AuditChainRow[],
  expectedGenesisPrevHash: string,
): ChainVerifyResult {
  let expectedPrev = expectedGenesisPrevHash;
  let expectedSeq = 1;

  for (const row of rows) {
    if (row.seq !== expectedSeq) {
      return {
        ok: false,
        rowsChecked: expectedSeq - 1,
        brokenAtSeq: row.seq,
        reason: `seq gap: expected ${expectedSeq}, got ${row.seq} (possible dropped/duplicated row)`,
      };
    }
    if (row.content.hmacSchemaVersion !== HMAC_SCHEMA_VERSION) {
      // Not necessarily a failure across migrations, but flag mismatched tags loudly.
      if (typeof row.content.hmacSchemaVersion !== 'number') {
        return { ok: false, rowsChecked: row.seq - 1, brokenAtSeq: row.seq, reason: 'missing hmac_schema_version' };
      }
    }
    if (typeof row.canonical !== 'string' || row.canonical.length === 0) {
      return { ok: false, rowsChecked: row.seq - 1, brokenAtSeq: row.seq, reason: 'missing canonical signed content' };
    }
    if (isAuditKeyConfigured() && !verifyPayloadHmac(row.canonical, row.payloadHmac, row.hmacKeyVersion)) {
      return { ok: false, rowsChecked: row.seq - 1, brokenAtSeq: row.seq, reason: 'payload HMAC mismatch (content tampered)' };
    }
    const expectedEntryHash = computeEntryHash(row.prevHash, row.seq, row.payloadHmac);
    if (!timingSafeHexEqual(expectedEntryHash, row.entryHash)) {
      return { ok: false, rowsChecked: row.seq - 1, brokenAtSeq: row.seq, reason: 'entry_hash mismatch (linkage tampered)' };
    }
    if (!timingSafeHexEqual(row.prevHash, expectedPrev)) {
      return { ok: false, rowsChecked: row.seq - 1, brokenAtSeq: row.seq, reason: 'prev_hash does not link to prior entry (chain fork/break)' };
    }
    expectedPrev = row.entryHash;
    expectedSeq += 1;
  }

  return { ok: true, rowsChecked: rows.length };
}

/**
 * Verify a CONTIGUOUS TAIL of a per-workspace chain (U4 / #265, #266) — rows in ascending seq
 * order, ALL with `seq > trustedSeq`, linking back to a trusted checkpoint `{trustedSeq, trustedHash}`.
 *
 * Same per-row checks as verifyChain (HMAC, entry_hash linkage, prev_hash linkage, +1 monotonic seq)
 * but seeded at the checkpoint instead of genesis: the first row must be seq `trustedSeq+1` and its
 * prev_hash must equal `trustedHash`. Use this for the hot path (publish) + the anchor's incremental
 * advance; it does O(N − trustedSeq) work, not O(N).
 *
 * IMPORTANT (fail-closed): this trusts everything at or below `trustedSeq`. A tamper BELOW the
 * checkpoint is invisible here — only the full-genesis verifyChain (run by the anchor cron / cold
 * audit path) catches it. The checkpoint MUST only ever be advanced after a clean FULL verify.
 */
export function verifyChainFrom(
  rows: AuditChainRow[],
  trustedSeq: number,
  trustedHash: string,
): ChainVerifyResult {
  let expectedPrev = trustedHash;
  let expectedSeq = trustedSeq + 1;

  for (const row of rows) {
    if (row.seq !== expectedSeq) {
      return {
        ok: false,
        rowsChecked: expectedSeq - (trustedSeq + 1),
        brokenAtSeq: row.seq,
        reason: `seq gap: expected ${expectedSeq}, got ${row.seq} (possible dropped/duplicated row past checkpoint ${trustedSeq})`,
      };
    }
    if (typeof row.content.hmacSchemaVersion !== 'number') {
      return { ok: false, rowsChecked: row.seq - (trustedSeq + 1), brokenAtSeq: row.seq, reason: 'missing hmac_schema_version' };
    }
    if (typeof row.canonical !== 'string' || row.canonical.length === 0) {
      return { ok: false, rowsChecked: row.seq - (trustedSeq + 1), brokenAtSeq: row.seq, reason: 'missing canonical signed content' };
    }
    if (isAuditKeyConfigured() && !verifyPayloadHmac(row.canonical, row.payloadHmac, row.hmacKeyVersion)) {
      return { ok: false, rowsChecked: row.seq - (trustedSeq + 1), brokenAtSeq: row.seq, reason: 'payload HMAC mismatch (content tampered)' };
    }
    const expectedEntryHash = computeEntryHash(row.prevHash, row.seq, row.payloadHmac);
    if (!timingSafeHexEqual(expectedEntryHash, row.entryHash)) {
      return { ok: false, rowsChecked: row.seq - (trustedSeq + 1), brokenAtSeq: row.seq, reason: 'entry_hash mismatch (linkage tampered)' };
    }
    if (!timingSafeHexEqual(row.prevHash, expectedPrev)) {
      return {
        ok: false,
        rowsChecked: row.seq - (trustedSeq + 1),
        brokenAtSeq: row.seq,
        reason:
          row.seq === trustedSeq + 1
            ? 'prev_hash does not link to the trusted checkpoint (tail fork/break)'
            : 'prev_hash does not link to prior entry (chain fork/break)',
      };
    }
    expectedPrev = row.entryHash;
    expectedSeq += 1;
  }

  return { ok: true, rowsChecked: rows.length };
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}
