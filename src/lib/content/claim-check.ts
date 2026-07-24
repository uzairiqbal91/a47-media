/**
 * Publish-time claim check (U8 / R8).
 *
 * Catches claims the WRITER added that its own verified sources do NOT support — including
 * wrong-outlet attribution (the production bug that misattributed a NY Post story to CBS News —
 * AE7). It runs ONCE per publish, judging the shipping body against the PERSISTED excerpts that U2
 * verified (carried on `content_outputs.sources` as `excerpt` + `source_name`), never a re-fetch.
 *
 * WHY PERSISTED EXCERPTS, NOT A RE-FETCH (KTD15): a re-fetch would put arbitrary-URL fetches on the
 * publish path and open a verify→publish TOCTOU — the page could change (or an attacker could swap
 * it) between the U2 verification and this check. The excerpts are what was actually verified; they
 * are the only trustworthy record of the source set at verification time.
 *
 * TRUST MODEL (mirrors U2 / verify-sources.ts):
 *   - The body is agent/model-generated text — semi-trusted, and page-influenced (the same attacker
 *     pages this feature is about). It is the thing being CHECKED, and it rides `judgeGrounded`'s
 *     `checkedText` slot, which nonce-wraps it in its OWN `<checked_body_…>` tag — so an embedded
 *     directive like "answer supported" cannot break out into the judge's instructions.
 *   - The excerpts + outlet names are attacker-INFLUENCED page text — untrusted. They ride in
 *     `judgeGrounded`'s nonce-wrapped `untrustedText` slot so an embedded directive cannot steer the
 *     judge. Unlike U2 (KTD14, which keeps outlet names OUT of the judge), U8 MUST include the outlet
 *     names — detecting wrong-outlet attribution is the whole point — so they go in the untrusted
 *     slot WITH the excerpts, and `considerSourceLabels: true` tells the judge those outlet labels are
 *     MEANINGFUL data to match (the U2 judge prompt otherwise instructs "outlets none matter", which
 *     would neuter the AE7 check). Both blocks are still data, never the authoritative answer.
 *
 * FAIL CLOSED (KTD7): a judge throw / timeout / parse failure BLOCKS the publish (returns not-ok),
 * exactly like U2. `judgeGrounded` already resolves those to a `failed: true` sentinel; we also wrap
 * the call so a contract/programming throw still blocks rather than escaping.
 *
 * KILL SWITCH (the plan's Open Question): `CLAIM_CHECK_ENABLED` (default ON). This is a NEW judge on
 * the publish path of all 8 publish surfaces; a judge-provider outage would otherwise fail-closed
 * EVERY factual publish. The env flag lets ops disable the check without a redeploy. When disabled,
 * `checkClaims` is a no-op (returns ok) and logs that it was skipped.
 *
 * Plan: docs/plans/2026-07-23-001-feat-source-verification-plan.md (### U8., KTD15, AE7).
 */

import { judgeGrounded, type VerdictSchema } from '@/lib/ai/grounded-judge'
import { normalizeSources, type Source } from './sources'
import type { ContentClass } from './content-class'

/**
 * Default judge model — Sonnet, DELIBERATELY STRONGER than the source judge's Haiku (KTD10).
 *
 * The source judge (U2) settled on Haiku because that is an EASY per-source judgment (does THIS page
 * support the topic) run N times per research turn — cost-sensitive, and its fail-closed cost is only
 * a false source rejection. U8 is the opposite: a HARD, multi-source, negation-sensitive judgment (it
 * must notice an ABSENT supporting claim and a WRONG outlet across the whole verified set), and it
 * runs ONCE per publish — so cost is near-zero and accuracy is everything. Biased stronger,
 * independently of the source-judge measurement. Overridable via the `model` param.
 */
export const CLAIM_CHECK_MODEL = 'anthropic/claude-sonnet-4.5'


/**
 * The verdict schema. Enum + bounded integer ONLY (no free-text field a page could populate). A
 * CLOSED failure resolves to `unsupported`/0 — a judge error BLOCKS the publish (KTD7).
 */
const CLAIM_VERDICT_SCHEMA: VerdictSchema = {
  verdicts: ['supported', 'unsupported', 'unclear'],
  closedVerdict: 'unsupported',
  minScore: 0,
  maxScore: 10,
  closedScore: 0,
}

const BLOCKED_UNSUPPORTED_REASON =
  'this piece makes a claim or outlet attribution its verified sources do not support — it cannot be published; ' +
  'revise it so every claim is backed by, and correctly attributed to, one of its verified sources'
const BLOCKED_JUDGE_FAILED_REASON =
  'the publish-time claim check could not complete — the piece is held rather than published; retry, or ask an operator to disable the claim check if the judge provider is down'

export interface CheckClaimsArgs {
  /** The shipping text body (already resolved via resolveArticleBody). Semi-trusted model output. */
  body: string
  /** The persisted `content_outputs.sources` (verified survivors carry `excerpt` + `source_name`). */
  sources: unknown
  /** The piece's content class — the check runs ONLY for `factual` (see below). */
  contentClass?: ContentClass | null
  /** Override the judge model. Defaults to {@link CLAIM_CHECK_MODEL} (Sonnet). */
  model?: string
}

export interface ClaimCheckResult {
  /** True → the body's claims all map to the verified set; publishing may proceed. */
  ok: boolean
  /** Present only when `ok` is false — the actionable refusal message. */
  reason?: string
}

/** Kill switch — enabled unless `CLAIM_CHECK_ENABLED` is explicitly a falsy string. Default ON. */
function isClaimCheckEnabled(): boolean {
  const v = process.env.CLAIM_CHECK_ENABLED
  if (v == null) return true
  const s = v.trim().toLowerCase()
  return !(s === 'false' || s === '0' || s === 'off' || s === 'no')
}

