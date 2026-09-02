import { describe, expect, it } from 'vitest'

import { splitFirstSection } from '../voice-guide-split'

/**
 * ENG-477 — the verdict opens on the voice guide's first section and collapses the rest.
 *
 * The failure this pins is a SILENT one: a split that declines to split renders the whole document,
 * which looks like a design choice rather than a bug. It shipped that way and was only caught by
 * running the flow. So the cases below are the document shapes that actually occur, and each one
 * asserts that something was left behind.
 */

const REAL_LENS = [
  '# Brand Voice & Personality',
  '',
  'The publication operates under a strict no-first-person rule.',
  '',
  '# Target Audience',
  '',
  'Operators, investors and policy people.',
  '',
  '# Topics Covered',
  '',
  'Platform operations in the Global South.',
].join('\n')

describe('the shape the generator actually writes', () => {
  it('keeps the first section and collapses the rest', () => {
    const split = splitFirstSection(REAL_LENS)

    expect(split?.first).toContain('Brand Voice & Personality')
    expect(split?.first).toContain('no-first-person rule')
    expect(split?.first).not.toContain('Target Audience')
    expect(split?.rest).toContain('Target Audience')
    expect(split?.rest).toContain('Topics Covered')
  })

  it('splits on ## headings too', () => {
    // A hand-edited or regenerated guide may not use the level the parser reads. Matching `#` alone
    // is what put the whole document on screen.
    const twoLevel = ['## Voice', '', 'Spare and factual.', '', '## Audience', '', 'Operators.'].join('\n')
    const split = splitFirstSection(twoLevel)

    expect(split?.first).toContain('Spare and factual.')
    expect(split?.rest).toContain('Audience')
  })

  it('keeps a preamble above the first heading with the first section', () => {
    // A preamble belongs to what the reader is shown, not behind a disclosure on its own.
    const withPreamble = ['This guide describes how they write.', '', ...REAL_LENS.split('\n')].join('\n')
    const split = splitFirstSection(withPreamble)

    expect(split?.first).toContain('This guide describes how they write.')
    expect(split?.first).toContain('Brand Voice')
    expect(split?.rest).toContain('Target Audience')
  })
})

describe('when there is nothing to collapse', () => {
  it('returns no rest for a single-section document', () => {
    const split = splitFirstSection('# Voice\n\nSpare and factual.')

    expect(split?.rest).toBeNull()
    expect(split?.first).toContain('Spare and factual.')
  })

  it('returns no rest for a document with no headings at all', () => {
    const split = splitFirstSection('Spare and factual. Nothing else.')

    expect(split?.rest).toBeNull()
  })

  it('falls back to the whole document rather than opening on a bare title', () => {
    // Two headings back to back: splitting would show a heading and nothing under it.
    const split = splitFirstSection('# Voice\n# Audience\n\nOperators.')

    expect(split?.rest).toBeNull()
    expect(split?.first).toContain('Operators.')
  })

  it('answers null for nothing at all', () => {
    expect(splitFirstSection(null)).toBeNull()
    expect(splitFirstSection(undefined)).toBeNull()
    expect(splitFirstSection('   ')).toBeNull()
  })
})
