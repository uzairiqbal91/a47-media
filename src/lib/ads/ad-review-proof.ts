/**
 * ENG-2379 — proof shots. A proof shot claims to prove something about the product: it sticks, it
 * holds, it is waterproof, it lasts, a before and after. On 25 Nov check_ad passed a "sticky test"
 * where the hand turned palm-up, so the cup just rested on top: gravity held it, the shot proved nothing.
 *
 * The model is never asked "does this prove it?". A checker told "this is a sticky test" sees a sticky
 * test. It is asked plain facts about the shot's last frame (which way the surface faces, where the
 * product is, what else touches it, whether it is still where it was put). Code applies the rule.
 *
 * Even a proof shot that passes is flagged for a person: an AI-made demonstration is a made-up demo
 * under ad rules, so the result says to replace it with real footage before it runs as a paid ad.
 *
 * Pure: no database, network or Node code. The plan check (`plan-check.ts`) and the video check
 * (`ad-review.ts`) both read it, so a plan and its video name the same proof shots.
 */
import { z } from 'zod'

import { PROOF_FAILS } from './ad-review-checks'

export const PROOF_CLAIMS = ['sticks', 'waterproof', 'lasts', 'before_after', 'other'] as const
export type ProofClaim = (typeof PROOF_CLAIMS)[number]

/**
 * Words that say a shot proves something. "Sticky" on its own is not here: it is often the product's
 * name ("sticky bra"), and every shot would become a proof shot.
 */
