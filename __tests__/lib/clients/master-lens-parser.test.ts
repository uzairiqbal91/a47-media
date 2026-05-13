/**
 * Tests for `src/lib/clients/master-lens-parser.ts` (U7).
 *
 * The parser is best-effort enrichment over markdown the validator has
 * already cleared. We assert:
 *   - extracts the 6 LensData fields from H2 sections
 *   - parses Card Summary bullets
 *   - parses metadata table key/value rows
 *   - pulls the conflicts counter from the metadata table
 *   - returns reasonable defaults for malformed inputs (never throws)
 */
import { describe, it, expect } from 'vitest'
import {
  parseMasterMarkdown,
  getSectionSlice,
  replaceSectionSlice,
  SliceContainsH2Error,
  CARD_SUMMARY_SECTION,
} from '@/lib/clients/master-lens-parser'

const FULL_MD = `# Acme Daily — Brand Voice & Editorial Profile

> **Card Summary**
> - **Tone:** Sharp, plain
> - **Topics:** Business · Tech · Markets
> - **Audience:** Mid-market operators
> - **Editorial perspective:** Follow the money
> - **Primary success metric:** Forward to a colleague
> - **Summary:** Operator-grade business intelligence.

---

## Brand Voice & Personality

> "We don't bury the lede."
> — Sarah, onboarding interview

Acme is confident and conversational. Voice paragraph one.

Voice paragraph two.

---

## Target Audience

> "Mid-market operators."
> — Sarah, onboarding interview

Operators making decisions on real spend.

---

## Topics Covered

> "Money, power, taste."
> — Sarah, onboarding interview

Business news, technology, markets, occasional culture.

---

## Tone & Style

> "Sharp, plain English."
> — Sarah, onboarding interview

Short paragraphs. No jargon. Structural labels.

---

## Editorial Perspective

> "Follow the money."
> — Sarah, onboarding interview

Operator-led, not investor-led.

---

## Content Goals

> "Forward to a colleague."
> — Sarah, onboarding interview

Educate. Signal taste. Convert.

---

## Voice Fidelity Sample

> If a major retailer announced a fulfillment pivot, consider the cascade.

---

## Metadata

| Field | Value |
|---|---|
| Generated at | 2026-05-11T00:00:00Z |
| Publication | Acme Daily |
| Conflicts resolved (samples won) | 4 |
| Sections with verbatim quote | 6 of 6 |
| Definitive | ⏳ Pending |
`

describe('parseMasterMarkdown', () => {
  it('extracts all 6 LensData fields from H2 sections', () => {
    const parsed = parseMasterMarkdown(FULL_MD)
    expect(parsed.lensData.brand_voice).toContain('Acme is confident')
    expect(parsed.lensData.brand_voice).toContain('Voice paragraph two')
    expect(parsed.lensData.target_audience).toContain('Operators making decisions')
    expect(parsed.lensData.topics_covered).toContain('Business news')
    expect(parsed.lensData.tone_style).toContain('Short paragraphs')
    expect(parsed.lensData.editorial_perspective).toContain('Operator-led')
    expect(parsed.lensData.content_goals).toContain('Educate.')
  })

  it('strips the leading blockquote signature from each section body', () => {
    const parsed = parseMasterMarkdown(FULL_MD)
    // The blockquote line should NOT leak into the body text.
    expect(parsed.lensData.brand_voice).not.toContain('bury the lede')
    expect(parsed.lensData.brand_voice).not.toContain('— Sarah')
  })

  it('extracts signature quotes per section', () => {
    const parsed = parseMasterMarkdown(FULL_MD)
    expect(parsed.signatureQuotes['Brand Voice & Personality']).toBe(
      "We don't bury the lede."
    )
    expect(parsed.signatureQuotes['Editorial Perspective']).toBe(
      'Follow the money.'
    )
  })

  it('parses Card Summary bullets', () => {
    const parsed = parseMasterMarkdown(FULL_MD)
    expect(parsed.cardSummary).not.toBeNull()
    expect(parsed.cardSummary?.tone).toBe('Sharp, plain')
    expect(parsed.cardSummary?.audience).toBe('Mid-market operators')
    expect(parsed.cardSummary?.topics).toEqual(['Business', 'Tech', 'Markets'])
    expect(parsed.cardSummary?.summary).toContain('Operator-grade')
  })

  it('returns null cardSummary when blockquote is missing', () => {
    const md = FULL_MD.replace('> **Card Summary**', '')
    const parsed = parseMasterMarkdown(md)
    expect(parsed.cardSummary).toBeNull()
  })

  it('extracts fidelity sample paragraph', () => {
    const parsed = parseMasterMarkdown(FULL_MD)
    expect(parsed.fidelitySample).toContain('major retailer announced')
  })

  it('parses the metadata table into key/value pairs', () => {
    const parsed = parseMasterMarkdown(FULL_MD)
    expect(parsed.metadataTable['Generated at']).toBe('2026-05-11T00:00:00Z')
    expect(parsed.metadataTable['Publication']).toBe('Acme Daily')
    expect(parsed.metadataTable['Conflicts resolved (samples won)']).toBe('4')
  })

  it('extracts the conflicts counter as a number', () => {
    const parsed = parseMasterMarkdown(FULL_MD)
    expect(parsed.conflictsResolvedSamplesWon).toBe(4)
  })

  it('defaults conflicts counter to 0 when row is absent', () => {
    const md = FULL_MD.replace(
      '| Conflicts resolved (samples won) | 4 |',
      ''
    )
    const parsed = parseMasterMarkdown(md)
    expect(parsed.conflictsResolvedSamplesWon).toBe(0)
  })

  it('never throws on completely malformed input', () => {
    expect(() => parseMasterMarkdown('')).not.toThrow()
    expect(() => parseMasterMarkdown('# just a title')).not.toThrow()
    expect(() => parseMasterMarkdown('## a section\n\nbody')).not.toThrow()
  })

  it('returns empty LensData fields when sections are missing', () => {
    const parsed = parseMasterMarkdown('# Title\n\n## Other\n\nBody.')
    expect(parsed.lensData.brand_voice).toBe('')
    expect(parsed.lensData.content_goals).toBe('')
  })

  it('extracts Additional Context & Guardrails when present (new format)', () => {
    const md = FULL_MD.replace(
      '## Voice Fidelity Sample',
      '## Additional Context & Guardrails\n\n- Vocabulary: GA4, attribution\n- Avoid: hype words like "revolutionary"\n\n## Voice Fidelity Sample'
    )
    const parsed = parseMasterMarkdown(md)
    expect(parsed.additionalContext).toContain('Vocabulary: GA4')
    expect(parsed.additionalContext).toContain('Avoid: hype words')
  })

  it('returns null for additionalContext when section is absent (legacy format)', () => {
    const parsed = parseMasterMarkdown(FULL_MD)
    expect(parsed.additionalContext).toBeNull()
  })
})