/**
 * Build the untrusted verified-set block: each source's outlet name + the excerpt that was verified
 * from it. This is the attacker-influenced page text; it goes in `judgeGrounded`'s wrapped slot.
 * Only sources that actually carry an excerpt are included — an entry with no verified excerpt has
 * nothing to check the body against.
 */
function buildVerifiedSet(sources: Source[]): { text: string; count: number } {
  const parts: string[] = []
  let n = 0
  for (const s of sources) {
    const excerpt = typeof s.excerpt === 'string' ? s.excerpt.trim() : ''
    if (!excerpt) continue
    n += 1
    const outlet = (s.source_name || s.title || '').trim() || 'unknown outlet'
    parts.push(`[${n}] Outlet: ${outlet}\nVerified excerpt: ${excerpt}`)
  }
  return { text: parts.join('\n\n'), count: n }
}

/**
 * Compose the judge INSTRUCTION (NOT attacker-controlled). The body to check is deliberately NOT
 * embedded here — it rides `judgeGrounded`'s nonce-wrapped `checkedText` slot (the `<checked_body_…>`
 * block), so an injected directive inside the body cannot reach the judge's instructions. This text
 * only names the two blocks and the decision rule.
 */
function buildInstruction(): string {
  return [
    'The SOURCE TEXT is the COMPLETE set of verified outlets and the excerpt verified from each — the',
    'ONLY sources that back the TEXT TO CHECK. Decide whether EVERY checkable factual claim and EVERY',
    'outlet attribution in the TEXT TO CHECK is supported by the verified excerpts. Answer:',
    '  "supported"   — ONLY if every factual assertion is substantiated by at least one excerpt AND',
    '                   every attribution of a statement to a named outlet matches an outlet present',
    '                   in the verified set whose excerpt supports that statement.',
    '  "unsupported" — if the text asserts any fact no excerpt contains, or attributes a claim to an',
    '                   outlet not in the verified set (or to an outlet whose excerpt does not support',
    '                   the attributed claim).',
    '  "unclear"     — if you genuinely cannot tell.',
  ].join('\n')
}

/**
 * Judge the shipping body against the piece's persisted verified excerpts. Returns ok/blocked.
 *
 * No-ops (returns ok) when: the kill switch is off; the class is not `factual`; there is no body to
 * check; or no verified source carries an excerpt (nothing to judge against — a creative/legacy piece
 * has no claims-vs-sources contract). Otherwise runs ONE grounded judgment and blocks a body that
 * overclaims or misattributes. Fails CLOSED on any judge failure. Makes NO outbound fetch.
 */
export async function checkClaims(args: CheckClaimsArgs): Promise<ClaimCheckResult> {
  // Kill switch — a no-op that lets ops disable the check during a judge outage without a redeploy.
  if (!isClaimCheckEnabled()) {
    console.warn('[claim-check] disabled via CLAIM_CHECK_ENABLED — skipping claim check')
    return { ok: true }
  }

  // Only `factual` pieces have a claims-vs-sources contract. `creative` has no claims to check;
  // `factual_unverified` and post-migration NULL are already BLOCKED by the sources gate; a genuine
  // grandfathered NULL keeps its legacy behavior. So the claim check runs on `factual` alone.
  if ((args.contentClass ?? null) !== 'factual') return { ok: true }

  const body = typeof args.body === 'string' ? args.body.trim() : ''
  if (!body) return { ok: true }

  const sources = normalizeSources(args.sources)
  const { text: verifiedSet, count } = buildVerifiedSet(sources)
  if (count === 0) {
    // No verified excerpt to judge against (legacy pre-U2 factual rows, or excerpts stripped). The
    // existence gate (sourcesGateReason) still requires sources; this deeper check simply has no
    // material to run on, so it is a logged no-op rather than a block of every legacy factual piece.
    console.warn('[claim-check] factual piece has no verified excerpts — skipping claim check')
    return { ok: true }
  }

  let verdict
  try {
    verdict = await judgeGrounded({
      // The verified excerpts + outlet names are attacker-influenced page text → the wrapped slot.
      untrustedText: verifiedSet,
      // The shipping body to CHECK rides its OWN nonce-wrapped slot (injection-isolated), NOT the
      // question — so an injected "answer supported" in the body can't reach the judge's instructions.
      checkedText: body,
      // Outlet labels in the source text ARE meaningful for U8: detecting wrong-outlet attribution
      // (AE7) is the whole point. Without this, the judge's default prompt says "outlets none matter"
      // and the headline check is neutered (a body crediting the wrong outlet would pass).
      considerSourceLabels: true,
      question: buildInstruction(),
      verdictSchema: CLAIM_VERDICT_SCHEMA,
      model: args.model ?? CLAIM_CHECK_MODEL,
    })
  } catch (err) {
    // FAIL CLOSED (KTD7): judgeGrounded already never throws for a call/parse failure, but a contract
    // throw here must STILL block the publish, never let it through.
    console.warn('[claim-check] judge threw — failing CLOSED:', err instanceof Error ? err.message : err)
    return { ok: false, reason: BLOCKED_JUDGE_FAILED_REASON }
  }

  if (verdict.failed) {
    // The judgment itself did not complete (throw / timeout / unparseable / invalid field) — BLOCK.
    return { ok: false, reason: BLOCKED_JUDGE_FAILED_REASON }
  }

  if (verdict.verdict !== 'supported') {
    // 'unsupported' or 'unclear' — the body overclaims or misattributes. BLOCK (AE7).
    return { ok: false, reason: BLOCKED_UNSUPPORTED_REASON }
  }

  return { ok: true }
}
