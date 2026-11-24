import { describe, expect, it } from 'vitest'
import { pointOutcomes, reviewPoints, uncaughtCount } from '../ad-review-points'
import { parseAiCheck } from '../ad-review-view'

const run = (checks: Record<string, { pass: boolean; status?: string; reason: string }>) =>
  parseAiCheck({ v: 3, checks, overall: Object.values(checks).every((c) => c.pass) ? 'pass' : 'fail' })

const base = {
  brand: { pass: true, reason: 'ok' },
  hook: { pass: true, reason: 'ok' },
  offer: { pass: true, reason: 'ok' },
  cta: { pass: true, reason: 'ok' },
  length: { pass: true, reason: 'ok' },
  captions: { pass: true, reason: 'ok' },
  payoff: { pass: true, reason: 'ok' },
  audio: { pass: true, reason: 'ok' },
}

describe('reviewPoints (ENG-2264)', () => {
  it('keeps the critical sentences and drops praise', () => {
    const points = reviewPoints(
      'The text hook here is good. But for the rest of the video, the payoff is very bad. Compared to the reference ad, I think having background music is important.',
    )
    expect(points.map((p) => p.text)).toEqual([
      'But for the rest of the video, the payoff is very bad.',
      'Compared to the reference ad, I think having background music is important.',
    ])
    expect(points.map((p) => p.checks)).toEqual([['payoff'], ['audio']])
  })

  it('matches whole words only, so "hooked" and "said" match nothing', () => {
    expect(reviewPoints('It should zoom in so the audience would be hooked.')[0].checks).toEqual([])
    expect(reviewPoints('Nothing she said made sense.')[0].checks).toEqual([])
  })

  it('reads an empty or missing comment as no points', () => {
    expect(reviewPoints('')).toEqual([])
    expect(reviewPoints(null)).toEqual([])
  })
})

describe('pointOutcomes (ENG-2264)', () => {
  const points = reviewPoints(
    'The payoff is bad. There should be background music. The AI is weird with her hands. We should have more variations.',
  )

  it('says which check caught a point, which passed it, and which point no check covers', () => {
    const check = run({ ...base, payoff: { pass: true, status: 'warn', reason: 'weak' } })
    const out = pointOutcomes(points, check)
    expect(out.map((o) => o.kind)).toEqual(['caught', 'missed', 'uncovered', 'uncovered'])
    expect(out[0]).toMatchObject({ by: [{ id: 'payoff', status: 'warn' }] })
    expect(out[1]).toMatchObject({ checks: [{ id: 'audio', label: 'Audio quality' }] })
    expect(uncaughtCount(out)).toBe(3)
  })

  it('a version-1 run with no payoff or audio check covers neither', () => {
    const v1 = parseAiCheck({ checks: { brand: base.brand, hook: base.hook, offer: base.offer, cta: base.cta, length: base.length, captions: base.captions }, overall: 'pass' })
    expect(pointOutcomes(points, v1).map((o) => o.kind)).toEqual(['uncovered', 'uncovered', 'uncovered', 'uncovered'])
  })

  it('a failed check catches the point', () => {
    const out = pointOutcomes(reviewPoints('No music at all.'), run({ ...base, audio: { pass: false, reason: 'silent' } }))
    expect(out[0]).toMatchObject({ kind: 'caught', by: [{ id: 'audio', status: 'fail' }] })
  })
})