describe('getSectionSlice', () => {
  it('returns content after the H2 header line, up to next ## boundary', () => {
    expect(getSectionSlice('## A\nfoo\n## B\nbar', 'A')).toBe('foo\n')
  })

  it('returns content to end of document when no next H2', () => {
    expect(getSectionSlice('## A\nfoo\nbar', 'A')).toBe('foo\nbar')
  })

  it('returns null for a section name not present', () => {
    expect(getSectionSlice('## A\nfoo', 'B')).toBeNull()
  })

  it('handles section names with regex-special chars (Tone & Style)', () => {
    const md = '## Tone & Style\nFormal but warm.\n## Topics Covered\nNews.'
    expect(getSectionSlice(md, 'Tone & Style')).toBe('Formal but warm.\n')
  })

  it('CARD_SUMMARY_SECTION returns everything before the first H2', () => {
    const md = '# Title\n\n> **Card Summary**\n> - Tone: warm\n\n## A\nfoo'
    const slice = getSectionSlice(md, CARD_SUMMARY_SECTION)
    expect(slice).toContain('Card Summary')
    expect(slice).not.toContain('## A')
  })
})

describe('replaceSectionSlice', () => {
  it('replaces a section body without altering other sections', () => {
    const md = '## A\nfoo\n## B\nbar\n## C\nbaz'
    const result = replaceSectionSlice(md, 'B', 'NEW\n')
    expect(result).toBe('## A\nfoo\n## B\nNEW\n## C\nbaz')
  })

  it('round-trips byte-for-byte when newSlice equals existing slice', () => {
    const md = '## A\nfoo bar\n## B\nbaz\n'
    const slice = getSectionSlice(md, 'A')!
    expect(replaceSectionSlice(md, 'A', slice)).toBe(md)
  })

  it('throws SliceContainsH2Error when newSlice contains a ## line', () => {
    const md = '## A\nfoo\n## B\nbar'
    expect(() => replaceSectionSlice(md, 'A', '## Injected\n')).toThrow(
      SliceContainsH2Error
    )
  })

  it('throws SliceContainsH2Error when newSlice contains ## later in the string', () => {
    const md = '## A\nfoo\n## B\nbar'
    expect(() =>
      replaceSectionSlice(md, 'A', 'some prose\n## Sneaky\nmore\n')
    ).toThrow(SliceContainsH2Error)
  })

  it('throws if section not found', () => {
    expect(() => replaceSectionSlice('## A\nfoo', 'B', 'NEW')).toThrow()
  })

  it('CARD_SUMMARY_SECTION replaces the preamble before the first H2', () => {
    const md = '# Title\n\n> **Card Summary**\n> - Tone: warm\n\n## A\nfoo'
    const newPreamble = '# Title\n\n> **Card Summary**\n> - Tone: bold\n\n'
    const result = replaceSectionSlice(md, CARD_SUMMARY_SECTION, newPreamble)
    expect(result).toBe(newPreamble + '## A\nfoo')
  })

  it('CARD_SUMMARY_SECTION throws when newPreamble contains ## (would re-partition)', () => {
    const md = '# Title\n\n> **Card Summary**\n\n## A\nfoo'
    expect(() =>
      replaceSectionSlice(md, CARD_SUMMARY_SECTION, '# Title\n\n## Injected\n')
    ).toThrow(SliceContainsH2Error)
  })
})
