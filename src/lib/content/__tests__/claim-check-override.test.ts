/**
 * ENG-171 U7 — the override primitive: hashing, acknowledgement parsing, and the decision order.
 *
 * The property these tests defend is that an acknowledgement is an ACKNOWLEDGEMENT, not a bypass:
 * it names one piece and one body, it cannot be issued blind or replayed, it never applies to a
 * judge failure, and it is refused outright if it cannot be recorded.
 *
 * The route-level wiring (all three surfaces) lives in
 * `__tests__/api/claim-check-override-surfaces.test.ts`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const writeAuditLogMock = vi.fn()
vi.mock('@/lib/clients/audit-log', () => ({ writeAuditLog: (...a: unknown[]) => writeAuditLogMock(...a) }))

import {
  claimCheckBodyHash,
  parseAcknowledgement,
  resolveClaimCheckOverride,
} from '@/lib/content/claim-check-override'

const OUTPUT = 'co-1'
const WS = 'ws-1'
const ACTOR = 'user-1'
const BODY = 'The central bank raised its policy rate to 4.25 percent on Tuesday.'
const HASH = claimCheckBodyHash(OUTPUT, BODY)

/** A COMPLETED adverse verdict — the only kind that is overridable (KTD8). */
const ADVERSE = { ok: false, reason: 'this piece makes a claim its sources do not support', overridable: true }
/** A judge that never answered. Fail-closed, and NOT overridable. */
const JUDGE_FAILED = { ok: false, reason: 'the publish-time claim check could not complete', overridable: false }

const client = {} as never

function ack(over: Record<string, unknown> = {}) {
  return { claim_check_override: { acknowledged: true, output_id: OUTPUT, body_hash: HASH, ...over } }
}

function resolve(args: Partial<Parameters<typeof resolveClaimCheckOverride>[0]> = {}) {
  return resolveClaimCheckOverride({
    claim: ADVERSE,
    payload: ack(),
    outputId: OUTPUT,
    judgedBody: BODY,
    workspaceId: WS,
    actorUserId: ACTOR,
    client,
    verdict: 'unsupported',
    score: 2,
    ...args,
  })
}

let errSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  writeAuditLogMock.mockReset()
  writeAuditLogMock.mockResolvedValue({ written: true })
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => errSpy.mockRestore())

describe('claimCheckBodyHash', () => {
  it('binds the hash to BOTH the piece and the body', () => {
    // Two pieces can legitimately carry identical bodies (a re-run of the same topic, a duplicated
    // draft). A body-only hash would let an acknowledgement for one validate for the other.
    expect(claimCheckBodyHash('co-1', BODY)).not.toBe(claimCheckBodyHash('co-2', BODY))
    expect(claimCheckBodyHash(OUTPUT, BODY)).not.toBe(claimCheckBodyHash(OUTPUT, BODY + ' '))
  })

  it('is a stable sha256 hex digest', () => {
    expect(HASH).toMatch(/^[a-f0-9]{64}$/)
    expect(claimCheckBodyHash(OUTPUT, BODY)).toBe(HASH)
  })
})

describe('parseAcknowledgement', () => {
  it('reports ABSENT for a payload carrying no acknowledgement', () => {
    expect(parseAcknowledgement({}, OUTPUT)).toEqual({ present: false })
    expect(parseAcknowledgement(null, OUTPUT)).toEqual({ present: false })
    expect(parseAcknowledgement({ platforms: ['x'] }, OUTPUT)).toEqual({ present: false })
  })

  it('REJECTS a bare `acknowledged: true` with no piece and no hash', () => {
    // This is the standing-bypass shape KTD7 exists to refuse: a boolean any caller could set
    // permanently, silently retiring the gate.
    const r = parseAcknowledgement({ claim_check_override: { acknowledged: true } }, OUTPUT)
    expect(r).toMatchObject({ present: true, valid: false })
    expect((r as { error: string }).error).toMatch(/output_id is required/)
  })

  it('REJECTS a missing or malformed hash', () => {
    expect(parseAcknowledgement(ack({ body_hash: undefined }), OUTPUT)).toMatchObject({ valid: false })
    expect(parseAcknowledgement(ack({ body_hash: 'not-a-hash' }), OUTPUT)).toMatchObject({ valid: false })
    expect(parseAcknowledgement(ack({ body_hash: HASH.toUpperCase() }), OUTPUT)).toMatchObject({ valid: false })
  })

  it('REJECTS `acknowledged` values that are merely truthy', () => {
    for (const v of ['true', 1, {}, []]) {
      expect(parseAcknowledgement(ack({ acknowledged: v }), OUTPUT)).toMatchObject({ valid: false })
    }
  })

  it('REJECTS an acknowledgement naming a different piece', () => {
    const r = parseAcknowledgement(ack({ output_id: 'co-other' }), OUTPUT)
    expect((r as { error: string }).error).toMatch(/does not name the piece being published/)
  })

  it('accepts a well-formed acknowledgement', () => {
    expect(parseAcknowledgement(ack(), OUTPUT)).toMatchObject({
      present: true,
      valid: true,
      ack: { acknowledged: true, output_id: OUTPUT, body_hash: HASH },
    })
  })
})

