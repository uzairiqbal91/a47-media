/**
 * ENG-171 U7 — the operator override for a completed adverse claim-check verdict.
 *
 * WHAT THIS BUYS AND WHY IT IS SAFE (KTD2)
 * ----------------------------------------
 * The claim check today is a hard stop. ENG-135 measured it refusing ~half of factual pieces
 * written from their own evidence, and ENG-170 proved the residual is not a corpus gap — it is the
 * judge's bar on analytical prose. Rather than reduce detection sensitivity (KTD1 forbids that
 * outright), a completed adverse verdict becomes an operator CONFIRMATION: the reason is shown, and
 * a human may publish anyway. Nothing publishes without a person choosing to, and every choice is
 * recorded.
 *
 * THE THREE PROPERTIES THAT MAKE IT AN ACKNOWLEDGEMENT RATHER THAN A BYPASS
 * ------------------------------------------------------------------------
 *   1. TWO-PART (KTD7, R7). The payload is `{ acknowledged: true, output_id, body_hash }` — a
 *      confirmation flag PLUS the specific artifact it applies to, mirroring the Definitive-promotion
 *      route's `{ confirmed, target_version_id }`. A bare boolean would let any caller set a standing
 *      "always publish" flag and silently retire the gate — the same class of bypass the ENG-90
 *      review caught with the client-forgeable `created_at`.
 *   2. BODY-BOUND (R7). `body_hash` is over BOTH the output id and the exact judged text, so an
 *      acknowledgement issued for one piece can never validate for another (even a byte-identical
 *      one), and an operator who approved text A cannot publish text B — the approval-void class the
 *      PR #422 review found. The server recomputes the hash from the body it is about to publish and
 *      NEVER trusts a hash from the request.
 *   3. JUDGE-FAILURE IS NOT OVERRIDABLE (KTD8, R8). `checkClaims` distinguishes "the judge ran and
 *      said no" from "the judge never answered". Only the first is overridable. Offering "publish
 *      anyway?" on an outage would invite an operator to wave through a piece nothing has judged —
 *      which is exactly what fail-closed exists to prevent.
 *
 * AND ONE MORE, WHICH IS NOT ABOUT FORGERY:
 *   4. Only a HUMAN-INITIATED request may carry an acknowledgement. The agent tool has nobody at the
 *      keyboard mid-run; an adverse verdict returns to it as a refusal it must surface, never as
 *      something it may acknowledge on its own behalf.
 *
 * Plan: docs/plans/2026-07-25-005-fix-eng171-claim-check-calibration-plan.md (U7, R5–R8, KTD2/3/7/8).
 */

import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { writeAuditLog } from '@/lib/clients/audit-log'

/**
 * Bind an acknowledgement to ONE piece and ONE body.
 *
 * The output id is inside the digest, not merely alongside it: two pieces can legitimately carry
 * byte-identical bodies (a re-run of the same topic, a duplicated draft), and a body-only hash would
 * let an acknowledgement for one validate for the other. Hashing the pair makes cross-piece replay
 * impossible by construction rather than by a separate equality check someone can forget to write.
 *
 * The digest is over the EXACT judged text — the same string handed to `checkClaims`, not the text
 * after any downstream decoration (the WordPress route appends a source footnote AFTER the check).
 * What the operator is acknowledging is a verdict on the judged body; if that body changes between
 * the refusal and the confirmation, the hash stops matching and the piece is re-judged, which is the
 * behavior we want.
 */
export function claimCheckBodyHash(outputId: string, judgedBody: string): string {
  return createHash('sha256').update(`${outputId}\n${judgedBody}`, 'utf8').digest('hex')
}

export interface ClaimCheckAcknowledgement {
  acknowledged: true
  output_id: string
  body_hash: string
}

export type AcknowledgementCheck =
  | { present: false }
  | { present: true; valid: true; ack: ClaimCheckAcknowledgement }
  | { present: true; valid: false; error: string }

/**
 * Parse and validate an acknowledgement out of an arbitrary request payload.
 *
 * `present` and `valid` are separate on purpose. "Absent" must behave exactly like today (the
 * refusal stands); "present but malformed" must be a LOUD rejection rather than a silent fall back
 * to the refusal, because a client that thinks it sent a valid acknowledgement and got the generic
 * block would retry forever without ever learning why.
 *
 * Every field is re-validated by type — nothing here trusts the request's shape.
 */
