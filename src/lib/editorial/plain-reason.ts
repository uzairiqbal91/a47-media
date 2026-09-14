/**
 * ENG-608 — the model's own prose, with our machinery translated out of it.
 *
 * `thin_day_reason` and each `rejection_reason` are sentences the morning model writes, and they
 * go to the client's card verbatim. The system prompt names its gates `G0`–`G6` and its scores
 * `P1`–`P7`, and tells the model to "record the FIRST gate that fails" — so it writes the labels
 * into its prose: *"fail G2 source-strength since a social repost is never a source"*, *"P5+P6
 * under 3"*, *"scores P1:0 P2:0 P3:2 … = 4"*. Measured 2026-09-14: 2 of 5 thin-day reasons and 3 of
 * 139 passed-over reasons on production carried a label. Saqib, a live client, read both.
 *
 * ⚠ The reason is the product. It is what a client reads and disagrees with, and flattening it to
 * "nothing cleared the bar" would be worse than one word of jargon. So this TRANSLATES the labels
 * in place and changes nothing else: the sentence keeps its shape, its specifics and its numbers.
 *
 * ⚠ Not a prompt change. The gate label in `rejection_gate` is load-bearing (the card's PASSED OVER
 * chips are derived from it) and one line added to a gate in September broke a morning four times
 * running. Applied where the prose enters our data (`morning-validate.ts`) so the row, the card
 * and the notification all carry the translated form — and again on render, for rows written
 * before this shipped.
 *
 * Pure. Imported by the validator (server) and the card (client).
 */

/** What a gate DOES, in the words a client could repeat — not the chip label, which is a verdict. */
const GATE_PHRASES: Record<string, string> = {
  G0: 'the on-the-beat test',
  G1: 'the news-not-opinion test',
  G2: 'the sourcing test',
  G3: 'the freshness test',
  G4: 'the brand-safety test',
  G5: 'the not-a-repeat test',
  G6: 'the enough-material test',
}

/** The scores, by the name the rubric gives each. */
const SCORE_PHRASES: Record<string, string> = {
  P1: 'resident impact',
  P2: 'buzz',
  P3: 'diaspora relevance',
  P4: 'depth',
  P5: 'season',
  P6: 'saveability',
  P7: 'brand fit',
}

/**
 * The model often writes the code AND the rubric's hyphenated name for it — "G2 source-strength",
 * "P5 season". The name is dropped with the code, or the sentence would read "the sourcing test
 * source-strength".
 */
const GATE_NAME = '(?:\\s+(?:beat|news-not-opinion|source-strength|freshness|brand-safety|not-a-repeat|material-exists))?'
const SCORE_NAME = '(?:\\s+(?:resident-impact|buzz|diaspora|depth|season|saveability|brand-fit))?'

const GATE = new RegExp(`\\bG([0-6])${GATE_NAME}\\b`, 'g')
/** "P5+P6" and "P5 + P6" — the weekend bar's pair — read as one phrase, not two codes and a plus. */
const SCORE_PAIR = /\bP([1-7])\s*\+\s*P([1-7])\b/g
const SCORE = new RegExp(`\\bP([1-7])${SCORE_NAME}\\b`, 'g')

/** The model's sentence with every gate and score label translated. Unchanged when it has none. */
export function plainReason(text: string): string {
  return text
    .replace(GATE, (_match, n: string) => GATE_PHRASES[`G${n}`])
    .replace(SCORE_PAIR, (_match, a: string, b: string) => `${SCORE_PHRASES[`P${a}`]} plus ${SCORE_PHRASES[`P${b}`]}`)
    .replace(SCORE, (_match, n: string) => SCORE_PHRASES[`P${n}`])
}

/** Same, for a value that may be missing. */
export function plainReasonOrNull(text: string | null | undefined): string | null {
  const trimmed = text?.trim()
  return trimmed ? plainReason(trimmed) : null
}
