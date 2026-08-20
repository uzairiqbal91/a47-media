/**
 * §15 U3 — did the repair keep what must not change, while the wording was free to move?
 *
 * ─── WHY THIS IS A NEW COMPARATOR AND NOT A REUSED ONE (KTD3) ───
 *
 * The obvious reuse is `readerFacingProseIsPreserved`, and it cannot work here: it requires EXACT
 * equality of reader-facing prose (`article-requirements.ts`), which is precisely what a rule
 * repair must break. A repair asked to remove "game-changer" has to change a word; a comparator
 * that refuses any changed word refuses every repair it exists to license.
 *
 * The next reuse is `furnitureRegressions`, and it is only PARTLY usable. Its headings, list-items
 * and emphasis arms flag exactly the movements a reword legitimately makes, and that comparator
 * family already refused 23 of 26 real articles on a NARROWER perturbation than a reword
 * (`docs/solutions/logic-errors/a-gate-that-refuses-the-repair-it-licenses.md`). So those three
 * arms are deliberately absent here — not forgotten, and not to be re-added without the
 * measurement that would license them.
 *
 * ─── WHAT IT PINS ───
 *
 *   figures           — numeric claims with their units and signs
 *   quotations        — what a source actually said
 *   entities          — the named people, companies and places the claim is about
 *   links             — anchor text AND target, so a retargeted citation cannot hide
 *   citation-markers  — superscripts and footnote refs; a client's §15 can require them
 *   sources-block     — a repair may never mint provenance it did not fetch
 *
 * ─── ONE NORMALISER PER DIMENSION, APPLIED TO BOTH SIDES ───
 *
 * The documented failure in this repo is two arms normalising the same token differently and
 * reporting a change nobody made — see "Two arms of one comparator must normalize the same event the
 * same way" in `docs/solutions/logic-errors/a-gate-that-refuses-the-repair-it-licenses.md`, where one
 * arm stripped trailing punctuation and its sibling did not. Every arm below
 * is ONE exported extractor called twice — never a pair of similar regexes — so `$1.2bn` and
 * `$1.2 bn` cannot disagree by construction rather than by care.
 *
 * `factDiff`'s NUMBER fields are deliberately unread here. It is called for its entity sets only.
 * Reading its numbers as well would put a second, differently-normalised figure arm beside
 * {@link judgedFigures} — exactly the shape the paragraph above rules out.
 *
 * ─── FAIL-SAFE DIRECTION, AND WHAT IT COSTS ───
 *
 * A refusal here keeps the ORIGINAL body and carries its `violated` verdict forward (R10, R11).
 * Nothing is discarded either way: over-refusal costs an operator clearance, never an article.
 * That asymmetry is what licenses breadth on the figure and entity arms.
 *
 * ─── THE RESIDUAL, STATED RATHER THAN IMPLIED ───
 *
 * Figures are compared as a MULTISET, not an ordered sequence. `judgedFigures` compares ordered,
 * because its caller's rewrite is a sentence SPLIT, which preserves document order. A §15 repair
 * is a REWORD that may legitimately move a clause, so ordering is not a property this comparator
 * can pin without refusing good repairs. The cost is real and bounded: a repair that TRANSPOSED
 * two figures between their subjects ("exports rose 5%, imports fell 3%" → "exports rose 3%,
 * imports fell 5%") preserves the multiset and is not caught here. The judge re-reads the repaired
 * body afterwards (U4), which is the second look; this arm is not the only one.
 */

import { factDiff } from './fact-diff'
import { judgedFigures, judgedQuotations } from './slop/judged-content'
import { citationMarkers, linkSet } from './slop/furniture-parity'
import { hasUntrustedSourcesMarker } from './sources'

export type GuidelineRepairFidelityArm =
  | 'figures'
  | 'quotations'
  | 'entities'
  | 'links'
  | 'citation-markers'
  | 'sources-block'

export interface GuidelineRepairMismatch {
  arm: GuidelineRepairFidelityArm
  /**
   * WHICH token moved, in the client's own spelling. Never a bare code.
   *
   * KTD11 stores the refused candidate so a future argument about whether the judge over-fires can
   * be settled from disk; a reason that says only "figures" leaves the same argument open. This is
   * the other half of that record.
   */
  detail: string
}

export interface GuidelineRepairFidelityResult {
  /** True when every arm agreed. The caller may then accept the repaired body. */
  preserved: boolean
  /** Every arm that moved, in a stable order. Empty exactly when `preserved`. */
  mismatches: GuidelineRepairMismatch[]
}

