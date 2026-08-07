/**
 * `buildLensVoiceBrief` (U13 · ENG-257) — the ONE bounded brand-voice brief for small prompt
 * slots (graphic imagery, video storyboard `<BRAND_VOICE>`).
 *
 * What these tests pin, and the mutation each one kills:
 *   - the assembly runs FIRST and unconditionally (a card_summary present on a row whose SELECT
 *    omitted `lens_type` must still throw — reordering the reads would dodge it);
 *   - the budget is DERIVED and every source is cut to it at a boundary, never mid-token;
 *   - the R10 fallback yields a NON-EMPTY voice for a lens missing the old four payload keys,
 *     while an EMPTY payload yields null, not six "(Not yet defined)" headings;
 *   - a truncation that would tear the fidelity-sample containment drops the fragment instead
 *     of shipping an unclosed wrapper (and an intact wrapper that fits stays intact).
 */
import { describe, it, expect } from 'vitest'
import {
  buildLensVoiceBrief,
  LENS_BRIEF_HEADROOM,
  LENS_BRIEF_MAX_CHARS,
  LONGEST_LIVE_CARD_SUMMARY_CHARS,
} from '@/lib/lens/lens-brief'
import {
  assembleLens,
  LENS_DOCUMENT_MAX_CHARS,
  LensBudgetExceededError,
} from '@/lib/lens/lens-assembly'
import { clampToBoundary } from '@/lib/brand/brand-brief'
import { FIDELITY_SAMPLE_HEADING, FIDELITY_SAMPLE_TAG } from '@/lib/lens/fidelity-sample'

// The real shape from a production lens payload (xyz-2): card_summary is a JSON *string*.
const CARD_SUMMARY = JSON.stringify({
  tone: 'Rapid-fire, factual, emoji-marked',
  topics: ['AI industry strategy', 'Cultural impact', 'Technical developments'],
  summary: 'Curated AI industry intelligence for professionals tracking the field.',
  audience: 'AI-curious professionals without deep technical expertise',
})

/** A plain markdown document of complete numbered lines — boundary cuts are checkable. */
function linedDocument(lines: number): string {
  return Array.from(
    { length: lines },
    (_v, i) => `Guidance line ${i + 1} about the publication voice.`,
  ).join('\n')
}

describe('the budget is derived, not written (KTD3 convention)', () => {
  it('derives LENS_BRIEF_MAX_CHARS from the measured card summary × headroom', () => {
    // The relationship, not the value — a future re-measurement cannot leave the cap behind.
    expect(LENS_BRIEF_MAX_CHARS).toBe(
      Math.ceil(LONGEST_LIVE_CARD_SUMMARY_CHARS * LENS_BRIEF_HEADROOM),
    )
  })

  it('a brief budget is strictly smaller than a document budget', () => {
    expect(LENS_BRIEF_MAX_CHARS).toBeLessThan(LENS_DOCUMENT_MAX_CHARS)
  })

  it('the longest live card summary fits the budget whole — the anchor of the derivation', () => {
    const card = { summary: 'y'.repeat(LONGEST_LIVE_CARD_SUMMARY_CHARS) }
    const brief = buildLensVoiceBrief({ lens_type: 'master', json_payload: { card_summary: card } })!
    // `In short: ` label + the full summary — nothing cut.
    expect(brief).toContain('y'.repeat(LONGEST_LIVE_CARD_SUMMARY_CHARS))
  })
})

