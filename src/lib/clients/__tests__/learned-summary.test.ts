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


/**
 * ENG-477 — the shape a REAL sample lens actually has.
 *
 * Captured verbatim from the end-to-end run on 2026-09-02 (Torchlight 9). The generator does not
 * write prose sections: it writes a sub-heading, bullets of the form `<claim>: "<evidence>"
 * [sample N]`, then a second sub-heading and a list of open questions for the interview.
 *
 * The previous extractor took "the first sentence" of that, flattened, and put the whole section on
 * screen — headings, citations and a trailing question — on the one screen designed to be read
 * aloud to a client. These cases are that document, so the fixture cannot drift back to a tidy
 * shape the generator never produces.
 */
const REAL_TONE_SECTION = [
  'Observed patterns',
  '- Sentences predominantly short and declarative: "Regulators have been slow." [sample 1] / "Cooling is the harder problem." [sample 2]',
  '- Numeric precision throughout: "roughly 4,000 parcels per depot per day" [sample 1]',
  'Observable signals',
  '- Average sentence length? Short to medium; rarely exceeds 25 words',
  'Avoid',
  '- Exclamation points or emphatic punctuation',
].join('\n')

describe('the voice line, against a real generated lens', () => {
  function voiceOf(section: string): string | null {
    return buildLearnedSummary({
      sampleLensMarkdown: `# Tone & Style\n\n${section}`,
      typicalWords: null,
      ingestRuns: [],
      sampleCount: 0,
    }).voice
  }

  it('takes the CLAIM and leaves the evidence behind', () => {
    expect(voiceOf(REAL_TONE_SECTION)).toBe('Sentences predominantly short and declarative')
  })

  it('does not include the sub-heading', () => {
    // "Observed patterns" is not a markdown heading, so nothing stripped it before.
    expect(voiceOf(REAL_TONE_SECTION)).not.toContain('Observed patterns')
  })

  it('does not include a citation marker', () => {
    expect(voiceOf(REAL_TONE_SECTION)).not.toMatch(/\[sample/i)
  })

  it('does not run past the first bullet', () => {
    expect(voiceOf(REAL_TONE_SECTION)).not.toContain('Numeric precision')
  })

  it('never ends on a question meant for the interviewer', () => {
    // "Average sentence length?" is a prompt for the call, not a description of the client — and
    // the broken version ended the voice line on exactly that.
    const questionsOnly = ['Observable signals', '- Average sentence length?'].join('\n')

    expect(voiceOf(questionsOnly)).toBeNull()
  })

  it('still reads an ordinary prose section', () => {
    // The fix must not require the bullet shape: an older lens, or a hand-edited one, is prose.
    expect(voiceOf('Torchlight is measured and technical. It never oversells.')).toBe(
      'Torchlight is measured and technical.',
    )
  })

  it('keeps a colon that belongs to the sentence', () => {
    // Cutting at every colon would truncate a real answer. Only a colon introducing quoted evidence
    // is a cut point.
    expect(voiceOf('The rule is simple: nothing is published without a source.')).toBe(
      'The rule is simple: nothing is published without a source.',
    )
  })

  it('answers null rather than putting a paragraph on the screen', () => {
    const wall = `- ${'word '.repeat(80)}`

    expect(voiceOf(wall)).toBeNull()
  })
})


/**
 * ENG-477 — an Instagram read that finished PARTIALLY still counts as read.
 *
 * From the end-to-end run: the findings panel said "Read 30 posts from restofworld" while the
 * summary's own source line omitted Instagram. Two lines on one screen disagreeing about whether we
 * had read it, because this read accepted only `completed` and `deriveFindings` accepts `partial`
 * too — as does the board, which renders `partial` as done.
 */
describe('a partial read still counts', () => {
  function sourcesFor(status: string) {
    return buildLearnedSummary({
      sampleLensMarkdown: null,
      typicalWords: null,
      ingestRuns: [{ source_type: 'instagram', status, item_count: 30 }],
      sampleCount: 0,
    }).sources
  }

  it('counts a partial Instagram read', () => {
    expect(sourcesFor('partial')).toEqual([{ label: 'Their Instagram', detail: '30 posts read' }])
  })

  it('still counts a completed one', () => {
    expect(sourcesFor('completed')).toEqual([{ label: 'Their Instagram', detail: '30 posts read' }])
  })

  it('does NOT count a failed or running one', () => {
    // A read that has not finished is not a read. `partial` is terminal; these are not.
    expect(sourcesFor('failed')).toEqual([])
    expect(sourcesFor('running')).toEqual([])
  })
})


/**
 * ENG-477 — the Covers line lists topics, not the interviewer's questions.
 *
 * From the end-to-end run: Torchlight 10's Covers read "Consistent attention to regulatory gaps or
 * inaction · Dominant subjects · Niche or breadth · Recurring frames" — one real topic and three
 * question labels lifted from the lens's "Observable signals" block, on the screen that tells a
 * client what they write about.
 */
describe('the covers line', () => {
  it('stops at the second sub-heading, whatever the labels look like', () => {
    /**
     * The shape that defeated the first fix, captured from Torchlight 10 on 2026-09-02.
     *
     * The first attempt filtered bullets that OPEN WITH A QUESTION. This client's prompts are
     * written with a COLON — "Dominant subjects: Platform economics" — so they read as ordinary
     * claims and sailed through onto the client-facing screen. Punctuation is not the discriminator;
     * the sub-heading is.
     */
    const section = [
      '# Topics Covered',
      '',
      'Observed patterns',
      '- Regulatory lag behind market evolution: "the rules were drafted when" [sample 1]',
      '- Infrastructure constraints in developing markets',
      'Observable signals',
      '- Dominant subjects: Platform economics, infrastructure buildout',
      '- Niche or breadth: Narrow and deep',
      '- Recurring frames: Gap between narrative and reality',
    ].join('\n')

    expect(
      buildLearnedSummary({
        sampleLensMarkdown: section,
        typicalWords: null,
        ingestRuns: [],
        sampleCount: 0,
      }).covers,
    ).toEqual([
      'Regulatory lag behind market evolution',
      'Infrastructure constraints in developing markets',
    ])
  })

  it('drops the interviewer question labels', () => {
    const section = [
      '# Topics Covered',
      '',
      'Observed patterns',
      '- Regulatory lag behind market evolution: "the rules were drafted when" [sample 1]',
      '- Infrastructure constraints in developing markets',
      'Observable signals',
      '- Dominant subjects? Platform economics, infrastructure buildout',
      '- Niche or breadth? Narrow and deep',
      '- Recurring frames? Gap between narrative and reality',
    ].join('\n')

    const covers = buildLearnedSummary({
      sampleLensMarkdown: section,
      typicalWords: null,
      ingestRuns: [],
      sampleCount: 0,
    }).covers

    expect(covers).toEqual([
      'Regulatory lag behind market evolution',
      'Infrastructure constraints in developing markets',
    ])
    expect(covers.join(' ')).not.toMatch(/\?/)
  })
})
