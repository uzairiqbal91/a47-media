/**
 * The effect ledger's idempotency key is TEXT; `deduct_credits(p_dedupe_id uuid)` is not.
 *
 * `deriveProviderIdempotencyKey` returns `a47-effect-<64 hex>`, which Postgres refuses to cast:
 * `invalid input syntax for type uuid`. Every metered inspection tool passed that key straight into
 * the uuid parameter, so read_image_url / watch_video / read_attachment could not charge AT ALL once
 * they ran through the durable handler — and the RPC error was never logged, so the only symptom was
 * the agent apologising in chat. Production's last successful `read_image_url` charge is dated
 * 2026-07-26, days after the ledger shipped on 2026-07-22.
 *
 * These assert the two properties that matter: the output PARSES as a uuid, and it is DETERMINISTIC
 * (a replayed effect must reach the same dedupe id, or the guard stops guarding and a retry
 * double-charges the operator).
 */
import { describe, it, expect } from 'vitest'
import {
  dedupeUuidFromIdempotencyKey,
  deriveProviderIdempotencyKey,
} from '../canonical-effect-args'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const realKey = deriveProviderIdempotencyKey({
  taskId: '134fa2c1-bc61-49bb-b699-8045a141fc22',
  toolCallId: 'toolu_bdrk_0189pAKbYpN4WutHcGCR4hZ8',
  toolVersion: 1,
  canonicalArgsHash: 'a'.repeat(64),
})

describe('dedupeUuidFromIdempotencyKey', () => {
  it('the REAL ledger key is not a uuid — this is the bug, stated as a fact', () => {
    expect(realKey).toMatch(/^a47-effect-[0-9a-f]{64}$/)
    expect(realKey).not.toMatch(UUID)
  })

  it('converts that key into something Postgres can accept as a uuid', () => {
    expect(dedupeUuidFromIdempotencyKey(realKey)).toMatch(UUID)
  })

  it('is DETERMINISTIC — a replayed effect must dedupe against its own earlier charge', () => {
    expect(dedupeUuidFromIdempotencyKey(realKey)).toBe(dedupeUuidFromIdempotencyKey(realKey))
  })

  it('distinct effects get distinct uuids, so one charge cannot mask another', () => {
    const other = deriveProviderIdempotencyKey({
      taskId: '134fa2c1-bc61-49bb-b699-8045a141fc22',
      toolCallId: 'toolu_DIFFERENT',
      toolVersion: 1,
      canonicalArgsHash: 'a'.repeat(64),
    })
    expect(dedupeUuidFromIdempotencyKey(other)).not.toBe(dedupeUuidFromIdempotencyKey(realKey))
  })

  it('passes an existing uuid through untouched — the non-durable path was never broken', () => {
    const already = '3f9c8a11-2b3c-4d5e-8f01-223344556677'
    expect(dedupeUuidFromIdempotencyKey(already)).toBe(already)
    expect(dedupeUuidFromIdempotencyKey(already.toUpperCase())).toBe(already)
  })

  it('stamps a well-formed version and variant, not 32 arbitrary hex characters', () => {
    const uuid = dedupeUuidFromIdempotencyKey(realKey)
    expect(uuid[14]).toBe('8')
    expect(['8', '9', 'a', 'b']).toContain(uuid[19])
  })
})
