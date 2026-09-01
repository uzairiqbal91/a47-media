import { describe, expect, it } from 'vitest'

import { evaluateVideoRoute } from '@/lib/agent/routing/video-routing-policy'

describe('evaluateVideoRoute', () => {
  it('routes an explicit short duration to a single scene', () => {
    const result = evaluateVideoRoute({
      subject: 'Deliver this short update.',
      sourceKind: 'article',
      explicitRoute: 'single_scene',
      durationSeconds: 8,
    })
    expect(result.selectedRoute).toBe('single_scene')
    expect(result.clarificationRequired).toBe(false)
  })

  it('routes papers through the supported multi-scene storyboard', () => {
    const result = evaluateVideoRoute({ subject: 'Explain this paper.', sourceKind: 'paper' })
    expect(result.selectedRoute).toBe('multi_scene_storyboard')
    expect(result.candidates.map(({ route }) => route)).toEqual([
      'single_scene',
      'multi_scene_storyboard',
    ])
  })
})
