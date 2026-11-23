import { describe, expect, it } from 'vitest'
import { pct, slopSummary } from '../ad-slop'

const ok = { pass: true, reason: 'r' }
const fail = { pass: false, reason: 'r' }
const warn = { pass: true, status: 'warn', reason: 'r' }
const skipped = { pass: true, status: 'skipped', reason: 'r' }
const v2 = (over: Record<string, unknown> = {}) => {
  const checks = { brand: ok, hook: ok, offer: ok, cta: ok, length: ok, captions: ok, payoff: ok, audio: ok, ...over }
  return { v: 2, checks, overall: Object.values(checks).some((c) => (c as { pass: boolean }).pass === false) ? 'fail' : 'pass' }
}
const v1 = { checks: { brand: ok, hook: ok, offer: ok, cta: ok, length: ok, captions: fail }, overall: 'fail' }

describe('slopSummary (ENG-2266)', () => {
  const runs = [
    { result: v2({ captions: fail, payoff: warn }), videoModel: 'seedance-2-5', template: 'Texture' },
    { result: v2({ brand: skipped }), videoModel: 'seedance-2-5', template: 'POV' },
    { result: v2({ captions: fail }), videoModel: 'kling-3', template: 'Texture' },
    { result: v1, videoModel: null, template: null },
    { result: 'not a result', videoModel: 'kling-3', template: 'POV' },
  ]
  const s = slopSummary(runs)

  it('counts fails per check, apart from warnings, and leaves skipped and missing checks out', () => {
    expect(s).toMatchObject({ runs: 4, unreadable: 1, failedRuns: 3 })
    expect(s.checks.find((c) => c.id === 'captions')).toMatchObject({ runs: 4, fails: 3, warns: 0 })
    expect(s.checks.find((c) => c.id === 'payoff')).toMatchObject({ runs: 3, fails: 0, warns: 1 })
    expect(s.checks.find((c) => c.id === 'brand')).toMatchObject({ runs: 3, fails: 0 })
  })

  it('splits by video AI and by template, biggest first, with unknowns named', () => {
    expect(s.byModel.map((g) => [g.name, g.runs, g.failedRuns])).toEqual([
      ['seedance-2-5', 2, 1],
      ['kling-3', 1, 1],
      ['Unknown', 1, 1],
    ])
    expect(s.byTemplate.map((g) => [g.name, g.runs])).toEqual([
      ['Texture', 2],
      ['POV', 1],
      ['Unknown', 1],
    ])
    expect(s.byTemplate[0].checks.find((c) => c.id === 'captions')).toMatchObject({ runs: 2, fails: 2 })
  })

  it('reads no runs as zeros, and a share with nothing to divide by as a dash, never NaN', () => {
    expect(slopSummary([])).toMatchObject({ runs: 0, failedRuns: 0, checks: [], byModel: [], byTemplate: [] })
    expect(pct(0, 0)).toBe('–')
    expect(pct(1, 3)).toBe('33%')
  })
})
