/**
 * Tests for `src/lib/clients/editorial-guideline-schema.ts` (U2, reduced by ENG-241).
 *
 * Coverage:
 *   - the SURVIVOR PIN: the spec's field keys, held against an independently written list, so
 *     deleting a field OR adding one back turns this file red (the ENG-241 mutation test)
 *   - the EVIDENCE PIN: every spec field names the code that reads it, and every named field is
 *     in the spec — a field cannot be added without pointing at its reader
 *   - structural assertions: IDs, numbers, field-key uniqueness
 *   - transitionMarkerOnEdit: every (currentMarker × editSource) combo, plus NEEDS_TECH
 *     stickiness — still reachable through pre-reduction stored payloads
 */
import { describe, it, expect } from 'vitest'
import {
  EDITORIAL_GUIDELINE_SECTION_SPEC,
  WIRED_FIELD_EVIDENCE,
  transitionMarkerOnEdit,
} from '@/lib/clients/editorial-guideline-schema'
import { GENERATION_VIEW_FIELD_KEYS } from '@/lib/clients/editorial-guideline-generation-view'
import type { StatusMarker } from '@/types/database'

/**
 * The fifteen wired fields, written out here INDEPENDENTLY of the spec — not derived from it, not
 * imported from the generation view. That independence is the whole point: ENG-241's deletion is
 * only trustworthy if re-adding a field silently is impossible, so this list and the spec have to
 * be edited together, deliberately, by someone who can name the reader.
 *
 * All fifteen reach the chat agent as prose via the approval snapshot — that is now the admission
 * rule (Andre, 2026-08-10): a field survives only if the agent is given it.
 *
 * Two corrections are baked into this list, both worth remembering:
 *   - §16's six visual fields were briefly here, because `resolveApprovedVisualSystem` reads them
 *     and throws without them — then cut, because nothing calls that function. A read site inside
 *     unshipped code is indistinguishable from a live one in a grep; the test is a live CALL PATH.
 *   - §15 was briefly cut to `red_lines` alone, then restored in full: the other three carried
 *     real production standards on every live client, and a smoke test caught it.
 */
const EXPECTED_SPEC_FIELD_KEYS: ReadonlyArray<string> = [
  'section_3.banned_beats',
  'section_4.ignore_regions',
  'section_9.min_independent_sources',
  'section_9.anonymous_source_policy',
  'section_9.correction_policy',
  // ENG-339 — RESTORED after ENG-241 deleted it. Listed here like every other field; what makes it
  // different is its reader (`research_ranking`) and that the read is gated on its own marker.
  'section_9.region_specific_tier1_sources',
  'section_10.sponsor_sensitive_topics',
  'section_10.political_alignment',
  'section_10.coi_disclosures',
  'section_14.review_named_entities',
  'section_14.review_keywords',
  'section_15.things_we_always_do',
  'section_15.things_we_never_do',
  'section_15.recurring_operational_rules',
  'section_15.red_lines',
  'section_17.competitors',
  // ENG-421 U11 (R17a) — how those competitors publish. Listed here like every other field; what
  // makes it different is its reader, asserted separately below.
  'section_17.competitor_patterns',
  // ENG-404 U10 — §18 company facts. Listed here like every other field so that adding or removing
  // one still reds this test; what makes them different is their READER, asserted separately.
  'section_20.products',
  'section_20.key_people',
  'section_20.history',
  'section_20.milestones',
]

function specFieldKeys(): string[] {
  return EDITORIAL_GUIDELINE_SECTION_SPEC.flatMap((s) => s.fields.map((f) => f.key))
}

// ────────────────────────────────────────────────────────────
// The ENG-241 survivor pin + evidence pin
// ────────────────────────────────────────────────────────────

