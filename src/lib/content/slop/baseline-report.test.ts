/**
 * ENG-126 U1 — the baseline instrument (R20, R21).
 *
 * Audit the instrument before reading its output. Everything here is about the harness being
 * capable of returning a number that disagrees with the plan; none of it is about the rules.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  READER_FACING_FORMATS,
  STOP_CONDITION_COHORT,
  dispositionSplit,
  emDashSubclasses,
  evaluateFalsePositiveStopCondition,
  evaluateInstanceStopCondition,
  fromCarousel,
  fromStructured,
  groupBy,
  promptPath,
  renderBaselineReport,
  ruleRates,
  scorePiece,
  summariseCohort,
  type CorpusPiece,
} from './baseline-report'

const REPO_ROOT = resolve(__dirname, '../../../..')

const piece = (over: Partial<CorpusPiece> & { text: string }): CorpusPiece => ({
  id: over.id ?? 'p1',
  format: over.format ?? 'text',
  spec: over.spec ?? 'Newsletter',
  path: over.path ?? 'text prompts — rules present',
  text: over.text,
})

describe('one rule module, shared by the harness and the filter (KTD2)', () => {
  it('the pilot script carries no inline rule table — asserted structurally, not by eye', () => {
    const src = readFileSync(resolve(REPO_ROOT, 'scripts/slop-pilot.ts'), 'utf8')
    expect(src).toContain("from '../src/lib/content/slop/rules'")
    // The shape the table had: a `Rule[]` literal of `{ id, category, test }` entries.
    expect(src).not.toMatch(/const\s+rules\s*:\s*Rule\[\]\s*=/)
    expect(src).not.toMatch(/category:\s*'(vocabulary|structural|formatting)'/)
    expect(src).not.toMatch(/const\s+BANNED\s*=\s*\[/)
    // And the shim must be DERIVED from the registry rather than re-listed.
    expect(src).toMatch(/RULES\.map\(/)
  })

  it('the baseline script imports the shared module and defines no rule of its own', () => {
    const src = readFileSync(resolve(REPO_ROOT, 'scripts/slop-baseline.ts'), 'utf8')
    expect(src).toContain("from '../src/lib/content/slop/baseline-report'")
    expect(src).toContain("from '../src/lib/content/slop/config'")
    expect(src).not.toMatch(/const\s+BANNED\s*=\s*\[/)
    expect(src).not.toMatch(/\.match\(new RegExp\(/)
  })

  it('the report module scans through the shared registry, not a copied literal', () => {
    const src = readFileSync(resolve(__dirname, 'baseline-report.ts'), 'utf8')
    expect(src).toContain("from './rules'")
    expect(src).not.toMatch(/const\s+\w*(BANNED|RULES)\w*\s*=\s*\[/)
  })
})

describe('corpus extraction', () => {
  it('treats a format sentinel as empty rather than as prose', () => {
    expect(fromStructured('CAROUSEL_FORMAT')).toBe('')
    expect(fromStructured('INFOGRAPHIC_FORMAT')).toBe('')
  })

  it('collects long strings from a nested content object and skips generation metadata', () => {
    const out = fromStructured({
      body: 'x'.repeat(60),
      generation_meta: { note: 'y'.repeat(60) },
      hero_url: 'z'.repeat(60),
    })
    expect(out).toContain('x'.repeat(60))
    expect(out).not.toContain('y'.repeat(60))
    expect(out).not.toContain('z'.repeat(60))
  })

  it('reads a carousel caption and every slide string', () => {
    const out = fromCarousel({ caption: 'the caption', slides: [{ content: { headline: 'one', body: 'two' } }] })
    expect(out).toBe('the caption\n\none\n\ntwo')
  })

  it('attributes the prompt path the A/B turned on', () => {
    expect(promptPath('Newsletter', false)).toBe('text prompts — rules present')
    expect(promptPath('Custom Text', false)).toBe('freeform prompt — NO rules')
    expect(promptPath('Carousel 5', true)).toBe('carousel prompt — NO rules')
  })
})

describe('cohort scoring', () => {
  it('excludes audio and video from the reader-facing set', () => {
    expect(READER_FACING_FORMATS).toEqual(['text', 'graphic'])
    expect(READER_FACING_FORMATS).not.toContain('audio')
    expect(READER_FACING_FORMATS).not.toContain('video')
  })

  it('evaluates the second stop condition on the text cohort', () => {
    expect(STOP_CONDITION_COHORT).toBe('text')
  })

  it('reports a tell rate and a length-normalized rate per cohort', () => {
    const scored = [
      scorePiece(piece({ id: 'a', text: 'The team utilized a tool. ' + 'plain words here. '.repeat(20) })),
      scorePiece(piece({ id: 'b', text: 'plain words here. '.repeat(20) })),
    ]
    const summary = summariseCohort('text', scored)
    expect(summary.pieces).toBe(2)
    expect(summary.withAnyTell).toBe(1)
    expect(summary.tellRate).toBe(0.5)
    expect(summary.per1000).toBeGreaterThan(0)
  })

  it('groups by format, largest cohort first', () => {
    const scored = [
      scorePiece(piece({ id: 'a', format: 'text', text: 'one' })),
      scorePiece(piece({ id: 'b', format: 'graphic', text: 'two' })),
      scorePiece(piece({ id: 'c', format: 'graphic', text: 'three' })),
    ]
    expect(groupBy(scored, 'format').map((c) => c.name)).toEqual(['graphic', 'text'])
  })

  it('normalises the per-rule rate by length', () => {
    const short = [scorePiece(piece({ text: 'The team utilized a tool.' }))]
    const long = [scorePiece(piece({ text: 'The team utilized a tool. ' + 'plain filler words. '.repeat(30) }))]
    const rate = (s: typeof short) => ruleRates(s, ['banned-vocabulary'])[0]!.per1000
    expect(rate(long)).toBeLessThan(rate(short))
  })
})

describe('the repair-class split the second stop condition reads (R3, R25)', () => {
  it('counts INSTANCES, not patterns', () => {
    const scored = [scorePiece(piece({ text: 'The team utilized one tool then utilized another robust tool.' }))]
    const split = dispositionSplit(scored)
    expect(split.mechanical).toBe(2) // two `utilized`, each with a context-free swap
    expect(split.ambiguous).toBeGreaterThanOrEqual(1) // `robust` carries none
    expect(split.total).toBe(split.mechanical + split.ambiguous + split.structural)
  })

  it('fires when fewer than half of classified instances are mechanical', () => {
    expect(
      evaluateInstanceStopCondition({ mechanical: 4, ambiguous: 6, structural: 0, total: 10, mechanicalFraction: 0.4 })
        .fired,
    ).toBe(true)
    expect(
      evaluateInstanceStopCondition({ mechanical: 5, ambiguous: 5, structural: 0, total: 10, mechanicalFraction: 0.5 })
        .fired,
    ).toBe(false)
  })

  it('does not fire on an empty cohort — no evidence is not a failing verdict', () => {
    expect(
      evaluateInstanceStopCondition({ mechanical: 0, ambiguous: 0, structural: 0, total: 0, mechanicalFraction: 0 })
        .fired,
    ).toBe(false)
  })

  it('breaks em dashes out by sub-class, because their repair class is per instance', () => {
    const text = 'The plan passed — a signal. The clinics — long closed — reopened. Costs rose — sharply.'
    const counts = emDashSubclasses([scorePiece(piece({ text }))])
    expect(Object.keys(counts).length).toBeGreaterThan(0)
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(4)
  })
})

describe('the first stop condition (R28)', () => {
  const rate = (patternId: 'banned-vocabulary' | 'curly-quotes', per1000: number) => ({
    patternId,
    instances: 1,
    pieces: 1,
    per1000,
  })

  it('fires when a rule flags human copy harder than generated copy', () => {
    const verdict = evaluateFalsePositiveStopCondition([rate('curly-quotes', 12)], [rate('curly-quotes', 3)])
    expect(verdict.fired).toBe(true)
    expect(verdict.detail).toContain('curly-quotes')
  })

  it('does not fire when every rule is hotter on generated copy', () => {
    expect(evaluateFalsePositiveStopCondition([rate('curly-quotes', 1)], [rate('curly-quotes', 9)]).fired).toBe(false)
  })

  it('treats a rule absent from the generated rates as a zero, so an unseen rule cannot hide', () => {
    expect(evaluateFalsePositiveStopCondition([rate('banned-vocabulary', 0.1)], []).fired).toBe(true)
  })
})

describe('the report', () => {
  const scored = [
    scorePiece(piece({ id: 'a', format: 'text', text: 'The team utilized a tool. ' + 'plain words. '.repeat(20) })),
    scorePiece(piece({ id: 'b', format: 'graphic', spec: 'Carousel 5', text: 'plain words. '.repeat(20) })),
    scorePiece(piece({ id: 'c', format: 'audio', spec: 'Audio Short', text: '<speak>plain words.</speak>' })),
  ]

  it('labels both absolutes as floors and excludes audio/video from reader-facing claims', () => {
    const md = renderBaselineReport({ runDate: '2026-08-04', configName: 'shipped', scored })
    expect(md).toMatch(/FLOORS, not rates/)
    expect(md).toMatch(/Audio and video rows are excluded/)
  })

  it('states the residual is absent rather than printing the before-figure twice', () => {
    const md = renderBaselineReport({ runDate: '2026-08-04', configName: 'shipped', scored })
    expect(md).toMatch(/## Residual \(R21\)\n\nNot produced\./)
  })

  it('reports a residual lower than the before-figure once a filtered pass is supplied', () => {
    // Filtered mode over a body with one known flag returns a residual one lower than scan mode.
    const before = scorePiece(piece({ id: 'a', text: 'The team utilized a tool.' }))
    const after = scorePiece(piece({ id: 'a', text: 'The team used a tool.' }))
    expect(before.flags).toHaveLength(1)
    expect(after.flags).toHaveLength(0)
    const md = renderBaselineReport({
      runDate: '2026-08-04',
      configName: 'shipped',
      scored: [before],
      residual: [after],
    })
    expect(md).toMatch(/## Residual \(R21\)/)
    expect(md).not.toMatch(/## Residual \(R21\)\n\nNot produced\./)
  })

  it('records both stop-condition verdicts', () => {
    const md = renderBaselineReport({ runDate: '2026-08-04', configName: 'shipped', scored })
    expect(md).toContain('Pre-registered stop conditions')
    expect(md).toContain('NOT EVALUABLE')
  })

  // "we have not measured yet" and "we measured what exists and it is not enough" are different
  // statements, and only one of them is a reason to keep waiting.
  it('distinguishes an unbuilt corpus from one built and below its floor', () => {
    const unbuilt = renderBaselineReport({ runDate: '2026-08-04', configName: 'shipped', scored, humanCorpusStatus: 'absent' })
    expect(unbuilt).toContain('no human corpus built yet')

    const belowFloor = renderBaselineReport({
      runDate: '2026-08-04',
      configName: 'shipped',
      scored,
      humanCorpusStatus: 'below-floor',
    })
    expect(belowFloor).toContain('below R28’s floor')
    expect(belowFloor).not.toContain('no human corpus built yet')
  })

  // The report file is OVERWRITTEN on every run, so a caveat hand-added to the markdown is deleted
  // by the very re-derivation it asks for. This one is emitted by the renderer instead, and this
  // test is what stops it being dropped from the renderer later.
  it('emits the raw-vs-masked caveat, because a hand-added one cannot survive a re-run', () => {
    const md = renderBaselineReport({ runDate: '2026-08-04', configName: 'shipped', scored })
    // The claim itself, not a heading: this harness scans raw, production masks.
    expect(md).toContain('DOES NOT SCAN WHAT PRODUCTION SCANS')
    expect(md).toContain('scorePiece')
    expect(md).toContain('maskProtected')
    // The delta/level distinction is the load-bearing half — without it the caveat reads as
    // "all numbers are wrong", which would discard the before/after comparison that IS valid.
    expect(md).toMatch(/delta/i)
    expect(md).toMatch(/level/i)
    // And the direction must stay stated as unknown; "conservative" is the simplification to resist.
    expect(md).toMatch(/indeterminate|unknown/i)
  })
})
