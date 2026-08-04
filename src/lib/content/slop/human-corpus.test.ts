/**
 * ENG-126 U10 — the human reference corpus and R28's false-positive arm.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { countWords, flagsPerThousandWords, scanText } from './rules'
import { PATTERN_IDS } from './catalogue'
import { SHIPPED_SLOP_CONFIG } from './config'
import {
  CORPUS_MIN_PIECES,
  CORPUS_MIN_WORKSPACES,
  FALSE_POSITIVE_THRESHOLD_PER_1000,
  assertCorpusHostAllowed,
  detectOnlyPatterns,
  evaluateCorpusFloor,
  htmlToPlainText,
  isBeforeFirstGenerated,
  type HumanCorpusFixture,
  type HumanCorpusPiece,
} from './human-corpus'

const FIXTURE_PATH = resolve(__dirname, '../../../../scripts/corpus/human-reference.json')

const piece = (over: Partial<HumanCorpusPiece> = {}): HumanCorpusPiece => ({
  id: over.id ?? 'w:1',
  workspace: over.workspace ?? 'workspace-a',
  url: over.url ?? 'https://example.com/post',
  publishedAt: over.publishedAt ?? '2026-01-01T00:00:00Z',
  text: over.text ?? 'body',
})

describe('the fetch is SSRF-guarded (R28)', () => {
  it('refuses a private-IP host', () => {
    expect(() => assertCorpusHostAllowed('http://127.0.0.1/wp-json/wp/v2/posts')).toThrow()
    expect(() => assertCorpusHostAllowed('http://192.168.1.5/wp-json/wp/v2/posts')).toThrow()
    expect(() => assertCorpusHostAllowed('http://169.254.169.254/latest/meta-data')).toThrow()
    expect(() => assertCorpusHostAllowed('http://localhost:3000/wp-json')).toThrow()
  })

  it('refuses a non-HTTP scheme', () => {
    expect(() => assertCorpusHostAllowed('file:///etc/passwd')).toThrow()
  })

  it('allows an ordinary public host', () => {
    expect(() => assertCorpusHostAllowed('https://example.com/wp-json/wp/v2/posts')).not.toThrow()
  })
})

describe('the dating rule (R28)', () => {
  it('excludes a piece published after the workspace’s first generated output', () => {
    expect(isBeforeFirstGenerated('2026-06-01T00:00:00Z', '2026-05-12T00:00:00Z')).toBe(false)
  })

  it('keeps a piece published before it', () => {
    expect(isBeforeFirstGenerated('2026-04-01T00:00:00Z', '2026-05-12T00:00:00Z')).toBe(true)
  })

  it('excludes a piece published on the same instant — "before" is strict', () => {
    expect(isBeforeFirstGenerated('2026-05-12T00:00:00Z', '2026-05-12T00:00:00Z')).toBe(false)
  })

  it('keeps everything when the workspace has generated nothing', () => {
    expect(isBeforeFirstGenerated('2026-06-01T00:00:00Z', null)).toBe(true)
  })

  it('excludes an undatable piece rather than assuming it predates', () => {
    expect(isBeforeFirstGenerated('not a date', '2026-05-12T00:00:00Z')).toBe(false)
  })
})

describe('the floor is a refusal, not a warning (R28)', () => {
  const many = (count: number, workspaces: number) =>
    Array.from({ length: count }, (_, i) => piece({ id: `w${i % workspaces}:${i}`, workspace: `workspace-${i % workspaces}` }))

  it('meets the floor at 40 pieces across 5 workspaces', () => {
    const verdict = evaluateCorpusFloor(many(CORPUS_MIN_PIECES, CORPUS_MIN_WORKSPACES))
    expect(verdict.meetsFloor).toBe(true)
  })

  it('fails on piece count alone', () => {
    expect(evaluateCorpusFloor(many(CORPUS_MIN_PIECES - 1, CORPUS_MIN_WORKSPACES)).meetsFloor).toBe(false)
  })

  it('fails on workspace count alone — 40 pieces from one client is one client’s register', () => {
    expect(evaluateCorpusFloor(many(CORPUS_MIN_PIECES, CORPUS_MIN_WORKSPACES - 1)).meetsFloor).toBe(false)
  })

  it('marks EVERY rule detect-and-record only below the floor, whatever the rates say', () => {
    const belowFloor = evaluateCorpusFloor(many(3, 1))
    const innocuousRates = PATTERN_IDS.map((patternId) => ({ patternId, per1000: 0 }))
    expect(detectOnlyPatterns(belowFloor, innocuousRates).sort()).toEqual([...PATTERN_IDS].sort())
  })

  it('marks only the rules above the threshold once the floor is met', () => {
    const metFloor = evaluateCorpusFloor(many(CORPUS_MIN_PIECES, CORPUS_MIN_WORKSPACES))
    const rates = [
      { patternId: 'curly-quotes' as const, per1000: FALSE_POSITIVE_THRESHOLD_PER_1000 + 1 },
      { patternId: 'banned-vocabulary' as const, per1000: FALSE_POSITIVE_THRESHOLD_PER_1000 },
    ]
    expect(detectOnlyPatterns(metFloor, rates)).toEqual(['curly-quotes'])
  })
})

describe('flags per 1,000 words is length-normalized (R28)', () => {
  it('halves when a piece is doubled with unflagged prose', () => {
    const body = 'The team utilized a tool. ' + 'plain sentence here. '.repeat(10)
    const padded = `${body} ${'plain '.repeat(countWords(body)).trim()}`
    const rate = (t: string) => flagsPerThousandWords(scanText(t, ['banned-vocabulary']).length, countWords(t))
    expect(rate(padded)).toBeCloseTo(rate(body) / 2, 6)
  })
})

describe('HTML to plain text', () => {
  it('drops tags and decodes the entities WordPress emits', () => {
    const out = htmlToPlainText('<p>It&#8217;s a <strong>test</strong> &amp; a check&#8212;really.</p>')
    expect(out).toBe('It’s a test & a check—really.')
  })

  it('drops script and style bodies entirely', () => {
    expect(htmlToPlainText('<script>var x = "delve"</script><p>clean</p>')).toBe('clean')
  })
})

describe('the committed fixture is the authority, not the live fetch (R28)', () => {
  const fixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as HumanCorpusFixture

  it('is committed and self-describing', () => {
    expect(typeof fixture.builtAt).toBe('string')
    expect(Array.isArray(fixture.pieces)).toBe(true)
  })

  it('records its own floor verdict, and that verdict re-derives from its own pieces', () => {
    const recomputed = evaluateCorpusFloor(fixture.pieces)
    expect(recomputed.meetsFloor).toBe(fixture.meetsFloor)
    expect(recomputed.workspaces).toBe(fixture.workspaces)
  })

  it('carries only pieces long enough for a rate to mean anything', () => {
    for (const p of fixture.pieces) expect(p.text.length).toBeGreaterThanOrEqual(200)
  })

  it('re-scoring the committed fixture is stable — the snapshot, not the web, is the input', () => {
    const first = fixture.pieces.map((p) => scanText(p.text).length)
    const second = fixture.pieces.map((p) => scanText(p.text).length)
    expect(first).toEqual(second)
  })
})

describe('the shipped config transcribes R28’s verdict (R28, DoD)', () => {
  const fixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as HumanCorpusFixture

  it('matches what the committed corpus actually implies — the transcription cannot rot', () => {
    const floor = evaluateCorpusFloor(fixture.pieces)
    const words = fixture.pieces.reduce((n, p) => n + countWords(p.text), 0)
    const rates = PATTERN_IDS.map((patternId) => ({
      patternId,
      per1000: flagsPerThousandWords(
        fixture.pieces.reduce((n, p) => n + scanText(p.text, [patternId]).length, 0),
        words,
      ),
    }))
    const derived = detectOnlyPatterns(floor, rates)
    expect([...SHIPPED_SLOP_CONFIG.detectOnly].sort()).toEqual([...derived].sort())
  })

  it('every rule exceeding the threshold ships detect-and-record only', () => {
    const floor = evaluateCorpusFloor(fixture.pieces)
    const words = fixture.pieces.reduce((n, p) => n + countWords(p.text), 0)
    for (const patternId of PATTERN_IDS) {
      const per1000 = flagsPerThousandWords(
        fixture.pieces.reduce((n, p) => n + scanText(p.text, [patternId]).length, 0),
        words,
      )
      if (!floor.meetsFloor || per1000 > FALSE_POSITIVE_THRESHOLD_PER_1000) {
        expect(SHIPPED_SLOP_CONFIG.detectOnly, `${patternId} @ ${per1000.toFixed(2)}/1k`).toContain(patternId)
      }
    }
  })
})