describe('resolveClaimCheckOverride — the decision order is the security property', () => {
  it('a JUDGE FAILURE is never overridable, however valid the acknowledgement (KTD8/R8)', async () => {
    const d = await resolve({ claim: JUDGE_FAILED })
    expect(d.allowed).toBe(false)
    expect(d.status).toBe(422)
    expect(d.error).toBe(JUDGE_FAILED.reason)
    // And nothing is recorded — there is no verdict to have overridden.
    expect(writeAuditLogMock).not.toHaveBeenCalled()
  })

  it('a judge failure does not leak that its refusal is non-overridable via a payload error', async () => {
    // A malformed-payload message here would tell a caller which refusals are overridable.
    const d = await resolve({ claim: JUDGE_FAILED, payload: { claim_check_override: { acknowledged: true } } })
    expect(d.error).toBe(JUDGE_FAILED.reason)
    expect(d.status).toBe(422)
  })

  it('an ABSENT acknowledgement leaves today’s refusal exactly as it was', async () => {
    const d = await resolve({ payload: { platforms: ['x'] } })
    expect(d).toMatchObject({ allowed: false, status: 422, error: ADVERSE.reason })
    expect(writeAuditLogMock).not.toHaveBeenCalled()
  })

  it('a MALFORMED acknowledgement is a distinguishable 400, not the generic block', async () => {
    const d = await resolve({ payload: { claim_check_override: { acknowledged: true } } })
    expect(d.allowed).toBe(false)
    expect(d.status).toBe(400)
    expect(d.error).toMatch(/output_id is required/)
  })

  it('REJECTS an acknowledgement whose hash does not match the body being published', async () => {
    // The operator approved text A; the server is about to publish text B. This is the approval-void
    // class the PR #422 review found.
    const d = await resolve({ judgedBody: BODY + ' An extra sentence was added after you confirmed.' })
    expect(d.allowed).toBe(false)
    expect(d.status).toBe(409)
    expect(writeAuditLogMock).not.toHaveBeenCalled()
  })

  it('REJECTS an acknowledgement replayed against a DIFFERENT piece', async () => {
    // Same body, different piece — refused by the id check AND, were that removed, by the hash.
    const d = await resolve({ outputId: 'co-2', judgedBody: BODY })
    expect(d.allowed).toBe(false)
    expect(writeAuditLogMock).not.toHaveBeenCalled()
  })

  it('a hash the CALLER supplies is never trusted — it is recomputed from the judged body', async () => {
    // The payload claims a hash for a body the server is not publishing. Even though the payload is
    // internally consistent, it does not match what is about to ship.
    const forged = claimCheckBodyHash(OUTPUT, 'a completely different article')
    const d = await resolve({ payload: ack({ body_hash: forged }) })
    expect(d.allowed).toBe(false)
    expect(d.status).toBe(409)
  })

  it('ALLOWS a valid acknowledgement and records exactly one audit row', async () => {
    const d = await resolve()
    expect(d.allowed).toBe(true)
    expect(writeAuditLogMock).toHaveBeenCalledTimes(1)
    const [, params] = writeAuditLogMock.mock.calls[0]
    expect(params).toMatchObject({
      workspaceId: WS,
      field: 'claim_check_override',
      changedByUserId: ACTOR,
    })
    expect(params.newValue).toMatchObject({
      content_output_id: OUTPUT,
      verdict: 'unsupported',
      score: 2,
      body_hash: HASH,
    })
  })

  it('the audit row carries NO body or excerpt text — metadata only', async () => {
    await resolve()
    const serialized = JSON.stringify(writeAuditLogMock.mock.calls[0][1])
    expect(serialized).not.toContain('central bank')
    expect(serialized).not.toContain(BODY)
  })

  it('REFUSES when there is no workspace to record the override against (fail CLOSED)', async () => {
    // The Execution note is explicit: fail the override closed rather than skip the record. An
    // unrecorded override is indistinguishable from a gate that was never there.
    for (const workspaceId of [null, undefined, '']) {
      writeAuditLogMock.mockClear()
      const d = await resolve({ workspaceId })
      expect(d.allowed).toBe(false)
      expect(writeAuditLogMock).not.toHaveBeenCalled()
    }
  })

  it('REFUSES when the audit write itself fails — the record IS the control', async () => {
    // The one place in this codebase where an audit failure must BLOCK rather than log and continue.
    writeAuditLogMock.mockResolvedValue({ written: false, error: 'check constraint violated' })
    const d = await resolve()
    expect(d.allowed).toBe(false)
    expect(d.status).toBe(500)
  })

  it('an unapplied CHECK-widening migration therefore disables the override rather than opening it', async () => {
    // Deploy-order safety: code before migration → the insert is rejected → the override refuses.
    writeAuditLogMock.mockResolvedValue({
      written: false,
      error: 'new row for relation "client_workspace_audit_log" violates check constraint',
    })
    expect((await resolve()).allowed).toBe(false)
  })

  it('records BEFORE allowing — an override that publishes without a record is impossible', async () => {
    const order: string[] = []
    writeAuditLogMock.mockImplementation(async () => {
      order.push('audit')
      return { written: true }
    })
    const d = await resolve()
    order.push('allowed')
    expect(d.allowed).toBe(true)
    expect(order).toEqual(['audit', 'allowed'])
  })
})
