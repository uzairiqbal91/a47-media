/**
 * ENG-443 — the four production rows are the fixtures, and the negatives are the point.
 *
 * This detector sits on an ALREADY-PAID path: the synthesis call has happened before it runs, so a
 * false positive costs the operator an article they paid for. The negative cases below therefore
 * matter more than the positive ones, and several are deliberately adversarial — real headlines
 * that contain "no", "found", "search" or "gap" and must pass.
 */
import { describe, it, expect } from 'vitest'
import { looksLikeAbsenceReport, absenceReportMessage } from '../absence-report'

/** Verbatim from production, 2026-08-29. All four carried FIVE verified sources. */
const PRODUCTION_ABSENCE_TITLES = [
  'Search Results Yield No Current Information on Lim Guan Eng in 2025',
  'Search Results Yield No Recent Statements from Lim Guan Eng or DAP Malaysia',
  'Lim Guan Eng DAP Leadership Profile: Information Gap in 2025 Research',
  'Malaysian Prime Minister Anwar Ibrahim: No Recent Major Announcements Found',
]

describe('the rows that are actually on production', () => {
  it.each(PRODUCTION_ABSENCE_TITLES)('refuses %s', (title) => {
    expect(looksLikeAbsenceReport(title)).toBe(true)
  })
})

describe('real headlines must survive — a false positive costs a paid article', () => {
  const REAL = [
    // Contains "no" as ordinary news.
    'No Deal Reached as Brussels Talks Collapse',
    'Anwar Announces No Change to Fuel Subsidies',
    'OPEC+ Agrees No Further Output Cuts This Quarter',
    // Contains "found" / "search".
    'Regulators Found Systemic Failings at Three Lenders',
    'Search Fund Raises $40m for Gulf Acquisitions',
    'Researchers Found a Faster Route to Green Hydrogen',
    // Contains "gap".
    'The Funding Gap Facing Malaysian SMEs',
    'Gender Pay Gap Narrows for a Third Year',
    'Mind the Infrastructure Gap: Why Ports Are the Bottleneck',
    // Contains "information" / "coverage".
    'Bank Negara Publishes New Disclosure Information Rules',
    'Insurance Coverage Expands to Gig Workers',
    // Ordinary subject-led headlines.
    'Daman Markets Launches Sharia-Compliant ETF',
    'Lim Guan Eng Steps Down as DAP Chairman',
  ]
  it.each(REAL)('keeps %s', (title) => {
    expect(looksLikeAbsenceReport(title)).toBe(false)
  })
})

describe('edge cases fail toward keeping the article', () => {
  it('declines to judge an empty or missing title', () => {
    for (const t of ['', '   ', null, undefined]) expect(looksLikeAbsenceReport(t)).toBe(false)
  })

  it('declines to judge prose that lost its H1', () => {
    // A "title" of 300+ chars is a paragraph, and guessing about it is the low-confidence case.
    const prose = `A comprehensive search of current news sources reveals no recent major announcements. ${'x'.repeat(300)}`
    expect(looksLikeAbsenceReport(prose)).toBe(false)
  })

  it('does NOT read the body — only the title decides', () => {
    // The body of a legitimate article routinely reports absence. Matching prose would refuse real
    // work, which is why the signature takes a title and nothing else.
    expect(looksLikeAbsenceReport('Ringgit Steadies After Central Bank Intervention')).toBe(false)
  })
})

describe('the operator is told what happened and what to do', () => {
  it('names the topic and offers a next step, rather than only reporting failure', () => {
    const msg = absenceReportMessage('Lim Guan Eng recent statements')
    expect(msg).toContain('Lim Guan Eng recent statements')
    expect(msg).toMatch(/nothing was saved/i)
    expect(msg).toMatch(/try|paste/i)
  })

  it('says sources WERE found — the distinction that makes this not a no-sources failure', () => {
    // If this read as "we found nothing" the operator would retry the same search expecting a
    // different result. The whole point is that retrieval worked and relevance did not.
    expect(absenceReportMessage('x')).toMatch(/found sources/i)
  })

  it('bounds a hostile topic string', () => {
    expect(absenceReportMessage('z'.repeat(500)).length).toBeLessThan(400)
  })
})
