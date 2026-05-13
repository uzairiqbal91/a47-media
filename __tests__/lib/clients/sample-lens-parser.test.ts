/**
 * Tests for `src/lib/clients/sample-lens-parser.ts` (U3).
 *
 * Covers:
 *   - getSampleSectionSlice returns the body after `# Section\n` up to the
 *     next `# ` header.
 *   - getSampleSectionSlice returns null when the section is missing.
 *   - replaceSampleSectionSlice preserves the rest of the document verbatim.
 *   - replaceSampleSectionSlice throws SampleSliceContainsH1Error when the
 *     new slice contains a `# ` line.
 *   - H2/H3 lines inside a slice are preserved (they don't re-partition).
 */
import { describe, it, expect } from 'vitest'
import {
  getSampleSectionSlice,
  replaceSampleSectionSlice,
  SampleSliceContainsH1Error,
} from '@/lib/clients/sample-lens-parser'

const SAMPLE_MD = `# Brand Voice & Personality

### Observed patterns
- Sharp tone: "We don't bury the lede." [sample 1]

### Signals & Uncertainties
- **Observed:** confident voice.

# Target Audience

### Observed patterns
- Operator-focused: "for builders." [sample 2]

# Topics Covered

Business, tech.

# Tone & Style

Punchy.

# Editorial Perspective

Follow the money.

# Content Goals

Help readers act.
`

describe('getSampleSectionSlice', () => {
  it('returns the body of an H1 section up to the next H1', () => {
    const slice = getSampleSectionSlice(SAMPLE_MD, 'Brand Voice & Personality')
    expect(slice).not.toBeNull()
    expect(slice).toContain('Observed patterns')
    expect(slice).toContain("We don't bury the lede.")
    // Must NOT include the next section's content.
    expect(slice).not.toContain('Target Audience')
    expect(slice).not.toContain('Operator-focused')
  })

  it('returns the final section body up to end of document', () => {
    const slice = getSampleSectionSlice(SAMPLE_MD, 'Content Goals')
    expect(slice).not.toBeNull()
    expect(slice).toContain('Help readers act.')
  })

  it('returns the middle section body', () => {
    const slice = getSampleSectionSlice(SAMPLE_MD, 'Tone & Style')
    expect(slice).not.toBeNull()
    expect(slice?.trim()).toBe('Punchy.')
  })

  it('returns null when the section name is not found', () => {
    expect(getSampleSectionSlice(SAMPLE_MD, 'Nonexistent Section')).toBeNull()
  })

  it('escapes regex-significant characters in the section name', () => {
    const md = `# A.B (test)\n\nHello.\n\n# Next\n\nNext body.\n`
    expect(getSampleSectionSlice(md, 'A.B (test)')?.trim()).toBe('Hello.')
  })

  it('does NOT match H2 or H3 headers with the same text', () => {
    const md = `# Real\n\nReal body.\n\n## Real\n\nNot a real H1.\n`
    const slice = getSampleSectionSlice(md, 'Real')
    expect(slice).toContain('Real body.')
    // The H2 with the same name should still be included as part of the H1
    // section's body — H2 doesn't re-partition.
    expect(slice).toContain('## Real')
    expect(slice).toContain('Not a real H1.')
  })
})

describe('replaceSampleSectionSlice', () => {
  it('replaces a section body and preserves the rest of the document', () => {
    const newSlice = 'REWRITTEN BODY\n'
    const out = replaceSampleSectionSlice(
      SAMPLE_MD,
      'Tone & Style',
      newSlice
    )
    expect(out).toContain('REWRITTEN BODY')
    expect(out).not.toContain('Punchy.')
    // Sibling sections must be untouched.
    expect(out).toContain('Help readers act.')
    expect(out).toContain('Follow the money.')
    // The header line must still be there.
    expect(out).toContain('# Tone & Style')
  })

  it('throws SampleSliceContainsH1Error when newSlice contains a `# H1` line', () => {
    expect(() =>
      replaceSampleSectionSlice(
        SAMPLE_MD,
        'Tone & Style',
        'OK paragraph\n\n# Hidden H1\n\nMore.'
      )
    ).toThrow(SampleSliceContainsH1Error)
  })

  it('preserves H2/H3 lines inside newSlice (only ^# triggers the guard)', () => {
    const newSlice = 'OK paragraph\n\n## Subsection\n\nMore.\n'
    const out = replaceSampleSectionSlice(SAMPLE_MD, 'Tone & Style', newSlice)
    expect(out).toContain('## Subsection')
  })

  it('throws Error when the section is not found', () => {
    expect(() =>
      replaceSampleSectionSlice(SAMPLE_MD, 'Nonexistent', 'x')
    ).toThrowError(/Section not found/)
  })

  it('round-trip: replacing with the original slice yields the same document', () => {
    const original = getSampleSectionSlice(SAMPLE_MD, 'Topics Covered')
    expect(original).not.toBeNull()
    const roundtripped = replaceSampleSectionSlice(
      SAMPLE_MD,
      'Topics Covered',
      original as string
    )
    expect(roundtripped).toBe(SAMPLE_MD)
  })
})