const CLAIM_WORDS: ReadonlyArray<[ProofClaim, RegExp]> = [
  ['before_after', /\bbefore\s*(?:and|&|\/|-|vs\.?)\s*after\b/i],
  ['waterproof', /\b(?:water|sweat|smudge|transfer|splash)[- ]?(?:proof|resistant)\b/i],
  [
    'sticks',
    /\b(?:sticks|stuck|stays? (?:stuck|put|in place|attached)|(?:does ?n[o']?t|does not|won'?t|never) (?:move|fall|slip|budge|drop|come off|peel)|holds? (?:tight|firm|fast|in place)|upside[- ]down|faces? (?:the floor|down)|turns? (?:the|her|his|their) (?:palm|hand)\b[^.]*?\b(?:down|over|floor)|sticky test|grip test|hold test)\b/i,
  ],
  ['lasts', /\b(?:lasts|long[- ]lasting|\d+\s*h(?:ou)?rs? later|hours later)\b/i],
]

/** What a shot claims to prove, from its planned words. Null: it proves nothing. */
export function proofClaimOf(...texts: ReadonlyArray<string | null | undefined>): ProofClaim | null {
  const text = texts.filter(Boolean).join(' ')
  if (!text.trim()) return null
  for (const [claim, pattern] of CLAIM_WORDS) if (pattern.test(text)) return claim
  return null
}

/** A planned proof shot: its number (from 1), its window and what it claims. */
export interface PlannedProofShot {
  shot: number
  startSec: number
  endSec: number
  claim: ProofClaim
}

/** At most this many proof shots get full-size frames and a line in the plan. */
export const PROOF_SHOTS_MAX = 3

/** A window that only carries on the shot before it ("Shot 1 continues."), as plan_ad writes an operator's shots. */
const CONTINUES = /^shot \d+ continues\.?$/i

/**
 * The plan's proof shots, in order. A shot is one when its action, on-screen text or spoken line claims
 * proof. A proof shot that runs on into the next window ("Shot 1 continues.") ends where that window ends,
 * so its last frame is the real last frame.
 */
export function plannedProofShots(
  shots: ReadonlyArray<{ startSec: number; endSec: number; action?: string | null; onScreen?: string | null; line?: string | null }>,
): PlannedProofShot[] {
  return shots
    .flatMap((s, i) => {
      if (CONTINUES.test(s.action?.trim() ?? '')) return []
      let last = i
      while (last + 1 < shots.length && CONTINUES.test(shots[last + 1].action?.trim() ?? '')) last += 1
      const run = shots.slice(i, last + 1)
      const claim = proofClaimOf(...run.flatMap((r) => [r.action, r.onScreen, r.line]))
      return claim ? [{ shot: i + 1, startSec: s.startSec, endSec: shots[last].endSec, claim }] : []
    })
    .slice(0, PROOF_SHOTS_MAX)
}

export const CLAIM_WORDS_PLAIN: Readonly<Record<ProofClaim, string>> = {
  sticks: 'it sticks or holds',
  waterproof: 'it is waterproof',
  lasts: 'it lasts',
  before_after: 'a before and after',
  other: 'what it claims',
}

/** The note every proof shot carries, pass or fail (ticket item 5). */
export const PROOF_PERSON_NOTE =
  'A person must look at this shot. An AI-made proof shot is a made-up demonstration under ad rules: replace it with real footage before running this as a paid ad.'

/**
 * The proof question, ad only. It asks facts about the last frame, never a verdict. The `"proof"`
 * answer is a list of the proof shots and what the last frame of each one shows.
 */
export const PROOF_RULE = `- proof: shots that claim to prove something about the product: it sticks or holds (stays on
  when turned over or upside down), it is waterproof, it lasts, or a before and after. A shot the PLAN
  marks PROOF SHOT is one; so is any shot whose on-screen text or speech says it proves one of these.
  Do NOT say whether the shot proves the claim. Only describe what you see, as plain facts. Use the
  PROOF FRAMES (full-size first and last frames of each PROOF SHOT) and the motion sheets.
  List each proof shot in "shots" as {"shot":1,"at":"0:00-0:03","claim":"sticks","lastFrameAt":"0:03",
  "facing":"down","product":"below","samePlace":true,"otherSupport":false,"resultShown":true,"seen":"..."}:
  "shot" is its number in the PLAN (0 when it is not in the PLAN). "claim" is sticks, waterproof,
  lasts, before_after or other. In the shot's LAST frame: "facing" is which way the surface the
  product was put on faces (for a hand, its palm): up (toward the ceiling), down (toward the floor),
  sideways, or unclear. "product" is where the product is against that surface: above it, below it,
  beside it, or not_visible. "samePlace" is true only when the product is still on the same spot it
  was put on at the start of the shot (not moved to the back of the hand, the fingers or elsewhere).
  "otherSupport" is true when anything else touches or holds the product: fingers, another hand, a
  table, a stand. "resultShown" is false when the shot cuts away or ends before the claimed result
  can be seen. "seen" is one plain sentence saying what the last frame shows ("the cup sits on top of
  her upturned palm"). shots is empty when no shot claims to prove anything.`

const atField = z.string().max(40).catch('')

export const proofReplySchema = z
  .object({
    shots: z
      .array(z.object({
        shot: z.number().int().min(0).max(50).catch(0),
        at: atField,
        claim: z.enum(PROOF_CLAIMS).catch('other'),
        lastFrameAt: atField.optional(),
        facing: z.enum(['up', 'down', 'sideways', 'unclear']).catch('unclear'),
        product: z.enum(['above', 'below', 'beside', 'not_visible']).catch('not_visible'),
        samePlace: z.boolean().catch(false),
        otherSupport: z.boolean().catch(false),
        resultShown: z.boolean().catch(false),
        seen: z.string().max(300).catch(''),
      }))
      .max(6)
      .catch([]),
  })
  .optional()
  .catch(undefined)
export type ProofReply = z.infer<typeof proofReplySchema>
export type ProofFacts = NonNullable<ProofReply>['shots'][number]

/**
 * Why a proof shot proves nothing, from its facts. Empty: the picture shows the claim. The rule is
 * code, so the same facts always give the same answer:
 * - the product must be in view, alone (nothing else holding it), until the result is shown;
 * - a "sticks or holds" shot must end with the product still where it was put, on a surface that
 *   faces down or sideways. On top of a surface that faces up, gravity holds it: that is not proof.
 */
export function proofProblems(facts: ProofFacts, claim: ProofClaim = facts.claim): string[] {
  const problems: string[] = []
  if (facts.product === 'not_visible') problems.push('the product cannot be seen in the last frame')
  if (!facts.resultShown) problems.push('the shot ends or cuts away before the result is shown')
  if (facts.otherSupport) problems.push('something else is holding or supporting the product')
  if (claim === 'sticks' && facts.product !== 'not_visible') {
    if (!facts.samePlace) problems.push('the product is no longer on the spot it was put on')
    if (facts.facing === 'up' && facts.product === 'above') {
      problems.push('the product is resting on top of a surface that faces up, so gravity holds it')
    } else if (facts.facing === 'unclear') {
      problems.push('the last frame does not show which way the surface faces')
    } else if (facts.facing === 'up') {
      problems.push('the surface faces up, so the shot never turns it over')
    }
  }
  return problems
}

/** A proof check result, the same shape as every other check's (`AdCheckResult` in `ad-review.ts`). */
export interface ProofCheckResult {
  pass: boolean
  reason: string
  status?: 'skipped' | 'warn'
  at?: string
  whyNotFail?: string
  issues?: Array<{ at: string; what: string }>
}

export const PROOF_NONE: ProofCheckResult = {
  pass: true,
  status: 'skipped',
  reason: 'No shot in this ad claims to prove something, so proof was not checked.',
}

const span = (s: number, e: number) => `${clock(s)}-${clock(e)}`
function clock(sec: number): string {
  const whole = Math.max(0, Math.round(sec))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/**
 * ENG-2379 proof. Skipped when there is no proof shot, planned or seen, so an ad with none reads as
 * before. A proof shot whose facts break the rule fails the ad while `PROOF_FAILS` is on. Every other
 * proof shot warns: a person must look (ticket item 5). A planned proof shot the model gave no facts
 * for warns too: unknown is never a pass and never a fail.
 */
export function proofCheck(
  reply: ProofReply,
  planned: readonly PlannedProofShot[],
  fails: boolean = PROOF_FAILS,
): ProofCheckResult {
  const answered = reply?.shots ?? []
  if (answered.length === 0 && planned.length === 0) return PROOF_NONE
  const failed: Array<{ at: string; what: string }> = []
  const looked: string[] = []
  for (const facts of answered) {
    const plan = planned.find((p) => p.shot === facts.shot)
    const claim = plan?.claim ?? facts.claim
    const at = facts.at.trim() || (plan ? span(plan.startSec, plan.endSec) : '')
    const name = facts.shot > 0 ? `Shot ${facts.shot}` : 'A proof shot'
    const seen = facts.seen.trim().replace(/[.\s]+$/, '')
    const problems = proofProblems(facts, claim)
    if (problems.length) {
      failed.push({ at, what: `${name} does not prove ${CLAIM_WORDS_PLAIN[claim]}: ${problems.join('; ')}${seen ? ` (last frame: ${seen})` : ''}` })
    } else {
      looked.push(`${name}${at ? ` at ${at}` : ''} shows ${CLAIM_WORDS_PLAIN[claim]}`)
    }
  }
  const missed = planned.filter((p) => !answered.some((facts) => facts.shot === p.shot))
  for (const p of missed) looked.push(`Shot ${p.shot} at ${span(p.startSec, p.endSec)} was planned as proof (${CLAIM_WORDS_PLAIN[p.claim]}) but was not described`)

  if (failed.length) {
    const lead = failed.length === 1
      ? `${failed[0].what}${failed[0].at ? ` at ${failed[0].at}` : ''}.`
      : `${failed.map((f) => (f.at ? `${f.what} at ${f.at}` : f.what)).join('; ')}.`
    const reason = `${lead} ${PROOF_PERSON_NOTE}`.slice(0, 900)
    const at = failed.find((f) => f.at)?.at
    const check: ProofCheckResult = { pass: false, reason, ...(at ? { at } : {}), issues: failed }
    if (fails) return check
    return { ...check, pass: true, status: 'warn', whyNotFail: 'Proof is set to warn, not fail.' }
  }
  const at = answered.find((f) => f.at.trim())?.at.trim() ?? (planned[0] ? span(planned[0].startSec, planned[0].endSec) : '')
  return {
    pass: true,
    status: 'warn',
    reason: `${looked.join('; ')}. ${PROOF_PERSON_NOTE}`.slice(0, 900),
    ...(at ? { at } : {}),
    whyNotFail: 'The last frame shows the claim, but a person must still look at an AI-made proof shot.',
  }
}
