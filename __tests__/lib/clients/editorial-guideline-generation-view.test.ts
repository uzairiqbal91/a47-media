/**
 * Tests for `src/lib/clients/editorial-guideline-generation-view.ts` (U16 · ENG-258 · R46/KTD19).
 *
 * The generation view is everything the guideline contributes to the agent's brand document —
 * which, as of 2026-08-10, is every field the spec carries.
 *
 * ENG-241 LEFT THE FILTER WITH NOTHING TO FILTER
 * ----------------------------------------------
 * This file used to prove the exclusion against §6's voice/style entries, then briefly against
 * §16. Both sections were deleted from the schema, so against the REAL spec the view is now the
 * whole spec and `buildGenerationViewSpec` drops nothing. Asserting "§6 is absent" or "§16 is
 * absent" would be a test that passes because nothing can happen.
 *
 * The filter is still worth keeping and worth testing: the moment the spec carries a field the
 * agent must not read, it is the thing standing between that field and the system prompt. So the
 * exclusion is proven against an INJECTED spec carrying an extra field — the function takes its
 * sections as a parameter precisely so this is possible.
 *
 * Non-vacuity structure (one negative fixture per conjunct; deleting a key from the exported list
 * turns a test red):
 *   - The exported list is pinned against an INDEPENDENT copy — a deleted OR added key fails the
 *     equality.
 *   - Each field carries its own per-key rendering assertion keyed by a sentinel value —
 *     deleting the key from the list removes its field from the view spec and that assertion dies.
 *   - The filter is driven with an injected spec whose extra field IS rendered by the full render
 *     and is NOT rendered by the view — so the absence assertion has something real to catch.
 */
import { describe, it, expect } from 'vitest'
import {
  GENERATION_VIEW_FIELD_KEYS,
  buildGenerationViewSpec,
  renderGuidelineGenerationMarkdown,
} from '@/lib/clients/editorial-guideline-generation-view'
import { renderGuidelineMarkdown } from '@/lib/clients/editorial-guideline-markdown-renderer'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '@/lib/clients/editorial-guideline-schema'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'

/**
 * Independent copy of every field the agent is given, keyed to a distinctive sentinel value the
 * rendered view must carry. Deliberately NOT imported from the module under test — this duplicate
 * is the mutation tripwire: remove a key from `GENERATION_VIEW_FIELD_KEYS` and the set equality
 * below goes red; remove it from here too and the per-key rendering loop still goes red because
 * the view spec no longer carries the field.
 *
 * §15 carries all FOUR fields. It was briefly cut to `red_lines` alone; a smoke test found the
 * other three holding real per-client production standards, and they now reach the writer.
 */
const AGENT_FIELDS: Record<string, string> = {
  'section_3.banned_beats': 'SENTINEL_BANNED_BEAT_crypto_shilling',
  'section_4.ignore_regions': 'SENTINEL_IGNORE_REGION_antarctica',
  'section_9.min_independent_sources': '7777',
  'section_9.anonymous_source_policy': 'SENTINEL_ANON_POLICY_editor_signoff',
  'section_9.correction_policy': 'SENTINEL_CORRECTION_inline_plus_log',
  'section_10.sponsor_sensitive_topics': 'SENTINEL_SPONSOR_TOPIC_acme_fintech',
  'section_10.political_alignment': 'SENTINEL_ALIGNMENT_nonstandard_value',
  'section_10.coi_disclosures': 'SENTINEL_COI_parent_company_holdings',
  'section_14.review_named_entities': 'SENTINEL_REVIEW_ENTITY_sultan',
  'section_14.review_keywords': 'SENTINEL_REVIEW_KEYWORD_lawsuit',
  'section_15.things_we_always_do': 'SENTINEL_ALWAYS_superscript_citation',
  'section_15.things_we_never_do': 'SENTINEL_NEVER_price_predictions',
  'section_15.recurring_operational_rules': 'SENTINEL_RULE_if_x_then_y',
  'section_15.red_lines': 'SENTINEL_RED_LINE_never_identify_minors',
  'section_17.competitors': 'SENTINEL_COMPETITOR_rival_daily',
}

/**
 * An injected spec: the real one plus a section the generation view must NOT carry. Stands in for
 * "a field an operator fills that the agent must not read" — the case the filter exists for, and
 * which the real spec no longer contains.
 */
const EXCLUDED_KEY = 'section_excluded.house_note'
const EXCLUDED_SENTINEL = 'SENTINEL_EXCLUDED_internal_only_note'
const SPEC_WITH_EXCLUDED_FIELD = [
  ...EDITORIAL_GUIDELINE_SECTION_SPEC,
  {
    id: 'section_excluded',
    number: '99',
    title: 'Internal notes',
    kind: 'editable' as const,
    fields: [
      { key: EXCLUDED_KEY, label: 'Internal note', control: 'free_text' as const },
    ],
  },
]

/**
 * A payload carrying EVERY agent field AND the excluded field — the negative fixture.
 * Values are wrapped per control shape: list controls get single-element arrays, everything else
 * the raw string (the renderer stringifies inline values, so the sentinel survives either way).
 */