describe('EDITORIAL_GUIDELINE_SECTION_SPEC — the wired set (ENG-241)', () => {
  it('carries EXACTLY the twenty-one wired field keys — deleting or adding one reds this test', () => {
    // Sorted compare, so a reorder in either list is not a failure but a membership change is.
    expect([...specFieldKeys()].sort()).toEqual([...EXPECTED_SPEC_FIELD_KEYS].sort())
  })

  it('spans exactly the eight sections those fields live in', () => {
    expect(EDITORIAL_GUIDELINE_SECTION_SPEC.map((s) => s.id)).toEqual([
      'section_3',
      'section_4',
      'section_9',
      'section_10',
      'section_14',
      'section_15',
      'section_17',
      // ENG-404 U10 — company facts. Facts about the client, not editorial policy about their
      // content, and the only section whose fields reach a prompt through their own resolver.
      'section_20',
    ])
  })

  it('names a reader for every field it carries, and carries every field it names', () => {
    // Both directions. One direction alone would let a deleted field keep stale evidence, or a
    // new field slip in with none — and "no prompt or gate reads it" is the only admission rule
    // this document has left.
    expect([...specFieldKeys()].sort()).toEqual([...Object.keys(WIRED_FIELD_EVIDENCE)].sort())
  })

  it('gives every field a non-empty read site naming a real module', () => {
    for (const [key, evidence] of Object.entries(WIRED_FIELD_EVIDENCE)) {
      expect(evidence.readBy, key).toMatch(/^[\w-]+\.ts:\w+$/)
    }
  })

  it('routes every field through a DECLARED consumer — a new one cannot slip in', () => {
    // This asserted a single consumer (`generation_view`) until ENG-404 U10 added the second one the
    // evidence map's own docblock anticipated. The assertion is not relaxed to "any string": the
    // point was never that there is exactly one consumer, it was that a consumer cannot arrive
    // without being declared.
    // ENG-421 U11 added `human_review` — a field that reaches no model at all, only the document a
    // person reads and confirms.
    //
    // ENG-339 added `research_ranking` — a field that reaches no prompt and no document, but
    // changes which sources get CITED: `authorityScore` raises a source whose outlet the client's
    // CONFIRMED tier-1 list names. It is deliberately not `generation_view`, for the same reason
    // ENG-404 U10 routed company facts elsewhere — the generation view is MARKER-BLIND, and all
    // twelve stored tier-1 lists are `INFERRED` seeder drafts dense with Reuters, Bloomberg and
    // the WSJ. Rendering those into the writer's context would push exactly the global-masthead
    // bias ENG-335 R8/KD3 forbids, on twelve clients, with nobody having agreed to any of it.
    //
    // A fifth `via` still reds this test.
    const DECLARED_CONSUMERS = new Set([
      'generation_view', 'confirmed_facts', 'human_review', 'research_ranking',
    ])
    for (const [key, evidence] of Object.entries(WIRED_FIELD_EVIDENCE)) {
      expect(DECLARED_CONSUMERS.has(evidence.via), `${key} via=${evidence.via}`).toBe(true)
    }
  })

  it('company facts are read ONLY through the confirmed-facts resolver', () => {
    // The whole safety property of §18 in one assertion. Routing a fact field through the
    // generation view would put every researched claim — confirmed or not — into the writer's
    // prompt, because that view is marker-blind (KTD8, KD8).
    for (const [key, evidence] of Object.entries(WIRED_FIELD_EVIDENCE)) {
      if (!key.startsWith('section_20.')) continue
      expect(evidence.via, key).toBe('confirmed_facts')
    }
  })

  it('matches GENERATION_VIEW_FIELD_KEYS exactly — every retained field reaches the agent', () => {
    // THE admission rule as of 2026-08-10: a field survives only if the writer agent is given it
    // as context. The lists stay separate so a must-not-reach-the-agent field is still expressible
    // (§6's voice constraints were one), and ENG-404 U10 wrote exactly such an exception: §18's
    // company facts reach the agent through the confirmed-facts resolver instead, because the
    // generation view is marker-blind and would render unconfirmed claims.
    //
    // The equality therefore holds over the fields that are NOT explicitly routed elsewhere — which
    // keeps the original property intact: forgetting to add a new field to the view still reds
    // this, because a field with no evidence entry at all fails the assertions above.
    const generationViewSpecKeys = [...specFieldKeys()].filter(
      (k) => WIRED_FIELD_EVIDENCE[k]?.via === 'generation_view',
    )
    expect(generationViewSpecKeys.sort()).toEqual([...GENERATION_VIEW_FIELD_KEYS].sort())
  })
})

// ────────────────────────────────────────────────────────────
// Structural assertions
// ────────────────────────────────────────────────────────────

