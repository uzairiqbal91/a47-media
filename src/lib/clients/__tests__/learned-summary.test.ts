import { describe, expect, it } from 'vitest'

import { buildLearnedSummary, summaryHasContent } from '../learned-summary'

/**
 * ENG-477 screen 2 — the short read-back.
 *
 * The assertions worth having are about HONESTY rather than formatting: a field that cannot be read
 * must come back null rather than filled with something plausible, and the counts must not
 * double-count a re-ingest — a client shown "84 pages read" for a 42-page site stops believing the
 * screen, and there is a client watching it.
 */

const LENS = [
  '# Brand Voice & Personality',
  '',
  'Torchlight is measured and technical. It never oversells.',
  '',
  '# Target Audience',
  '',
  'Enterprise infrastructure buyers. Mostly technical leads.',
  '',
  '# Topics Covered',
  '',
  '- AI infrastructure: capacity, cost and procurement',
  '- Enterprise buying cycles',
  '- Model evaluation',
  '- Data centre economics',
  '- Regulation',
  '',
  '# Tone & Style',
  '',
  // Phrased the way `deriveConstraintsFromLens` actually detects a prohibition — subject, then
  // "never … in the body". Its strictness is deliberate (a bare "exclamation marks" appears in
  // lenses that PERMIT them), so a fixture that reads naturally but does not match would be
  // testing a summary this extraction never produces.
  'Dry, declarative sentences. Exclamation marks never appear in the body.',
].join('\n')

function input(overrides: Partial<Parameters<typeof buildLearnedSummary>[0]> = {}) {
  return {
    sampleLensMarkdown: LENS,
    typicalWords: 1_100,
    ingestRuns: [
      { source_type: 'website', status: 'completed', item_count: 42 },
      { source_type: 'instagram', status: 'completed', item_count: 30 },
    ],
    sampleCount: 3,
    ...overrides,
  }
}

describe('what it reads out of the lens', () => {
  it('takes the voice from Tone & Style, not Brand Voice, when both exist', () => {
    // Tone & Style is the section that answers "how do they sound". Brand Voice is the fallback for
    // an older generation that put the same answer there.
    expect(buildLearnedSummary(input()).voice).toBe(
      'Dry, declarative sentences.',
    )
  })

  it('falls back to Brand Voice when there is no Tone & Style', () => {
    const withoutTone = LENS.slice(0, LENS.indexOf('# Tone & Style'))

    expect(buildLearnedSummary(input({ sampleLensMarkdown: withoutTone })).voice).toBe(
      'Torchlight is measured and technical.',
    )
  })

  it('caps the topics — this is read aloud, not scrolled', () => {
    const summary = buildLearnedSummary(input())

    expect(summary.covers).toEqual([
      'AI infrastructure',
      'Enterprise buying cycles',
      'Model evaluation',
      'Data centre economics',
    ])
  })

  it('reads topics written as one comma-separated line, not only as bullets', () => {
    // Both shapes occur in real lenses. A bullets-only reader produced an empty topic list for
    // every client whose lens used the prose form.
    const prose = '# Topics Covered\n\nAI infrastructure, enterprise buying, regulation'

    expect(buildLearnedSummary(input({ sampleLensMarkdown: prose })).covers).toEqual([
      'AI infrastructure',
      'enterprise buying',
      'regulation',
    ])
  })

  it('says nothing rather than guessing when the read has not finished', () => {
    const summary = buildLearnedSummary(input({ sampleLensMarkdown: null, typicalWords: null }))

    expect(summary.voice).toBeNull()
    expect(summary.audience).toBeNull()
    expect(summary.covers).toEqual([])
    expect(summary.never).toEqual([])
    expect(summaryHasContent(summary)).toBe(false)
  })
})

describe('what it says was read', () => {
  it('counts the samples, the pages and the posts', () => {
    expect(buildLearnedSummary(input()).sources).toEqual([
      { label: 'Their writing', detail: '3 pieces read' },
      { label: 'Their website', detail: '42 pages read' },
      { label: 'Their Instagram', detail: '30 posts read' },
    ])
  })

  it('does NOT sum two runs of the same source', () => {
    // A re-ingest would otherwise report "84 pages read" for a 42-page site — the kind of number an
    // operator spots instantly and never trusts again.
    const summary = buildLearnedSummary(
      input({
        ingestRuns: [
          { source_type: 'website', status: 'completed', item_count: 42 },
          { source_type: 'website', status: 'completed', item_count: 42 },
        ],
      }),
    )

    expect(summary.sources).toEqual([
      { label: 'Their writing', detail: '3 pieces read' },
      { label: 'Their website', detail: '42 pages read' },
    ])
  })

  it('leaves out a source that failed', () => {
    const summary = buildLearnedSummary(
      input({
        ingestRuns: [{ source_type: 'website', status: 'failed', item_count: 0 }],
        sampleCount: 0,
      }),
    )

    expect(summary.sources).toEqual([])
  })

  it('singularises one of a thing', () => {
    const summary = buildLearnedSummary(
      input({
        sampleCount: 1,
        ingestRuns: [{ source_type: 'website', status: 'completed', item_count: 1 }],
      }),
    )

    expect(summary.sources).toEqual([
      { label: 'Their writing', detail: '1 piece read' },
      { label: 'Their website', detail: '1 page read' },
    ])
  })
})

describe('what it says they never do', () => {
  it('comes from the same extraction that pre-fills the writing limits', () => {
    // Shared on purpose: a client told "never uses exclamation marks" here and then shown an
    // unticked exclamation rule two screens later has been shown two beliefs about themselves.
    expect(buildLearnedSummary(input()).never).toContain('Uses exclamation marks')
  })
})
