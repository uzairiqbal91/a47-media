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
 * unpublishable for a reason nobody can see in the data. That is not hypothetical: it happened here
 * on 2026-08-17, on the first real article, and the writeup is
 * `docs/solutions/conventions/a-hash-that-binds-two-seams-must-be-tested-across-both.md` — including
 * why the test suite could not see it (every fixture hashed ONE string twice, which asserts only
 * that sha256 is a function).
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

import { STRUCTURAL_SOURCES_MARKER } from './sources'

/** sha256 hex over `<outputId>\n<body>`. Pure; no clock, no I/O. */
export function gateBodyHash(outputId: string, judgedBody: string): string {
  return createHash('sha256').update(`${outputId}\n${judgedBody}`, 'utf8').digest('hex')
}

/**
 * ─── THE §15 HASH IS OVER THE JUDGED PROSE, NOT THE STORED STRING ───
 *
 * MEASURED ON PRODUCTION, 2026-08-17, content output `2a8c7663`: the stamped hash and a hash
 * recomputed over the stored body did not match, and could not have. The §15 judge runs at the
 * writer seam (KTD12 — after the article-requirements repair, BEFORE the canonical Sources append),
 * and the body then gains two things WE add, both after the verdict is decided:
 *
 *   1. the canonical Sources footnote (`\n\n---\nSources:\n1. …`), appended before the insert;
 *   2. in-body images, inlined by `body-images.ts` in an UPDATE that lands AFTER the insert.
 *
 * On that article those two added 510 characters to a 6,197-character body. So a gate that
 * recomputed the raw hash over the shipping body would have found a mismatch on EVERY piece and
 * refused all of them as "the text changed since it was checked" — a gate blocking 100% of output,
 * which is indistinguishable from a total outage and would have been discovered by clients.
 *
 * WHY NORMALISE RATHER THAN STAMP LATER. Stamping after the Sources append fixes only the first
 * mutation; the image pass runs after the row exists, so no stamping point is late enough. And a
 * hash over text the judge never read would vouch for the wrong thing.
 *
 * WHAT IS REMOVED IS EXACTLY WHAT IS OURS. The provenance block and the images we inline are not
 * the client's prose, and no §15 rule is about them — the same reasoning by which
 * `countArticleWords` excludes the Sources footnote from a word count. Every word the judge
 * actually read is still inside the digest, so a changed, dropped or added sentence still breaks
 * the binding, which is the whole job (KTD13).
 *
 * ⚠ THE INVARIANT THIS RESTS ON: nothing may mutate a judged body except through these two
 * mechanisms. A THIRD post-judge body mutation added later would silently make every verdict read
 * as stale — and the failure direction is "refuse everything", which is safe but operationally
 * indistinguishable from an outage. `gate-body-hash.test.ts` reproduces the production article; if
 * you add a body mutator, add it there and here in the same change.
 */
const MARKDOWN_IMAGE = /!\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])/g

/**
 * The canonical footnote BLOCK, excised precisely — never truncated at.
 *
 * The first version of this cut the string at the `---\nSources:` marker and dropped everything
 * after it. That is a FAIL-OPEN, and its own test caught it: prose appended AFTER the footnote —
 * reader-facing text no judge ever saw — became invisible to the binding, so a body swapped
 * straight over PostgREST could gain a paragraph and keep a `compliant` verdict. `edit-text`
 * transitions the verdict on its own (U8), but the hash is exactly the arm that covers the paths
 * that do NOT run through a route.
 *
 * So the pattern matches the block `formatSourceFootnote` emits — the marker plus its numbered
 * lines — and removes only that. Anything after it stays inside the digest and still breaks it.
 */
const SOURCES_FOOTNOTE_BLOCK = new RegExp(
  `\\n*${STRUCTURAL_SOURCES_MARKER.replace('---', '---').replace(/[.*+?^\${}()|[\]\\]/g, '\\$&')}` +
    `\\n(?:\\s*\\d+\\.[^\\n]*(?:\\n|$))*`,
  'g',
)

/**
 * Remove exactly the two things the PIPELINE adds after the writer's prose is judged — the canonical
 * Sources footnote and the images inlined after the insert — and nothing else.
 *
 * Split out of {@link normalizeJudgedBody} so the ENG-371 breach report can excise the same two
 * additions from a STORED body while keeping its paragraph breaks, which the whitespace collapse
 * below destroys. The report counts sentences per paragraph; measuring a different string than the
 * live counter measures would make its breach rate a number about nothing.
 *
 * The replacements are byte-for-byte what `normalizeJudgedBody` did inline before the split, so the
 * §15 hash is unchanged — `gate-body-hash.test.ts` reproduces the production article and would show
 * any drift immediately.
 */
export function stripPipelineAdditions(body: string): string {
  return body.replace(SOURCES_FOOTNOTE_BLOCK, ' ').replace(MARKDOWN_IMAGE, '')
}

export function normalizeJudgedBody(body: string): string {
  return stripPipelineAdditions(body)
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * The §15 binding: `gateBodyHash` over the NORMALISED body.
 *
 * Used at BOTH ends — the pipeline stamps with it, the publish gate and the clearance recompute
 * with it — so the two cannot drift. `gateBodyHash` stays exact and untouched for the claim check,
 * whose judge runs at PUBLISH time on the already-decorated body and therefore needs no
 * normalisation. Changing the shared digest instead of adding this one would have silently altered
 * that gate's behaviour.
 */
export function guidelineBodyHash(outputId: string, body: string): string {
  return gateBodyHash(outputId, normalizeJudgedBody(body))
}
