import { describe, expect, it } from 'vitest'

import { MORNING_SYSTEM_PROMPT } from '@/lib/editorial/morning-prompt'
import { REJECTION_GATE_LABELS, rejectionGateLabel } from '../today-copy'

/**
 * The chip on the card must name the gate the RUN applied.
 *
 * ── Why this file exists ──
 *
 * `REJECTION_GATE_LABELS` was written before the morning run shipped, against a gate list that was
 * still being designed, and carried a note saying so. The run shipped with a DIFFERENT list and
 * nobody came back: G1–G5 all named the wrong gate, and the card said so out loud every morning —
 * on 2026-09-08, six stories chipped "An off-limits topic for this client" sat directly above the
 * run's own sentence saying they repeated a beat already posted.
 *
 * Nothing failed. Every test was green, because the labels were only ever checked against
 * themselves and a fixture that had been spelled to match them. Two copies of a vocabulary agreeing
 * with each other is not a check; this file compares the labels with the ONE place that defines
 * what a code means — the gate list inside `MORNING_SYSTEM_PROMPT`.
 *
 * ⚠ These assertions read the PROMPT, deliberately. A gate reworded there is a gate whose meaning
 * changed for the client, and this test is what makes that a build failure rather than a quiet
 * contradiction on screen.
 */

/** The distinctive phrase each gate is defined by, from `MORNING_SYSTEM_PROMPT`'s "THE GATES". */
const GATE_DEFINITIONS: ReadonlyArray<{ code: string; definedBy: string; labelMustMention: RegExp }> = [
  { code: 'G1', definedBy: 'news-not-opinion', labelMustMention: /opinion|feature/i },
  { code: 'G2', definedBy: 'source-strength', labelMustMention: /sourc/i },
  { code: 'G3', definedBy: 'freshness', labelMustMention: /fresh|old|new/i },
  { code: 'G4', definedBy: 'brand-safety', labelMustMention: /off-limits|brand|cover/i },
  { code: 'G5', definedBy: 'not-a-repeat', labelMustMention: /covered|already|repeat|ran it/i },
  { code: 'G6', definedBy: 'material-exists', labelMustMention: /solid|material|enough/i },
]

describe('every gate chip names the gate the run actually applied', () => {
  it.each(GATE_DEFINITIONS)(
    '$code is defined as "$definedBy" in the prompt, and its label says so',
    ({ code, definedBy, labelMustMention }) => {
      // The prompt really does define this code this way — otherwise the row below is fiction.
      expect(MORNING_SYSTEM_PROMPT).toContain(`${code} ${definedBy}`)

      const label = REJECTION_GATE_LABELS[code]
      expect(label, `${code} has no label`).toBeTruthy()
      expect(label).toMatch(labelMustMention)
    },
  )

  it('labels every gate the prompt defines, and invents none it does not', () => {
    const inPrompt = GATE_DEFINITIONS.map((g) => g.code)
    const labelled = Object.keys(REJECTION_GATE_LABELS).filter((key) => key !== 'score')
    expect(labelled.sort()).toEqual([...inPrompt].sort())
  })

  it('keeps "off-limits" on G4 and off G5 — the exact swap that shipped', () => {
    // G4 is where the workspace's own off-limits list is applied; G5 is the repeat gate. Saying
    // "off-limits" on a repeat is the sentence that contradicted itself on the card for weeks.
    expect(REJECTION_GATE_LABELS.G4).toMatch(/off-limits/i)
    expect(REJECTION_GATE_LABELS.G5).not.toMatch(/off-limits/i)
  })

  it('still renders an unknown code rather than dropping the row', () => {
    // The run owns this vocabulary and ships separately: a code this file has not heard of must
    // still reach the client, because a passed-over story with no explanation is the worse failure.
    expect(rejectionGateLabel('G9')).toBe('G9')
    expect(rejectionGateLabel(null)).toBeNull()
  })
})
