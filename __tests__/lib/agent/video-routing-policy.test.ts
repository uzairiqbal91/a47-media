import { describe, expect, it } from 'vitest'

import { evaluateVideoRoutingCorpus } from '@/lib/agent/routing/evaluation'
import { VIDEO_ROUTING_CORPUS } from '@/lib/agent/routing/video-routing-corpus'
import { evaluateVideoRoute } from '@/lib/agent/routing/video-routing-policy'

describe('evaluateVideoRoute', () => {
  it('refuses an explicit route that is not eligible', () => {
    const result = evaluateVideoRoute({
      subject: 'Use a presenter for this very long script.',
      sourceKind: 'article',
      explicitRoute: 'avatar',
      presenterRequested: true,
      scriptCharacterCount: 1_500,
    })

    expect(result).toMatchObject({
      selectedRoute: null,
      clarificationRequired: true,
    })
    expect(result.reasonCodes).toContain('route_not_eligible')
  })

  it('does not enable paper explainers merely because a paper was supplied', () => {
    const result = evaluateVideoRoute({
      subject: 'Explain this paper.',
      sourceKind: 'paper',
      paperExplainerEnabled: false,
    })

    expect(result.selectedRoute).not.toBe('paper_explainer')
    expect(result.candidates.find(({ route }) => route === 'paper_explainer'))
      .toMatchObject({ eligible: false })
  })
})

describe('video routing corpus', () => {
  it('passes the checked-in baseline corpus', () => {
    const report = evaluateVideoRoutingCorpus(VIDEO_ROUTING_CORPUS)

    expect(report.failed).toBe(0)
    expect(report.routeAccuracy).toBe(1)
    expect(report.clarificationAccuracy).toBe(1)
    expect(report.reasonCodeAccuracy).toBe(1)
    expect(report.highConfidenceWrongRouteRate).toBe(0)
    expect(report.accuracyByTag).toMatchObject({
      ambiguous: 1,
      clear: 1,
      feature_gated: 1,
      follow_up: 1,
      safety: 1,
    })
  })
})
