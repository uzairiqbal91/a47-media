import { describe, expect, it } from 'vitest'

import { MORNING_SYSTEM_PROMPT, morningRejectionSchema } from '@/lib/editorial/morning-prompt'
import { REJECTION_GATE_LABELS, rejectionGateLabel } from '../today-copy'
import { UNCHOSEN_WATCH_GATE } from '@/lib/editorial/morning-validate'
import { HEADLINE_SOURCE_GATE } from '@/lib/editorial/headline-source-check'

/**
 * The chip on the card must name the gate the RUN applied.
 *
 * ── Why this file exists ──
 *
 * `REJECTION_GATE_LABELS` was written before the morning run shipped, against a gate list that was
 * still being designed, and carried a note saying so. The run shipped with a DIFFERENT list and
 * nobody came back: G1–G5 all named the wrong gate, and the card said so out loud every morning —
 * on 2026-09-08, six stories were chipped "An off-limits topic for this client" directly above the
 * run's own sentence saying they repeated a beat already posted.
 *
 * Nothing failed, because the labels were only ever checked against themselves and a fixture
 * spelled to match them. Two copies of a vocabulary agreeing with each other is not a check.
 *
 * ── What this compares against, and why THAT ──
 *
 * `morningRejectionSchema.shape.gate` is the contract: it is the exact set of values the run is
 * allowed to write onto `rejection_gate`, so it — not a list retyped in this file — decides what
 * needs a sentence. The prompt text is checked SEPARATELY, because a code the schema admits and the
 * prompt never defines is its own bug.
 *
 * ⚠ The prompt's gate wording is itself a copy of the runbook (`morning-prompt.ts` says so: "the
 * wording is the runbook's, because a paraphrase of an editorial rule is a different editorial
 * rule"). This guard therefore catches label-vs-prompt drift, not prompt-vs-runbook drift. An
 * editor who changes a gate's MEANING in the runbook without changing the prompt is outside what
 * any test here can see.
 */

/** The distinctive phrase each gate is defined by in `MORNING_SYSTEM_PROMPT`'s "THE GATES" block. */
const GATE_DEFINITIONS = {
  G0: 'beat',
  G1: 'news-not-opinion',
  G2: 'source-strength',
  G3: 'freshness',
  G4: 'brand-safety',
  G5: 'not-a-repeat',
  G6: 'material-exists',
} as const

/**
 * One word that belongs to THIS gate's label and to no other. Deliberately narrow: the first
 * version used alternations like `/fresh|old|new/` and `/off-limits|brand|cover/`, which matched
 * each other's labels — `/new/` matched "not news", `/cover/` matched "We covered this" — so
 * re-introducing the exact pre-fix G4 string still passed its own row.
 */
const LABEL_MUST_MENTION: Record<keyof typeof GATE_DEFINITIONS, RegExp> = {
  G0: /this brand covers/i,
  G1: /opinion/i,
  G2: /sourcing/i,
  G3: /fresh/i,
  G4: /brand-safe/i,
  G5: /already ran or planned/i,
  G6: /solid/i,
}

/**
 * Keys the card must label that the MODEL never writes.
 *
 * `weekly-review.ts` substitutes the literal string `'unknown'` for a rejected row whose
 * `rejection_gate` is null, and the report renders whatever it is handed. ENG-1025 follow-up: the
 * validator writes `UNCHOSEN_WATCH_GATE` for a watch-list story the model never mentioned. `'score'`
 * is NOT here — it is inside `morningRejectionSchema`'s enum, so the derivation below demands it.
 */
const NON_GATE_KEYS = ['unknown', UNCHOSEN_WATCH_GATE, HEADLINE_SOURCE_GATE] as const

describe('every code the run can write has a sentence', () => {
  it('labels exactly the values the schema admits, plus the non-gate keys we write ourselves', () => {
    // Derived from the SCHEMA, not from a list retyped here — that is the difference between a
    // check and two copies agreeing. Add G7 to the enum and this goes red until it has a sentence.
    // ENG-1827 — `null` (an unreadable label) gets no chip, so only the codes need a sentence.
    const admitted = [...morningRejectionSchema.shape.gate.unwrap().options]
    const labelled = Object.keys(REJECTION_GATE_LABELS)
    for (const code of admitted) {
      expect(labelled, `the run can write "${code}" and the card has no sentence for it`).toContain(code)
    }
    // Nothing invented: every label either answers a schema value or is one of the keys this
    // codebase writes itself (`weekly-review.ts` writes the literal 'unknown' for a null gate).
    expect(labelled.sort()).toEqual([...admitted, ...NON_GATE_KEYS].sort())
  })

  it.each(Object.entries(GATE_DEFINITIONS))(
    '%s is defined as "%s" in the prompt, and its label reflects that',
    (code, definedBy) => {
      // The prompt really does define this code this way — otherwise the row is fiction.
      expect(MORNING_SYSTEM_PROMPT).toContain(`${code} ${definedBy}`)
      expect(REJECTION_GATE_LABELS[code]).toMatch(
        LABEL_MUST_MENTION[code as keyof typeof LABEL_MUST_MENTION],
      )
    },
  )

  it('gives each gate a label that matches ONLY its own row', () => {
    // The property the loose first version lacked. A label that satisfies two rows means the guard
    // would accept those two gates swapped — which is precisely the defect being fixed.
    for (const [code, needle] of Object.entries(LABEL_MUST_MENTION)) {
      for (const [other, label] of Object.entries(REJECTION_GATE_LABELS)) {
        if (other === code) continue
        expect(label, `"${label}" (${other}) also matches ${code}'s test`).not.toMatch(needle)
      }
    }
  })

  it('says something different for every code', () => {
    const labels = Object.values(REJECTION_GATE_LABELS)
    expect(new Set(labels).size).toBe(labels.length)
  })

  it('keeps "off-limits" off G4 — naming one of its seven clauses misdirects the client', () => {
    // G4 is brand-safety: negative-UAE framing, criticism of authorities, neighbouring states,
    // politics, contested religious occasions, named private individuals in crime, attribution on
    // sensitive subjects. The client's off-limits list is ONE of those. A court story dropped for
    // naming a private individual must not send them to a settings screen.
    expect(REJECTION_GATE_LABELS.G4).not.toMatch(/off-limits/i)
  })

  it('does not claim G5 stories were published — most were only proposed', () => {
    // G5 reads two blocks: what we PUBLISHED (3 days) and what we PROPOSED (7 days). A story picked
    // on Monday, dropped, and resurfacing Friday never went out; "we covered this" is false about
    // the client's own output.
    expect(REJECTION_GATE_LABELS.G5).not.toMatch(/covered|published/i)
  })

  it('still renders an unknown code rather than dropping the row', () => {
    // The run owns this vocabulary and ships separately: a code this file has not heard of must
    // still reach the client, because a passed-over story with no explanation is worse.
    expect(rejectionGateLabel('G9')).toBe('G9')
    expect(rejectionGateLabel(null)).toBeNull()
  })
})
