/**
 * ENG-447 U9 — undo the filter's deterministic swaps, to recover the text the WRITER produced.
 *
 * WHY THE VOICE TEST NEEDS THIS, AND WHY IT IS NOT OPTIONAL.
 * ---------------------------------------------------------
 * ENG-272's instrument answers "does the edited piece read more like the client's own writing than
 * the unedited one?" by pairing the loop's stored `originalText` against the shipped body. That
 * worked while the loop was the only editor and ran FIRST.
 *
 * ENG-447 U6 put the deterministic swaps in front of it. Two consequences, both of which quietly
 * break the instrument rather than failing it:
 *
 *   1. `originalText` is now the ALREADY-SWAPPED text. The judge would compare swapped-then-looped
 *      against swapped — so every em dash, emoji, heading and vocabulary swap sits on BOTH sides of
 *      the comparison and none of them is ever judged. The instrument would return a confident
 *      answer about a strictly smaller change than the one that shipped.
 *   2. A run the swaps changed and the loop did not writes no `originalText` at all (the loop only
 *      stores one when it edits), so it yields NO PAIR. A workspace whose pieces are all repaired
 *      by swaps alone would contribute nothing, and the trigger count would never be reached.
 *
 * So the PRE arm has to be reconstructed: take the loop's `originalText` (or the shipped body when
 * the loop stood down) and reverse-apply the filter record's `edits`.
 *
 * THE OFFSET BASE IS THE WHOLE DIFFICULTY.
 * ----------------------------------------
 * A `SlopEditRecord` from the DETERMINISTIC stage carries `[start, end)` into the ORIGINAL text,
 * with `after` spliced in its place. A record from the STRUCTURAL stage carries offsets into the
 * post-deterministic string instead. Inverting a mixed list needs two different drift calculations
 * over the same array, and getting it wrong corrupts the PRE arm silently — the judge would still
 * answer, about a body that never existed.
 *
 * This function therefore REFUSES a record carrying structural edits rather than guessing. At the
 * article seam that never happens (ENG-447 U6 runs `stages: 'deterministic'` there, so the filter
 * makes no structural edit on an article at all), and the voice test only pairs article runs. A
 * record that has them is a piece from some other path, and the honest answer is to drop the pair.
 */

import type { SlopChangeRecord, SlopEditRecord } from './record'

export type ReverseSwapsResult =
  | { readonly ok: true; readonly text: string; readonly undone: number }
  | { readonly ok: false; readonly reason: string }

/**
 * Reverse-apply a filter record's deterministic edits to `swapped`, recovering the pre-filter text.
 *
 * Each edit's position in `swapped` is `start` plus the net length change of every edit that ended
 * before it — the same drift arithmetic `runDeterministicStage` produces by splicing right to left.
 * The undo walks right to left for the same reason: an earlier replacement must not move a span the
 * walk has not reached yet.
 *
 * Every span is VERIFIED before it is replaced. If the text at the computed position is not the
 * `after` the record claims, the record and the text disagree about what happened, and the whole
 * reconstruction is refused. A partially-undone body is worse than no pair: it is a string nobody
 * wrote, and the judge would rate its voice.
 */
export function reverseDeterministicSwaps(
  swapped: string,
  record: Pick<SlopChangeRecord, 'edits' | 'rewrites'>,
): ReverseSwapsResult {
  if (record.rewrites.applied > 0) {
    return {
      ok: false,
      reason:
        `record carries ${record.rewrites.applied} structural rewrite(s); its edits mix two offset ` +
        'bases and cannot be inverted safely',
    }
  }

  const edits = [...record.edits].sort((a, b) => a.start - b.start)
  if (edits.length === 0) return { ok: true, text: swapped, undone: 0 }

  // Overlapping spans would mean the drift arithmetic below is not a function of position alone.
  // The deterministic stage refuses an overlapping edit (`skip(flag, 'overlap')`), so this is a
  // corruption check rather than an expected case.
  for (let i = 1; i < edits.length; i += 1) {
    if (edits[i]!.start < edits[i - 1]!.end) {
      return { ok: false, reason: 'record carries overlapping edits; offsets are not invertible' }
    }
  }

  // Position of each edit in the SWAPPED text, in the same order.
  const positions: Array<{ at: number; edit: SlopEditRecord }> = []
  let drift = 0
  for (const edit of edits) {
    positions.push({ at: edit.start + drift, edit })
    drift += edit.after.length - (edit.end - edit.start)
  }

  let out = swapped
  for (let i = positions.length - 1; i >= 0; i -= 1) {
    const { at, edit } = positions[i]!
    const found = out.slice(at, at + edit.after.length)
    if (found !== edit.after) {
      return {
        ok: false,
        reason:
          `edit ${i + 1}/${positions.length} (${edit.patternId}) expected ${JSON.stringify(edit.after)} ` +
          `at ${at}, found ${JSON.stringify(found)} — the record and the text disagree`,
      }
    }
    out = out.slice(0, at) + edit.before + out.slice(at + edit.after.length)
  }

  return { ok: true, text: out, undone: positions.length }
}