describe('EDITORIAL_GUIDELINE_SECTION_SPEC — structure', () => {
  it('has unique section IDs', () => {
    const ids = EDITORIAL_GUIDELINE_SECTION_SPEC.map((s) => s.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('keeps section numbers gapped, matching the ids stored in every payload', () => {
    // NOT 1–7. Renumbering would orphan every stored guideline, whose field keys embed the
    // section id. The gaps are the record of what ENG-241 removed.
    expect(EDITORIAL_GUIDELINE_SECTION_SPEC.map((s) => s.number)).toEqual([
      '3',
      '4',
      '9',
      '10',
      '14',
      '15',
      '17',
      // 20, not 18: §18's key still exists in 13 stored payloads (audience research, deleted by
      // ENG-241), and reusing the number would have made company facts read that stale data.
      '20',
    ])
  })

  it('has no field-key collisions across sections', () => {
    const allKeys: string[] = []
    for (const section of EDITORIAL_GUIDELINE_SECTION_SPEC) {
      for (const field of section.fields) {
        allKeys.push(field.key)
      }
    }
    expect(new Set(allKeys).size).toBe(allKeys.length)
  })

  it('every field key is dot-prefixed by its section id', () => {
    for (const section of EDITORIAL_GUIDELINE_SECTION_SPEC) {
      for (const field of section.fields) {
        expect(field.key.startsWith(`${section.id}.`)).toBe(true)
      }
    }
  })
})

// ────────────────────────────────────────────────────────────
// Section-specific invariants
// ────────────────────────────────────────────────────────────

describe('EDITORIAL_GUIDELINE_SECTION_SPEC — section-specific rules', () => {
  it('is entirely editable — no read-only, offline-handled or appendix sections survive', () => {
    // §1 metadata, §13 distribution and appendices A–D were the only non-editable kinds, and all
    // three groups were deleted. An operator now edits every field the form shows.
    for (const section of EDITORIAL_GUIDELINE_SECTION_SPEC) {
      expect(section.kind, section.id).toBe('editable')
    }
  })

  it('carries no alwaysMarker and no offline-handled control', () => {
    // The MECHANISM is retained (the validator's stickiness gate, the `needs_tech_only` control),
    // but nothing uses it. Asserting that keeps a future field from quietly reviving §13's shape
    // without the review that would deserve.
    for (const section of EDITORIAL_GUIDELINE_SECTION_SPEC) {
      for (const field of section.fields) {
        expect(field.alwaysMarker, field.key).toBeUndefined()
        expect(field.control, field.key).not.toBe('needs_tech_only')
      }
    }
  })

  it('select / multi_select fields always declare selectOptions', () => {
    for (const section of EDITORIAL_GUIDELINE_SECTION_SPEC) {
      for (const field of section.fields) {
        if (field.control === 'select' || field.control === 'multi_select') {
          expect(field.selectOptions).toBeDefined()
          expect(field.selectOptions!.length).toBeGreaterThan(0)
        }
      }
    }
  })
})

// ────────────────────────────────────────────────────────────
// transitionMarkerOnEdit — full table
// ────────────────────────────────────────────────────────────

describe('transitionMarkerOnEdit — am_inline source', () => {
  const cases: Array<{ from: StatusMarker; to: StatusMarker }> = [
    { from: 'INFERRED', to: 'confirmed by AM' },
    { from: 'INFERRED_NEEDS_VALIDATION', to: 'confirmed by AM' },
    { from: 'DEFAULT_APPLIED', to: 'confirmed by AM' },
    { from: 'NEEDS_INTERVIEW', to: 'confirmed by AM' },
    { from: 'NEEDS_TECH', to: 'NEEDS_TECH' },
    { from: 'confirmed by interview', to: 'confirmed by AM' },
    { from: 'confirmed by AM', to: 'confirmed by AM' },
  ]

  for (const { from, to } of cases) {
    it(`transitions ${from} -> ${to} on am_inline edit`, () => {
      expect(transitionMarkerOnEdit(from, 'am_inline')).toBe(to)
    })
  }
})

describe('transitionMarkerOnEdit — extractor source', () => {
  const cases: Array<{ from: StatusMarker; to: StatusMarker }> = [
    { from: 'INFERRED', to: 'confirmed by interview' },
    { from: 'INFERRED_NEEDS_VALIDATION', to: 'confirmed by interview' },
    { from: 'DEFAULT_APPLIED', to: 'confirmed by interview' },
    { from: 'NEEDS_INTERVIEW', to: 'confirmed by interview' },
    { from: 'NEEDS_TECH', to: 'NEEDS_TECH' },
    { from: 'confirmed by interview', to: 'confirmed by interview' },
    { from: 'confirmed by AM', to: 'confirmed by interview' },
  ]

  for (const { from, to } of cases) {
    it(`transitions ${from} -> ${to} on extractor edit`, () => {
      expect(transitionMarkerOnEdit(from, 'extractor')).toBe(to)
    })
  }
})

describe('transitionMarkerOnEdit — NEEDS_TECH stickiness', () => {
  it('keeps NEEDS_TECH under am_inline', () => {
    expect(transitionMarkerOnEdit('NEEDS_TECH', 'am_inline')).toBe('NEEDS_TECH')
  })

  it('keeps NEEDS_TECH under extractor', () => {
    expect(transitionMarkerOnEdit('NEEDS_TECH', 'extractor')).toBe('NEEDS_TECH')
  })
})