function fullPayload(): EditorialGuidelinePayload {
  const LIST_CONTROLS = new Set(['multi_string_list', 'multi_select'])
  const controlByKey = new Map<string, string>()
  for (const section of SPEC_WITH_EXCLUDED_FIELD) {
    for (const field of section.fields) controlByKey.set(field.key, field.control)
  }
  const sections: Record<string, { fields: Record<string, { value: unknown; marker: string }> }> =
    {}
  for (const [key, sentinel] of Object.entries({ ...AGENT_FIELDS, [EXCLUDED_KEY]: EXCLUDED_SENTINEL })) {
    const sectionId = key.split('.')[0]
    const control = controlByKey.get(key)
    const value = LIST_CONTROLS.has(control ?? '') ? [sentinel] : sentinel
    sections[sectionId] = sections[sectionId] ?? { fields: {} }
    sections[sectionId].fields[key] = { value, marker: 'confirmed by AM' }
  }
  return {
    schema_version: 1,
    sections,
    question_set: null,
    transcript_draft: null,
    last_extraction_at: null,
  } as unknown as EditorialGuidelinePayload
}

describe('GENERATION_VIEW_FIELD_KEYS', () => {
  it('is exactly the fields the agent is given — no more, no fewer', () => {
    // Sorted-array equality: a deleted key AND an added key both fail.
    expect(Array.from(GENERATION_VIEW_FIELD_KEYS).sort()).toEqual(
      Object.keys(AGENT_FIELDS).sort(),
    )
  })

  it('every key resolves against the real schema spec (no drifted key can silently render nothing)', () => {
    const known = new Set<string>()
    for (const section of EDITORIAL_GUIDELINE_SECTION_SPEC) {
      for (const field of section.fields) known.add(field.key)
    }
    for (const key of GENERATION_VIEW_FIELD_KEYS) {
      expect(known.has(key), `${key} is not declared in EDITORIAL_GUIDELINE_SECTION_SPEC`).toBe(
        true,
      )
    }
  })
})

describe('buildGenerationViewSpec', () => {
  it('keeps exactly the seven sections the spec carries', () => {
    const spec = buildGenerationViewSpec()
    expect(spec.map((s) => s.id)).toEqual([
      'section_3',
      'section_4',
      'section_9',
      'section_10',
      'section_14',
      'section_15',
      'section_17',
    ])
    const fieldCount = spec.reduce((n, s) => n + s.fields.length, 0)
    expect(fieldCount).toBe(GENERATION_VIEW_FIELD_KEYS.length)
  })

  it('drops a section whose fields are all outside the list, rather than emitting it empty', () => {
    // Against the real spec this filter is currently an identity function — ENG-241 left no field
    // an operator fills that the agent ignores. Driven with an injected spec, it still filters.
    const spec = buildGenerationViewSpec(SPEC_WITH_EXCLUDED_FIELD)
    expect(spec.map((s) => s.id)).not.toContain('section_excluded')
    expect(spec.reduce((n, s) => n + s.fields.length, 0)).toBe(GENERATION_VIEW_FIELD_KEYS.length)
  })

  it('derives from the passed spec (labels/controls flow through, never hand-copied)', () => {
    const spec = buildGenerationViewSpec()
    for (const section of spec) {
      const original = EDITORIAL_GUIDELINE_SECTION_SPEC.find((s) => s.id === section.id)
      expect(original).toBeDefined()
      for (const field of section.fields) {
        const originalField = original?.fields.find((f) => f.key === field.key)
        expect(originalField, `${field.key} missing from the schema spec`).toBeDefined()
        expect(field).toBe(originalField) // same descriptor object, not a copy that can drift
      }
    }
  })
})

describe('renderGuidelineGenerationMarkdown', () => {
  const payload = fullPayload()
  const view = renderGuidelineGenerationMarkdown(payload, SPEC_WITH_EXCLUDED_FIELD)
  const full = renderGuidelineMarkdown(payload, SPEC_WITH_EXCLUDED_FIELD)

  it('carries every field the agent is given (per-key: deleting a key from the list turns this red)', () => {
    for (const [key, sentinel] of Object.entries(AGENT_FIELDS)) {
      expect(view, `generation view lost ${key}`).toContain(sentinel)
    }
  })

  it('carries NO field outside the list — and the full render of the SAME payload carries it (negative fixture)', () => {
    // The fixture is live: the full render proves the value renders SOMEWHERE...
    expect(
      full,
      'fixture for the excluded field never rendered — absence assertion would be vacuous',
    ).toContain(EXCLUDED_SENTINEL)
    // ...and the view proves it never reaches generation.
    expect(view, 'generation view leaked the excluded field').not.toContain(EXCLUDED_SENTINEL)
    // The section heading itself is gone too, not just its value.
    expect(full).toContain('Internal notes')
    expect(view).not.toContain('Internal notes')
  })

  it('is purely subtractive: every line of the view appears verbatim in the full render', () => {
    const fullLines = new Set(full.split('\n'))
    for (const line of view.split('\n')) {
      if (line.trim().length === 0) continue
      expect(fullLines.has(line), `view line not in full render: ${line}`).toBe(true)
    }
  })

  it('renders blank (whitespace-only) when no agent field is populated — the case the loader maps to "no guideline", never to the full render', () => {
    const empty: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {
        // A payload carrying only a key the spec does not declare — the realistic shape of a
        // pre-ENG-241 guideline nobody has re-answered yet.
        section_6: {
          fields: {
            'section_6.max_sentence_length': { value: 30, marker: 'DEFAULT_APPLIED' },
          },
        },
      },
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    } as unknown as EditorialGuidelinePayload
    expect(renderGuidelineGenerationMarkdown(empty).trim()).toBe('')
  })
})
