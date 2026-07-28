import { describe, expect, it } from 'vitest'

import { evaluateRoutingCorpus } from '../harness'
import { redactSensitiveRoutingText, redactUrlForAudit } from '../../redaction'

describe('routing evaluation harness', () => {
  it('achieves full route accuracy on corpus v1', () => {
    const report = evaluateRoutingCorpus()
    expect(report.routeAccuracy).toBe(1)
    expect(report.reasonCodeValidityRate).toBe(1)
    expect(report.evidenceGroundingRate).toBe(1)
    expect(report.highConfidenceWrongRouteRate).toBe(0)
  })

  it('reports clarification accuracy for ambiguous cases', () => {
    const report = evaluateRoutingCorpus()
    expect(report.clarificationAccuracy).toBe(1)
    expect(report.caseResults.filter((result) => result.clarificationExpected).length).toBeGreaterThan(0)
  })

  it('builds a confusion matrix with expected dimensions', () => {
    const report = evaluateRoutingCorpus()
    expect(Object.keys(report.confusionMatrix)).toEqual(['avatar', 'single_scene', 'multi_scene'])
    expect(report.totalCases).toBeGreaterThan(5)
  })
})

describe('routing redaction', () => {
  it('replaces free text with a length-only sentinel', () => {
    expect(redactSensitiveRoutingText('operator secret script')).toBe('[redacted:22 chars]')
    expect(redactSensitiveRoutingText('')).toBeNull()
  })

  it('strips query strings from audit URLs', () => {
    expect(redactUrlForAudit('https://Example.com/path?token=secret')).toBe('https://example.com/path')
  })
})