describe('card_summary is the preferred source', () => {
  it('renders the JSON-string shape as readable lines, not raw JSON', () => {
    const brief = buildLensVoiceBrief({
      lens_type: 'master',
      json_payload: { card_summary: CARD_SUMMARY },
    })!
    expect(brief).toContain('Rapid-fire')
    expect(brief).toContain('AI-curious professionals')
    expect(brief).not.toContain('{')
    expect(brief).not.toContain('\\"')
    expect(brief).toMatch(/^Tone: /m)
  })

  it('reads the jsonb OBJECT shape too — production carries both', () => {
    const asObject = {
      tone: 'Urgent · Observational · Fast-paced',
      topics: ['AI Industry', 'Policy & Regulation'],
      summary: 'Curated AI industry intelligence in rapid-fire updates.',
      audience: 'AI-curious professionals',
    }
    const brief = buildLensVoiceBrief({
      lens_type: 'master',
      json_payload: { card_summary: asObject },
    })
    expect(brief).not.toBeNull()
    expect(brief).toContain('Urgent · Observational')
    expect(brief).toContain('AI Industry, Policy & Regulation')
  })

  it('beats the full document when both exist — compact and purpose-built wins', () => {
    const brief = buildLensVoiceBrief({
      lens_type: 'master',
      json_payload: {
        card_summary: CARD_SUMMARY,
        master_lens_md: '# The Document\n\nDOCUMENT_ONLY_SENTINEL prose.',
      },
    })!
    expect(brief).toContain('Rapid-fire')
    expect(brief).not.toContain('DOCUMENT_ONLY_SENTINEL')
  })

  it('an over-long card summary is still cut to the budget, at a boundary', () => {
    const card = {
      summary: Array.from({ length: 200 }, (_v, i) => `Clause ${i + 1} of the summary.`).join(' '),
    }
    const brief = buildLensVoiceBrief({ lens_type: 'master', json_payload: { card_summary: card } })!
    expect(brief.length).toBeLessThanOrEqual(LENS_BRIEF_MAX_CHARS)
    expect(brief).toMatch(/\.$/) // sentence boundary, not a mid-token cut
  })

  it('an unknown-keyed card_summary is not rendered as "[object Object]"', () => {
    const brief = buildLensVoiceBrief({
      lens_type: 'master',
      json_payload: { card_summary: { unexpected: 'shape' }, tone_style: 'Short sentences.' },
    })!
    expect(brief).not.toContain('[object Object]')
    // It falls through to the assembled reconstruction, which carries the tone_style field.
    expect(brief).toContain('Short sentences.')
  })
})

describe('the assembled document is the fallback corpus', () => {
  it('takes the HEAD of the document, cut at a line boundary, within the budget', () => {
    const doc = linedDocument(60) // ~2,800 chars — over budget, made of complete lines
    const brief = buildLensVoiceBrief({
      lens_type: 'sample',
      json_payload: { sample_lens_md: doc },
    })!
    expect(brief.length).toBeLessThanOrEqual(LENS_BRIEF_MAX_CHARS)
    expect(brief.startsWith('Guidance line 1 ')).toBe(true)
    // A boundary cut: the brief is a prefix of the document ending on a complete line.
    expect(doc.startsWith(brief)).toBe(true)
    expect(brief).toMatch(/voice\.$/)
  })

  it('never cuts mid-token even in unbroken prose', () => {
    const vocabulary = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel']
    const doc = Array.from({ length: 400 }, (_v, i) => vocabulary[i % vocabulary.length]).join(' ')
    const brief = buildLensVoiceBrief({
      lens_type: 'sample',
      json_payload: { sample_lens_md: doc },
    })!
    expect(brief.length).toBeLessThanOrEqual(LENS_BRIEF_MAX_CHARS)
    for (const token of brief.split(/\s+/).filter(Boolean)) {
      expect(vocabulary).toContain(token)
    }
  })

  it('R10: a lens missing the four old payload keys still yields a NON-EMPTY voice', () => {
    // The graphic path's hand-rolled builder returned '' for this shape — the defect U13 closes.
    const brief = buildLensVoiceBrief({
      lens_type: 'master',
      json_payload: { topics_covered: 'Fintech regulation in the GCC.', content_goals: 'Authority.' },
    })!
    expect(brief).toContain('Fintech regulation in the GCC.')
  })

  it('an EMPTY payload yields null — never six "(Not yet defined)" headings', () => {
    const brief = buildLensVoiceBrief({ lens_type: 'master', json_payload: {} })
    expect(brief).toBeNull()
  })

  // ─── Round 2: the gate is CONTENT-typed, not presence-typed ───
  // `looksLikeLensData` counts an EMPTY string as lens data, so a blank-fielded payload passed
  // the old gate and shipped six "(Not yet defined)" scaffold headings as the brand voice —
  // while ALSO shadowing the legacy-guidelines rung below it. One fixture per conjunct of the
  // replacement predicate (string-typed · non-empty · post-trim).

  it('a payload whose lens fields are all EMPTY STRINGS yields null — scaffold is not a voice', () => {
    expect(
      buildLensVoiceBrief({
        lens_type: 'master',
        json_payload: { brand_voice: '', tone_style: '' },
      }),
    ).toBeNull()
  })

  it('a whitespace-only lens field is empty too — the gate trims before judging', () => {
    expect(
      buildLensVoiceBrief({ lens_type: 'master', json_payload: { brand_voice: '   \n ' } }),
    ).toBeNull()
  })

  // (The predicate's string-typed conjunct is pinned in lens-assembly.test.ts on
  // hasSubstantiveLensData directly — exercising it through the brief crashes first in the
  // FROZEN pre-U2 reconstruction, which `assembleLens` runs before the gate by design.)

  it('scaffold-only falls THROUGH to the legacy rung instead of shadowing it', () => {
    expect(
      buildLensVoiceBrief(
        { lens_type: 'master', json_payload: { brand_voice: '' } },
        { legacyGuidelines: 'Always cite the regulator.' },
      ),
    ).toBe('Always cite the regulator.')
  })
})

