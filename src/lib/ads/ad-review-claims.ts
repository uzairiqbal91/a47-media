/**
 * ENG-2226 gap 2 — claims agree. An ad that shows "50% off" on screen while the voice says the full
 * price tells the viewer two different things, and one of them is wrong. No check compared the ad's own
 * claims with each other: caption accuracy only compares a caption with the words said at that moment.
 *
 * The model lists every price, discount, number and promise the ad states, on screen or spoken, and
 * names each pair that cannot both be true. Code decides the verdict from that list. It never judges
 * whether a claim is true, only whether two of the ad's own claims disagree.
 *
 * A conflict fails the ad while `CLAIMS_FAILS` is on (Andre, 28 Nov). The failed ad is held for a person,
 * never remade automatically (`PERSON_CHECKS` in `auto-check-ad.ts`).
 *
 * Pure: no database, network or Node code.
 */
import { z } from 'zod'

import { CLAIMS_FAILS } from './ad-review-checks'

export const CLAIMS_RULE = `- claims: do the ad's own claims agree with each other? List every price, discount, number, size,
  time and promise the ad states, on screen or spoken, in "claims" as {"at":"0:03","where":"screen","text":"50% off"}:
  "where" is screen or spoken, "text" is the claim word for word. At most 8, the clearest first.
  Then list in "conflicts" each pair of claims that cannot both be true, as
  {"first":{"at":"0:03","where":"screen","text":"50% off"},"second":{"at":"0:09","where":"spoken","text":"only $40, full price"}}:
  two different prices or discounts for the same thing, a number that changes (24 hours on screen,
  12 hours said), or a promise taken back ("free shipping", then "shipping is $5").
  Not a conflict: an old price shown next to the new one ("was $40, now $20"); a price "from", or for
  a different size, pack or bundle; the same thing said another way ("half price" and "50% off", "$20"
  and "twenty dollars"); a claim you cannot read or hear clearly. Do not judge whether a claim is true,
  only whether two of the ad's own claims disagree. When you are unsure, it is not a conflict.
  claims is empty when the ad states no price, number or promise. conflicts is empty when none disagree.`

const at = z.string().max(40).catch('')
const where = z.enum(['screen', 'spoken']).catch('screen')
const claim = z.object({ at, where, text: z.string().max(200).catch('') })

export const claimsReplySchema = z
  .object({
    claims: z.array(claim).max(12).catch([]),
    conflicts: z.array(z.object({ first: claim, second: claim })).max(6).catch([]),
  })
  .optional()
  .catch(undefined)
export type ClaimsReply = z.infer<typeof claimsReplySchema>
type Claim = z.infer<typeof claim>

/** A claims check result, the same shape as every other check's (`AdCheckResult` in `ad-review.ts`). */
export interface ClaimsCheckResult {
  pass: boolean
  reason: string
  status?: 'skipped' | 'warn'
  at?: string
  whyNotFail?: string
  issues?: Array<{ at: string; what: string }>
}

export const CLAIMS_NONE: ClaimsCheckResult = {
  pass: true,
  status: 'skipped',
  reason: 'Claims agree was not checked: the ad states no price, number or promise.',
}

const words = (s: string) => s.replace(/\s+/g, ' ').trim()
const said = (c: Claim) => `"${words(c.text)}" (${c.where === 'spoken' ? 'said' : 'on screen'}${c.at.trim() ? ` at ${c.at.trim()}` : ''})`

/**
 * ENG-2226 claims agree. The verdict comes from the listed conflicts, not from the model's opinion.
 * - No answer: skipped. A missing answer is never a fail.
 * - A conflict: fails while `CLAIMS_FAILS` is on, warns with it off. The reason quotes both claims.
 * - No conflict and no claim: skipped, nothing to compare. No conflict with claims: pass.
 * On a file with no audio track nothing is spoken, so a spoken claim the model reports is dropped.
 */
export function claimsCheck(
  reply: ClaimsReply,
  hasAudio: boolean | null,
  fails: boolean = CLAIMS_FAILS,
): ClaimsCheckResult {
  if (!reply) return { pass: true, status: 'skipped', reason: 'Claims agree was not checked: the check gave no answer for it.' }
  const heard = (c: Claim) => Boolean(words(c.text)) && !(hasAudio === false && c.where === 'spoken')
  const claims = reply.claims.filter(heard)
  const conflicts = reply.conflicts
    .filter((c) => heard(c.first) && heard(c.second) && words(c.first.text).toLowerCase() !== words(c.second.text).toLowerCase())
    .slice(0, 4)
    .map((c) => ({ at: c.first.at.trim() || c.second.at.trim(), what: `${said(c.first)} disagrees with ${said(c.second)}` }))

  if (conflicts.length === 0) {
    if (claims.length === 0) return CLAIMS_NONE
    const named = claims.slice(0, 3).map((c) => `"${words(c.text)}"`).join(', ')
    return { pass: true, reason: `The ad's claims agree: ${named}${claims.length > 3 ? ' and more' : ''}.`.slice(0, 600) }
  }
  const reason = (conflicts.length === 1
    ? `${conflicts[0].what}.`
    : `${conflicts.map((c) => c.what).join('; ')}.`).slice(0, 600)
  const first = conflicts.find((c) => c.at)?.at
  const check: ClaimsCheckResult = { pass: false, reason, ...(first ? { at: first } : {}), issues: conflicts }
  if (fails) return check
  return { ...check, pass: true, status: 'warn', whyNotFail: 'Claims agree is set to warn, not fail.' }
}