export function parseAcknowledgement(payload: unknown, expectedOutputId: string): AcknowledgementCheck {
  if (payload == null || typeof payload !== 'object') return { present: false }
  const raw = (payload as Record<string, unknown>).claim_check_override
  if (raw == null) return { present: false }
  if (typeof raw !== 'object') {
    return { present: true, valid: false, error: 'claim_check_override must be an object' }
  }

  const o = raw as Record<string, unknown>
  // A bare `acknowledged: true` is the standing-bypass shape KTD7 exists to refuse. It is rejected
  // for MISSING FIELDS, not for a hash mismatch — the two are different errors and a caller
  // debugging one should not be told the other.
  if (o.acknowledged !== true) {
    return { present: true, valid: false, error: 'claim_check_override.acknowledged must be exactly true' }
  }
  if (typeof o.output_id !== 'string' || o.output_id.length === 0) {
    return { present: true, valid: false, error: 'claim_check_override.output_id is required' }
  }
  if (typeof o.body_hash !== 'string' || !/^[a-f0-9]{64}$/.test(o.body_hash)) {
    return {
      present: true,
      valid: false,
      error: 'claim_check_override.body_hash is required (sha256 hex of the acknowledged body)',
    }
  }
  if (o.output_id !== expectedOutputId) {
    // A replay against a different piece. Caught here as well as by the hash, because naming the
    // wrong piece deserves its own message.
    return {
      present: true,
      valid: false,
      error: 'claim_check_override.output_id does not name the piece being published',
    }
  }

  return {
    present: true,
    valid: true,
    ack: { acknowledged: true, output_id: o.output_id, body_hash: o.body_hash },
  }
}

export interface OverrideDecision {
  /** True → the caller may proceed with the publish, having recorded the override. */
  allowed: boolean
  /** The refusal to return when `allowed` is false. */
  error?: string
  /** HTTP status for the refusal (422 for a standing block, 400 for a malformed acknowledgement). */
  status?: number
}

export interface ResolveOverrideArgs {
  /** The claim-check outcome. An `ok` result must never reach this function. */
  claim: { ok: boolean; reason?: string; overridable?: boolean }
  /** The request payload the acknowledgement may be carried on. */
  payload: unknown
  /** The piece being published. */
  outputId: string
  /** The EXACT body that was judged — the hash is recomputed from this, never taken from the request. */
  judgedBody: string
  /** The workspace the audit row is written against. NOT NULL in the table; absent → fail closed. */
  workspaceId: string | null | undefined
  /** The resolved actor. Never a service identity — the audit row must name a person. */
  actorUserId: string
  /** Service client for the audit write. */
  client: SupabaseClient
  /** Judge verdict + score, for the audit row. */
  verdict?: string
  score?: number
}

/**
 * Decide whether an adverse claim check may be overridden, and record it when it may.
 *
 * The order of the guards is the security property, not a style choice:
 *   1. NOT overridable (judge failure) → refuse, WHATEVER the payload says. A malformed-payload
 *      message here would tell an attacker which refusals are overridable.
 *   2. No acknowledgement → the ordinary refusal, unchanged from today.
 *   3. Malformed acknowledgement → 400, distinguishable from a standing block.
 *   4. Hash mismatch → refuse. Recomputed server-side from `judgedBody`.
 *   5. No workspace to record against → refuse. The Execution note is explicit: fail the override
 *      CLOSED rather than skip the record. An unrecorded override is indistinguishable from a gate
 *      that was never there.
 *   6. Audit write failed → refuse. Same reason. This is the one place in the codebase where an
 *      audit failure must block the primary action rather than log and continue, because here the
 *      audit row IS the control.
 */
export async function resolveClaimCheckOverride(args: ResolveOverrideArgs): Promise<OverrideDecision> {
  const standingRefusal = args.claim.reason ?? 'the piece failed the publish-time claim check'

  // (1) A judgement that never completed is not something a human may wave through (KTD8/R8).
  if (!args.claim.overridable) {
    return { allowed: false, error: standingRefusal, status: 422 }
  }

  const parsed = parseAcknowledgement(args.payload, args.outputId)
  // (2) No acknowledgement offered — today's behavior exactly.
  if (!parsed.present) return { allowed: false, error: standingRefusal, status: 422 }
  // (3) Present but malformed — a distinguishable 400, so a client can fix its payload.
  if (!parsed.valid) return { allowed: false, error: parsed.error, status: 400 }

  // (4) The hash is recomputed from the body the server is about to publish. An acknowledgement of
  // stale text cannot approve new text.
  const expected = claimCheckBodyHash(args.outputId, args.judgedBody)
  if (parsed.ack.body_hash !== expected) {
    return {
      allowed: false,
      error:
        'This confirmation was issued for a different version of this piece. Review the current text and confirm again.',
      status: 409,
    }
  }

  // (5) No workspace → nowhere to record it. Fail CLOSED.
  if (!args.workspaceId) {
    console.error('[claim-check-override] refused — no workspace to record the override against', {
      outputId: args.outputId,
    })
    return {
      allowed: false,
      error: 'This piece cannot be published with an override because the override could not be recorded.',
      status: 422,
    }
  }

  // (6) Record BEFORE proceeding, and refuse if the record did not land.
  const written = await writeAuditLog(args.client, {
    workspaceId: args.workspaceId,
    field: 'claim_check_override',
    oldValue: null,
    // Metadata only — the verdict, the piece, and the hash of the body. Never the body text and
    // never any excerpt, the same discipline the `[claim-check] blocked` log line follows.
    newValue: {
      content_output_id: args.outputId,
      verdict: args.verdict ?? null,
      score: args.score ?? null,
      body_hash: expected,
      reason: standingRefusal,
    },
    changedByUserId: args.actorUserId,
  })
  if (!written.written) {
    return {
      allowed: false,
      error: 'This piece cannot be published with an override because the override could not be recorded.',
      status: 500,
    }
  }

  return { allowed: true }
}
