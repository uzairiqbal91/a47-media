import type { LensReviewFinding } from '@/lib/clients/lens-review-engine'

/**
 * ENG-477 — scope a lens review to what the operator actually changed.
 *
 * ─── The defect ───
 *
 * Andre, fourth run-through: he added a single full stop to one line of a voice guide, and the
 * review came back with findings about entirely different sections — none of them anything to do
 * with the edit, and one of them, in his words, with *"no evidence"*.
 *
 * Nothing was broken. The review reads the WHOLE document against the client's samples, interview,
 * QA lens and editorial guideline, and it had never been asked to review that document before —
 * onboarding only ever ran a review after an edit, so the first edit collected every pre-existing
 * tension in a document nobody had reviewed. Correct, and useless: the operator is being asked to
 * clear findings about text they did not touch, in front of a client, before they can move on.
 *
 * Asked what he wanted, Andre chose *"only what I changed"*.
 *
 * ─── The model still sees everything ───
 *
 * The scoping is a FILTER on the findings, not a smaller prompt. The model keeps the whole document,
 * because a contradiction between an edited line and an untouched one is only visible if both are
 * present — and because `validateLensReviewEvidence` checks every quote against the text the model
 * was shown. Trimming the block would fail quotes from the parts we trimmed, which is a silent way
 * to lose real findings.
 *
 * ─── A finding survives if ANY of its quotes lands in changed text ───
 *
 * Not just the first quote. The interesting case is exactly the cross-section one: the operator
 * edits section A and that creates a tension with section B. Such a finding quotes both, so keying
 * on the first quote alone would drop the one class of finding an edit is most likely to produce.
 *
 * ─── It fails OPEN ───
 *
 * No previous version, or nothing added, means no filter — every finding is reported. This is a
 * noise reducer sitting in front of an operator, not a safety gate: the failure worth avoiding is
 * hiding a real conflict, and reporting a stale one costs a moment's reading.
 */

/**
 * The lines present in `current` that were not in `previous`.
 *
 * Line-level and set-based rather than a true diff. Two reasons it is the right shape here:
 * the lens documents are section-per-line prose where an edit rewrites whole lines, and a moved but
 * unaltered line is genuinely not new text — a positional diff would report it as changed and pull
 * back exactly the stale findings this exists to drop.
 *
 * Blank lines and headings are ignored. They carry no claim, and a heading that happens to move
 * would otherwise widen the scope to its whole section.
 */
export function changedLines(previous: string, current: string): string[] {
  const before = new Set(
    previous
      .split('\n')
      .map(normalise)
      .filter((line) => line.length > 0),
  )

  const seen = new Set<string>()
  const changed: string[] = []
  for (const raw of current.split('\n')) {
    const line = normalise(raw)
    if (line.length === 0) continue
    // A heading is a label, not a claim. Scoping to one would sweep in its whole section.
    if (/^#{1,6}\s/.test(raw.trim())) continue
    if (before.has(line)) continue
    if (seen.has(line)) continue
    seen.add(line)
    changed.push(raw.trim())
  }

  return changed
}

/**
 * Keep only the findings that bear on the changed text.
 *
 * Returns every finding unchanged when there is nothing to scope to — see the fail-open note above.
 */
export function scopeFindingsToChange<T extends Pick<LensReviewFinding, 'evidence'>>(
  findings: T[],
  changed: string[],
): T[] {
  if (changed.length === 0) return findings

  const kept = findings.filter((finding) =>
    finding.evidence.some((ev) => {
      // Only the lens's own text can be "changed" — the other four sources are evidence ABOUT the
      // client and the operator did not edit them. A finding quoting only those is, by definition,
      // about something the edit did not touch.
      if (ev.source !== 'master_lens') return false
      const quote = normalise(ev.quote)
      if (quote.length === 0) return false
      return changed.some((line) => {
        const haystack = normalise(line)
        return haystack.includes(quote) || quote.includes(haystack)
      })
    }),
  )

  // Every finding filtered out is the ordinary, desired outcome: a review of an edit that raised no
  // question about the edit. Returning an empty list is the honest answer, and the screen reads it
  // as "nothing to clear".
  return kept
}

/**
 * The changed text as a prompt block, so the model is asked the narrower question directly.
 *
 * Belt and braces with the filter above, and they fail in different directions: the instruction
 * makes the model look in the right place, and the filter makes the result true regardless of
 * whether it listened. Neither alone is enough — a model that ignores the instruction produces the
 * reported defect, and a filter with no instruction throws away work that was never aimed properly.
 */
export function describeChangeScope(changed: string[]): string | null {
  if (changed.length === 0) return null
  return [
    'The operator has just edited this voice guide. These are the lines they changed or added:',
    '',
    ...changed.map((line) => `- ${line}`),
    '',
    'Report ONLY findings that bear on those lines — either a problem within them, or a conflict',
    'they create with something else in the document. Pre-existing problems in text the operator',
    'did not touch are out of scope for this review, however real they are.',
  ].join('\n')
}

/** Lower-cased, whitespace-collapsed — so a re-wrap is not read as a rewrite. */
function normalise(line: string): string {
  return line.replace(/\s+/g, ' ').trim().toLowerCase()
}
