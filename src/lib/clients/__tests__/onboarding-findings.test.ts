import { describe, expect, it } from 'vitest'

import { deriveFindings } from '../onboarding-findings'

/**
 * ENG-477 U3 — the findings stream, and the one rule it lives or dies by.
 *
 * **KD5: every finding is a fact already stored.** These tests are mostly about what is NOT
 * produced, because that is the failure mode: a live panel shown to a client is a standing
 * invitation to fill silence, and filling it with anything unearned is a lie told on a sales call.
 *
 * The fixtures are shaped from real prod rows (2026-08-28): a LinkedIn website read that failed six
 * times with `item_count` 0, and an Instagram read that finished `partial` with 30 items.
 */

describe('deriveFindings — nothing is invented', () => {
  it('produces nothing at all from an empty build', () => {
    expect(deriveFindings({})).toEqual([])
  })

  it('says nothing for a read that failed', () => {
    // Real row: six website runs against a LinkedIn profile, all failed, item_count 0.
    const findings = deriveFindings({
      ingestRuns: [
        {
          source_type: 'website',
          status: 'failed',
          source_ref: 'https://www.linkedin.com/in/shahroz-abbas/',
          item_count: 0,
        },
      ],
    })

    expect(findings).toEqual([])
  })

  it('says nothing for a read that succeeded but found nothing', () => {
    const findings = deriveFindings({
      ingestRuns: [
        { source_type: 'website', status: 'completed', source_ref: 'https://x.com', item_count: 0 },
      ],
    })

    // Zero is a real answer, and "read 0 pages" is not worth saying to a client. The row's own
    // state already carries it.
    expect(findings).toEqual([])
  })

  it('says nothing for a step still in flight', () => {
    const findings = deriveFindings({
      ingestRuns: [
        { source_type: 'website', status: 'running', source_ref: 'https://x.com', item_count: 12 },
      ],
    })

    expect(findings).toEqual([])
  })

  it('produces no finding for the master lens or the rulebook', () => {
    // Their outputs are documents; the only one-line summary available duplicates the row state.
    // R6: the absence stands rather than being filled.
    const findings = deriveFindings({ sampleCount: 3 })

    expect(findings.every((f) => f.source !== 'master_lens' && f.source !== 'rulebook')).toBe(true)
  })
})

describe('deriveFindings — the facts that ARE stored', () => {
  it('reports a partial Instagram read, because partial is terminal and successful', () => {
    // Real row: 30 items, status `partial`. The board reads `partial` as done and so does this.
    const findings = deriveFindings({
      ingestRuns: [
        {
          source_type: 'instagram',
          status: 'partial',
          source_ref: 'https://www.instagram.com/okaashish/',
          item_count: 30,
        },
      ],
    })

    expect(findings).toHaveLength(1)
    expect(findings[0].text).toBe('Read 30 posts from instagram.com.')
    expect(findings[0].source).toBe('instagram')
  })

  it('names the host, never the full path', () => {
    const findings = deriveFindings({
      ingestRuns: [
        {
          source_type: 'website',
          status: 'completed',
          source_ref: 'https://www.thenational.ae/business/banking?page=2',
          item_count: 42,
        },
      ],
    })

    expect(findings[0].text).toBe('Read 42 pages from thenational.ae.')
    expect(findings[0].text).not.toContain('page=2')
  })

  it('drops the clause rather than printing junk for an unparseable reference', () => {
    const findings = deriveFindings({
      ingestRuns: [
        { source_type: 'website', status: 'completed', source_ref: null, item_count: 5 },
      ],
    })

    expect(findings[0].text).toBe('Read 5 pages.')
  })

  it('counts the writing samples the operator pasted', () => {
    const findings = deriveFindings({ sampleCount: 3 })

    expect(findings[0].text).toBe('Studied 3 pieces of their own writing.')
  })

  it('counts the interview questions and their sections', () => {
    const findings = deriveFindings({
      questionSections: [
        { section: 'Voice', questions: ['a', 'b', 'c'] },
        { section: 'Topics', questions: ['d', 'e'] },
      ],
    })

    expect(findings[0].text).toBe('Prepared 5 questions for the call, across 2 sections.')
  })

  it('says nothing when a question set parsed to nothing', () => {
    expect(deriveFindings({ questionSections: [] })).toEqual([])
  })
})

