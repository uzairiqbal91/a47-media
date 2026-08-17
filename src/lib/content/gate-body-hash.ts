/**
 * ONE digest, shared by every publish gate that binds a decision to a specific body.
 *
 * WHY IT LIVES ALONE
 * ------------------
 * Two things must agree on this hash and they are written months apart: the generation path, which
 * stamps `content_outputs.guideline_verdict_body_hash` beside a verdict (§15 KTD13), and the
 * publish path, which recomputes it over the body it is about to ship. A second implementation that
 * trims differently, or joins with a different separator, does not fail loudly — it makes every
 * verdict look stale, every clearance look "issued for a different version", and a piece
 * unpublishable for a reason nobody can see in the data. `matcher-across-differently-normalised-text`
 * is that failure written down.
 *
 * The claim-check override (ENG-171 U7) shipped this digest first; it now imports it from here
 * rather than owning it, so the two gates are the same function by construction.
 *
 * WHY THE OUTPUT ID IS INSIDE THE DIGEST, NOT MERELY ALONGSIDE IT
 * ---------------------------------------------------------------
 * Two pieces can legitimately carry byte-identical bodies (a re-run of the same topic, a duplicated
 * draft), and a body-only hash would let an acknowledgement — or a verdict — for one validate for
 * the other. Hashing the pair makes cross-piece replay impossible by construction rather than by a
 * separate equality check someone can forget to write.
 */

import { createHash } from 'node:crypto'

/** sha256 hex over `<outputId>\n<body>`. Pure; no clock, no I/O. */
export function gateBodyHash(outputId: string, judgedBody: string): string {
  return createHash('sha256').update(`${outputId}\n${judgedBody}`, 'utf8').digest('hex')
}