describe('the fidelity-sample containment is never shipped torn', () => {
  const sampleSection = (body: string) => `${FIDELITY_SAMPLE_HEADING}\n\n${body}`
  const OPEN_TAG = `<${FIDELITY_SAMPLE_TAG}>`
  const CLOSE_TAG = `</${FIDELITY_SAMPLE_TAG}>`

  /** The naive budget window — what a plain boundary clamp with NO back-off would ship. */
  const naiveWindow = (doc: string) =>
    clampToBoundary(
      assembleLens({ lens_type: 'master', json_payload: { master_lens_md: doc } }).text,
      LENS_BRIEF_MAX_CHARS,
    )

  it('drops the fragment when the budget boundary falls inside the contained block', () => {
    const prefix = linedDocument(15) // ~700 chars of real guidance
    const doc = `${prefix}\n\n${sampleSection('Sample sentence. '.repeat(40))}`
    const brief = buildLensVoiceBrief({
      lens_type: 'master',
      json_payload: { master_lens_md: doc },
    })!
    expect(brief).not.toContain(`<${FIDELITY_SAMPLE_TAG}`)
    expect(brief).not.toContain(FIDELITY_SAMPLE_HEADING)
    expect(brief).not.toContain('STYLE DEMONSTRATION')
    expect(brief.startsWith('Guidance line 1 ')).toBe(true)
  })

  it('drops the fragment when the OPEN TAG itself is inside the budget window (round 2)', () => {
    // Round 1's only torn fixture put ~1,100 chars of prefix+heading+instruction before the
    // wrapper, so the cut always landed in the INSTRUCTION and the open tag never entered the
    // window — the promised property was never asserted where it matters. This prefix is short
    // enough that the cut lands INSIDE the wrapped body.
    const prefix = linedDocument(6) // ~270 chars
    const doc = `${prefix}\n\n${sampleSection('Sample sentence. '.repeat(80))}`
    // Precondition, asserted not assumed: the naive window really does hold an unclosed open tag.
    const naive = naiveWindow(doc)
    expect(naive).toContain(OPEN_TAG)
    expect(naive).not.toContain(CLOSE_TAG)

    const brief = buildLensVoiceBrief({
      lens_type: 'master',
      json_payload: { master_lens_md: doc },
    })!
    expect(brief).not.toContain(`<${FIDELITY_SAMPLE_TAG}`)
    expect(brief).not.toContain(FIDELITY_SAMPLE_HEADING)
    expect(brief).not.toContain('STYLE DEMONSTRATION')
    expect(brief.startsWith('Guidance line 1 ')).toBe(true)
  })

  it('an in-body heading LITERAL cannot fool the back-off — the cut is keyed on the TAG (round 2)', () => {
    // The round-1 back-off cut at `lastIndexOf(heading)`. A heading literal inside the sample
    // body (kept as content by the assembly's fence-aware scan) sits AFTER the open tag, so
    // that cut landed IN-BODY and shipped the open tag + instruction with no close — the exact
    // torn state the back-off exists to prevent. The fixed clamp searches the WRAPPER TAGS.
    const body =
      'Sample sentence. '.repeat(10) +
      `\n\n\`\`\`\n${FIDELITY_SAMPLE_HEADING}\n\`\`\`\n\n` +
      'Sample sentence. '.repeat(80)
    const doc = `Voice guidance up top.\n\n${sampleSection(body)}`

    // Preconditions, asserted not assumed: the naive window holds the open tag, NO close, and a
    // heading literal AFTER the open tag — the shape that defeated the heading-keyed cut.
    const naive = naiveWindow(doc)
    const openIdx = naive.indexOf(OPEN_TAG)
    expect(openIdx).toBeGreaterThan(-1)
    expect(naive).not.toContain(CLOSE_TAG)
    expect(naive.lastIndexOf(FIDELITY_SAMPLE_HEADING)).toBeGreaterThan(openIdx)

    const brief = buildLensVoiceBrief({
      lens_type: 'master',
      json_payload: { master_lens_md: doc },
    })!
    expect(brief).not.toContain(`<${FIDELITY_SAMPLE_TAG}`)
    expect(brief).not.toContain('STYLE DEMONSTRATION')
    expect(brief).toBe('Voice guidance up top.')
  })

  it('keeps the wrapper INTACT when the whole contained block fits the budget', () => {
    const doc = `Voice guidance up top.\n\n${sampleSection('A short illustrative paragraph.')}`
    const brief = buildLensVoiceBrief({
      lens_type: 'master',
      json_payload: { master_lens_md: doc },
    })!
    expect(brief).toContain(`<${FIDELITY_SAMPLE_TAG}>`)
    expect(brief).toContain(`</${FIDELITY_SAMPLE_TAG}>`)
  })

  it('a complete wrapper whose body carries a heading literal is NOT cut — close-after-heading is checked', () => {
    // The mirror negative for the tag-keyed loop's second check: a heading literal inside a
    // block that DID fit whole must not trigger the fragment-drop.
    const body = `Short sample.\n\n\`\`\`\n${FIDELITY_SAMPLE_HEADING}\n\`\`\``
    const doc = `Voice guidance up top.\n\n${sampleSection(body)}`
    const brief = buildLensVoiceBrief({
      lens_type: 'master',
      json_payload: { master_lens_md: doc },
    })!
    expect(brief).toContain(`<${FIDELITY_SAMPLE_TAG}>`)
    expect(brief).toContain(`</${FIDELITY_SAMPLE_TAG}>`)
  })
})