describe('deriveFindings — it reads like a person wrote it', () => {
  it('singularises, because "1 posts" on a client screen is the whole impression', () => {
    const findings = deriveFindings({
      ingestRuns: [
        {
          source_type: 'instagram',
          status: 'completed',
          source_ref: 'https://instagram.com/x',
          item_count: 1,
        },
      ],
      sampleCount: 1,
    })

    expect(findings[0].text).toContain('1 post from')
    expect(findings[1].text).toBe('Studied 1 piece of their own writing.')
  })

  it('gives every finding a stable id, so a poll does not re-animate the column', () => {
    const input = { sampleCount: 3, questionSections: [{ section: 'V', questions: ['a'] }] }

    expect(deriveFindings(input).map((f) => f.id)).toEqual(deriveFindings(input).map((f) => f.id))
  })

  it('ends every finding as a sentence', () => {
    const findings = deriveFindings({
      ingestRuns: [
        {
          source_type: 'website',
          status: 'completed',
          source_ref: 'https://a.com',
          item_count: 9,
        },
      ],
      sampleCount: 2,
      questionSections: [{ section: 'V', questions: ['a', 'b'] }],
    })

    expect(findings).toHaveLength(3)
    for (const finding of findings) {
      expect(finding.text.endsWith('.')).toBe(true)
      expect(finding.text[0]).toBe(finding.text[0].toUpperCase())
    }
  })
})

/**
 * ENG-477 — a retried read is one source, not two findings.
 *
 * The page hands `deriveFindings` EVERY ingest run for the workspace: the query has no limit and no
 * dedupe. Retries are ordinary — a website read that failed and was started again from the board's
 * "Try again" leaves a second row, and both can end terminal-ok. Iterated straight, the panel said
 * the same sentence twice, in front of the client, and the two findings carried the same `id` when
 * the retry read the same page count from the same URL, so React had duplicate keys too.
 */
describe('one finding per source, however many attempts it took', () => {
  const run = (over: Record<string, unknown> = {}) => ({
    source_type: 'website',
    status: 'completed',
    source_ref: 'https://torchlight.example',
    item_count: 12,
    ...over,
  })

  it('does not repeat a source when an identical read ran twice', () => {
    const findings = deriveFindings({ ingestRuns: [run(), run()] })

    expect(findings).toHaveLength(1)
    expect(findings[0].text).toBe('Read 12 pages from torchlight.example.')
  })

  it('never issues two findings with the same id', () => {
    const findings = deriveFindings({
      ingestRuns: [run(), run(), run({ source_type: 'instagram', item_count: 30 })],
      sampleCount: 3,
    })

    expect(new Set(findings.map((f) => f.id)).size).toBe(findings.length)
  })

  it('reports the LATEST attempt, not the first — that is the count that is true now', () => {
    // Runs arrive `created_at` ascending. A first read that got 2 pages and a retry that got 12
    // must read as 12.
    const findings = deriveFindings({
      ingestRuns: [run({ item_count: 2 }), run({ item_count: 12 })],
    })

    expect(findings).toHaveLength(1)
    expect(findings[0].text).toContain('12 pages')
  })

  it('still reports a website and an Instagram separately', () => {
    const findings = deriveFindings({
      ingestRuns: [run(), run({ source_type: 'instagram', source_ref: '@torchlight', item_count: 30 })],
    })

    expect(findings.map((f) => f.source)).toEqual(['website', 'instagram'])
  })
})
