/**
 * Tests for `src/lib/clients/editorial-guideline-generation-view.ts` (U16 · ENG-258 · R46/KTD19).
 *
 * The generation view is the twelve asserted business rules the guideline may contribute to the
 * agent's brand document; everything else — §6's voice/style entries above all — must be absent,
 * because voice reaches the agent through the lens only.
 *
 * Non-vacuity structure (one negative fixture per conjunct; deleting a key from the exported list
 * turns a test red):
 *   - The exported list is pinned against an INDEPENDENT copy of the twelve — a deleted OR added
 *     key fails the equality.
 *   - Each of the twelve carries its own per-key rendering assertion keyed by a sentinel value —
 *     deleting the key from the list removes its field from the view spec and that assertion dies.
 *   - The §6 exclusions are asserted absent from the view AND present in the FULL render of the
 *     same payload — proving the fixture actually carries them (a fixture that never rendered
 *     them anywhere would make the absence assertions vacuous).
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
 * Independent copy of the twelve (R46's "v1 R1 twelve"), keyed to a distinctive sentinel value the
 * rendered view must carry. Deliberately NOT imported from the module under test — this duplicate
 * is the mutation tripwire: remove a key from `GENERATION_VIEW_FIELD_KEYS` and the set equality
 * below goes red; remove it from here too and the per-key rendering loop still goes red because
 * the view spec no longer carries the field.
 */
const THE_TWELVE: Record<string, string> = {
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
  'section_15.red_lines': 'SENTINEL_RED_LINE_never_identify_minors',
  'section_17.competitors': 'SENTINEL_COMPETITOR_rival_daily',
}

/** §6 style entries that must NEVER reach the generation view (the lens owns voice). */
const SECTION_6_STYLE_ENTRIES: Record<string, string> = {
  // Distinctive numerals — a bare '30'/'4' would collide with section numbering in headings.
  'section_6.max_sentence_length': '30303',
  'section_6.max_paragraph_length': '40404',
  'section_6.headline_word_count_target': 'SENTINEL_HEADLINE_TARGET_8_to_12',
  'section_6.global_llm_tic_ban_list': 'SENTINEL_TIC_BAN_delve_tapestry',
}

/**
 * A payload carrying ALL twelve asserted fields AND the §6 style entries — the negative fixture.
 * Values are wrapped per control shape: list controls get single-element arrays, everything else
 * the raw string (the renderer stringifies inline values, so the sentinel survives either way).
 */
function fullPayload(): EditorialGuidelinePayload {
  const LIST_CONTROLS = new Set(['multi_string_list', 'multi_select'])
  const controlByKey = new Map<string, string>()
  for (const section of EDITORIAL_GUIDELINE_SECTION_SPEC) {
    for (const field of section.fields) controlByKey.set(field.key, field.control)
  }
  const sections: Record<string, { fields: Record<string, { value: unknown; marker: string }> }> =
    {}
  for (const [key, sentinel] of Object.entries({ ...THE_TWELVE, ...SECTION_6_STYLE_ENTRIES })) {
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
  it('is exactly the twelve asserted business rules — no more, no fewer', () => {
    // Sorted-array equality: a deleted key AND an added key both fail.
    expect(Array.from(GENERATION_VIEW_FIELD_KEYS).sort()).toEqual(
      Object.keys(THE_TWELVE).sort(),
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
  it('keeps exactly the seven sections that carry asserted rules, dropping empty ones', () => {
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
  const view = renderGuidelineGenerationMarkdown(payload)
  const full = renderGuidelineMarkdown(payload)

  it('carries every one of the twelve asserted fields (per-key: deleting a key from the list turns this red)', () => {
    for (const [key, sentinel] of Object.entries(THE_TWELVE)) {
      expect(view, `generation view lost ${key}`).toContain(sentinel)
    }
  })

  it('carries NONE of §6\'s style entries — and the full render of the SAME payload carries each (negative fixture per conjunct)', () => {
    for (const [key, sentinel] of Object.entries(SECTION_6_STYLE_ENTRIES)) {
      // The fixture is live: the full render proves the value renders SOMEWHERE...
      expect(full, `fixture for ${key} never rendered — absence assertion would be vacuous`).toContain(
        sentinel,
      )
      // ...and the view proves it never reaches generation.
      expect(view, `generation view leaked ${key}`).not.toContain(sentinel)
    }
    // The section heading itself is gone too, not just its values.
    expect(full).toContain('Voice operational constraints')
    expect(view).not.toContain('Voice operational constraints')
  })

  it('is purely subtractive: every line of the view appears verbatim in the full render', () => {
    const fullLines = new Set(full.split('\n'))
    for (const line of view.split('\n')) {
      if (line.trim().length === 0) continue
      expect(fullLines.has(line), `view line not in full render: ${line}`).toBe(true)
    }
  })

  it('renders blank (whitespace-only) when none of the twelve are populated — the case the loader maps to "no guideline", never to the full render', () => {
    const empty: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {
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
