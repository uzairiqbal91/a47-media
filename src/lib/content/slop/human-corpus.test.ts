/**
 * ENG-126 U10 — the human reference corpus and R28's false-positive arm.
 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { countWords, flagsPerThousandWords, scanText } from './rules'
import { PATTERN_IDS } from './catalogue'
import { SHIPPED_SLOP_CONFIG } from './config'
import { LENS_CONSTRAINT_PATTERN_IDS } from './lens-constraints-rules'
import {
  CORPUS_MIN_PIECES,
  CORPUS_MIN_WORKSPACES,
  FALSE_POSITIVE_THRESHOLD_PER_1000,
  assertCorpusHostAllowed,
  detectOnlyPatterns,
  evaluateCorpusFloor,
  htmlToPlainText,
  isBeforeFirstGenerated,
  looksPlatformGenerated,
  type HumanCorpusPiece,
} from './human-corpus'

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

  it('EXCLUDES everything when the generation history cannot be established', () => {
    // Was `true` — "the workspace has generated nothing, so everything predates it". That is a
    // guess: no `content_outputs` row also means a mis-scoped query or a pruned table, and the one
    // corpus ever built came in through this branch carrying our own output. Fails closed.
    expect(isBeforeFirstGenerated('2026-06-01T00:00:00Z', null)).toBe(false)
  })

  it('excludes an undatable piece rather than assuming it predates', () => {
    expect(isBeforeFirstGenerated('not a date', '2026-05-12T00:00:00Z')).toBe(false)
  })
})

describe('provenance excludes our own output regardless of date (R28)', () => {
  it('rejects a piece carrying the structural Sources footnote this pipeline appends', () => {
    expect(looksPlatformGenerated('A story body.\n\nSources:\n1. Reuters — https://r.com/a\n')).toBe(true)
    expect(looksPlatformGenerated('A story body.\n---\nSources\n1. Reuters\n')).toBe(true)
  })

  it('does not reject ordinary prose that merely mentions sources', () => {
    expect(looksPlatformGenerated('The minister cited sources: two of them, both unnamed.')).toBe(false)
    expect(looksPlatformGenerated('Sources say the levy will return.')).toBe(false)
  })

  it('is a SECOND gate, not a replacement — the dating rule cannot see an undated reprint', () => {
    // Both directions are needed: this catches what the date rule cannot date, and the date rule
    // catches our output that no longer carries a footnote.
    const ourOutput = 'Body.\n\nSources:\n1. AP\n'
    expect(isBeforeFirstGenerated('2020-01-01T00:00:00Z', '2026-05-12T00:00:00Z')).toBe(true)
    expect(looksPlatformGenerated(ourOutput)).toBe(true)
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

/**
 * THE GUARD ON `SHIPPED_SLOP_CONFIG.detectOnly` — the one line deciding whether this feature edits
 * a masthead's prose. `config.ts` names this block; there is no `config.test.ts`.
 *
 * The corpus fixture that used to back these assertions was DELETED. It was 24 pieces from a single
 * WordPress TEST blog, admitted through `isBeforeFirstGenerated`'s fail-open null branch, and they
 * carried this pipeline's own fingerprints — the structural Sources footnote, a stray dateline, the
 * verification-aware writer voice. A false-positive control calibrated against our own output
 * measures AI tells as ordinary human register and disables the rules that work, so the honest state
 * is NO corpus rather than a contaminated one.
 */
describe('with no committed corpus, every rule ships detect-and-record only (R28, DoD)', () => {
  const FIXTURE_PATH = resolve(__dirname, '../../../../scripts/corpus/human-reference.json')

  it('has no committed fixture — deleting it is the recorded state, not an oversight', () => {
    expect(existsSync(FIXTURE_PATH)).toBe(false)
  })

  it('therefore cannot meet the floor, so every CLASSIFYING pattern stays detect-only', () => {
    const noCorpus = evaluateCorpusFloor([])
    expect(noCorpus.meetsFloor).toBe(false)
    // Rates deliberately innocuous: below the floor the verdict must not depend on them at all.
    const innocuous = PATTERN_IDS.map((patternId) => ({ patternId, per1000: 0 }))
    // `detectOnlyPatterns` returns EVERYTHING below the floor — the corpus logic is unchanged by
    // ENG-245 and must stay that way.
    expect([...detectOnlyPatterns(noCorpus, innocuous)].sort()).toEqual([...PATTERN_IDS].sort())

    // ...and the shipped config subtracts nothing from it. ENG-245 added four MEASURING rules and
    // proposed exempting them, on the argument that the contaminated-corpus reasoning is about
    // learned classification and does not reach a rule that counts words. That argument stands; the
    // exemption was still withdrawn, because only one of the four could have acted (see
    // `lens-constraints-rules.ts`). Independent literals, so this cannot pass by mirroring the
    // expression `config.ts` uses:
    // 31 until ENG-447 added `emoji-anywhere` to the catalogue. The shipped config still holds
    // every id: ENG-447 switches rules on through a SECOND config, never by editing this one.
    expect(SHIPPED_SLOP_CONFIG.detectOnly.length).toBe(32)
    expect(LENS_CONSTRAINT_PATTERN_IDS.length).toBe(4)
    expect([...SHIPPED_SLOP_CONFIG.detectOnly].sort()).toEqual([...PATTERN_IDS].sort())
    for (const id of LENS_CONSTRAINT_PATTERN_IDS) {
      expect(SHIPPED_SLOP_CONFIG.detectOnly.includes(id), id).toBe(true)
    }
  })

  it('is NOT vacuous — a met floor with low rates would auto-fix, and this assertion would fail', () => {
    // Without this, "detectOnly === PATTERN_IDS" could be true because `detectOnlyPatterns` always
    // returns everything. It does not: given a real corpus and low rates it returns nothing.
    const metFloor = evaluateCorpusFloor(
      Array.from({ length: CORPUS_MIN_PIECES }, (_, i) =>
        piece({ id: `w${i % CORPUS_MIN_WORKSPACES}:${i}`, workspace: `workspace-${i % CORPUS_MIN_WORKSPACES}` }),
      ),
    )
    const lowRates = PATTERN_IDS.map((patternId) => ({ patternId, per1000: 0 }))
    expect(detectOnlyPatterns(metFloor, lowRates)).toEqual([])
    expect(detectOnlyPatterns(metFloor, lowRates)).not.toEqual([...SHIPPED_SLOP_CONFIG.detectOnly])
  })

  it('a rebuilt corpus must clear BOTH gates before it can license auto-fix', () => {
    // The floor alone is not enough — a corpus of our own output can meet 40/5. Whatever replaces
    // the deleted fixture has to pass `looksPlatformGenerated` too, at build time.
    const contaminated = 'A story body.\n\nSources:\n1. Reuters — https://r.com/a\n'
    expect(looksPlatformGenerated(contaminated)).toBe(true)
    expect(isBeforeFirstGenerated('2026-06-01T00:00:00Z', null)).toBe(false)
  })
})
