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
import { parseMasterMarkdown } from '@/lib/clients/master-lens-parser'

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
})