describe('the legacy ladder and the null contract', () => {
  it('honours a workspace that actually filled in the legacy column', () => {
    const brief = buildLensVoiceBrief(
      { lens_type: 'master', json_payload: {} },
      { legacyGuidelines: 'Always cite the regulator.' },
    )
    expect(brief).toBe('Always cite the regulator.')
  })

  it('uses legacy guidelines when there is no version at all', () => {
    expect(buildLensVoiceBrief(null, { legacyGuidelines: 'House style: terse.' })).toBe(
      'House style: terse.',
    )
  })

  it('returns null — never an empty string — when nothing is configured', () => {
    expect(buildLensVoiceBrief(null)).toBeNull()
    expect(buildLensVoiceBrief(null, { legacyGuidelines: '   ' })).toBeNull()
    expect(buildLensVoiceBrief({ lens_type: 'master', json_payload: null })).toBeNull()
  })
})

describe('the assembly runs first, unconditionally — its loud failures fire here too', () => {
  it('throws on a row whose SELECT omitted lens_type, EVEN when card_summary is present', () => {
    // The order is the guard: reading card_summary before the assembly would let a narrowed
    // select ship briefs forever while the document path silently could not run.
    expect(() =>
      buildLensVoiceBrief({ json_payload: { card_summary: CARD_SUMMARY } }),
    ).toThrow(/lens_type/)
  })

  it('throws LensBudgetExceededError on an over-budget document, EVEN when card_summary is present', () => {
    expect(() =>
      buildLensVoiceBrief({
        lens_type: 'sample',
        json_payload: {
          card_summary: CARD_SUMMARY,
          sample_lens_md: 'x'.repeat(LENS_DOCUMENT_MAX_CHARS + 1),
        },
      }),
    ).toThrow(LensBudgetExceededError)
  })
})