/**
 * Headings are removed from BOTH sides before any arm runs (KTD3).
 *
 * Not because a heading does not matter, but because a title-case heading is an entity-arm false
 * alarm generator: "The Game-Changer Nobody Saw" yields `Game` and `Changer` as capitalised
 * tokens, so rewording the very phrase the red line forbids reports two dropped entities. The
 * heading TEXT is therefore outside every comparison, which is the same licence KTD3 gives for not
 * comparing heading STRUCTURE.
 *
 * List items and emphasis are NOT stripped — their content is prose and carries real claims. Only
 * the emphasis MARKERS are folded away, so `**Gulf**` and `Gulf` are one token.
 */
function comparableBody(markdown: string): string {
  return markdown
    // ATX headings, whole line. Setext underlines (`===`, `---`) carry no tokens of their own, so
    // the heading text above them is left in place; that is a known, narrow gap and it errs toward
    // comparing more rather than less.
    .replace(/^[ \t]*#{1,6}[ \t]+.*$/gm, '')
    // Emphasis markers only, never the words inside them.
    .replace(/\*\*|__/g, '')
}

/** Multiset equality: sorted, then index-wise. */
function multisetDifference(before: string[], after: string[]): { dropped: string[]; added: string[] } {
  const remaining = [...after]
  const dropped: string[] = []
  for (const token of before) {
    const at = remaining.indexOf(token)
    if (at === -1) dropped.push(token)
    else remaining.splice(at, 1)
  }
  return { dropped, added: remaining }
}

function describeMove(dropped: string[], added: string[]): string {
  const parts: string[] = []
  if (dropped.length > 0) parts.push(`dropped ${dropped.slice(0, 6).map((t) => `"${t}"`).join(', ')}`)
  if (added.length > 0) parts.push(`added ${added.slice(0, 6).map((t) => `"${t}"`).join(', ')}`)
  return parts.join('; ')
}

/**
 * Decide whether a repaired body preserved what must not change.
 *
 * Pure and deterministic: no model call, no clock, no I/O. `before` is the body the judge ruled
 * on; `after` is the repair's candidate. NEVER throws — a comparator that throws on malformed
 * markdown would take down the generation it sits inside, and R7's whole point is that this check
 * costs a record and never an article.
 */
export function guidelineRepairFidelity(
  before: string,
  after: string,
): GuidelineRepairFidelityResult {
  const mismatches: GuidelineRepairMismatch[] = []

  // The Sources arm reads the RAW candidate, not the heading-stripped one: a minted `## Sources`
  // heading is the exact shape being refused, and stripping headings first would erase the
  // evidence. Unconditional on `after` — the seam this runs at is before the canonical append, so
  // a well-formed body carries no marker on either side.
  if (hasUntrustedSourcesMarker(after)) {
    mismatches.push({
      arm: 'sources-block',
      detail: 'the repaired body carries its own Sources/References block',
    })
  }

  let comparableBefore: string
  let comparableAfter: string
  try {
    comparableBefore = comparableBody(before)
    comparableAfter = comparableBody(after)
  } catch {
    // Unreachable for a string input, but this function may not throw: a failure to compare is a
    // refusal to accept the repair, which keeps the original body — never a thrown run.
    return {
      preserved: false,
      mismatches: [{ arm: 'figures', detail: 'the repaired body could not be compared' }],
    }
  }

  const figures = multisetDifference(
    judgedFigures(comparableBefore),
    judgedFigures(comparableAfter),
  )
  if (figures.dropped.length > 0 || figures.added.length > 0) {
    mismatches.push({ arm: 'figures', detail: describeMove(figures.dropped, figures.added) })
  }

  const quotations = multisetDifference(
    judgedQuotations(comparableBefore),
    judgedQuotations(comparableAfter),
  )
  if (quotations.dropped.length > 0 || quotations.added.length > 0) {
    mismatches.push({
      arm: 'quotations',
      detail: describeMove(quotations.dropped, quotations.added),
    })
  }

  // Entities only. See the module note on why this report's number fields stay unread.
  const entities = factDiff(comparableBefore, comparableAfter)
  if (entities.droppedEntities.length > 0 || entities.addedEntities.length > 0) {
    mismatches.push({
      arm: 'entities',
      detail: describeMove(entities.droppedEntities, entities.addedEntities),
    })
  }

  const links = multisetDifference(linkSet(comparableBefore), linkSet(comparableAfter))
  if (links.dropped.length > 0 || links.added.length > 0) {
    mismatches.push({ arm: 'links', detail: describeMove(links.dropped, links.added) })
  }

  const markers = multisetDifference(
    citationMarkers(comparableBefore),
    citationMarkers(comparableAfter),
  )
  if (markers.dropped.length > 0 || markers.added.length > 0) {
    mismatches.push({
      arm: 'citation-markers',
      detail: describeMove(markers.dropped, markers.added),
    })
  }

  return { preserved: mismatches.length === 0, mismatches }
}
