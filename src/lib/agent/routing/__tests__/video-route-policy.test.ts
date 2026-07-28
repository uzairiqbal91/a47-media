import { describe, expect, it } from 'vitest'

import { evaluateVideoRoutePolicy } from '../video-route-policy'
import { HEYGEN_SCRIPT_CAP, SINGLE_CLIP_MAX_SECONDS } from '@/lib/agent/video/route-video'

const withPresenter = { presenterAvatarId: 'preset-1', voiceSlug: 'ali' }
const noPresenter = { presenterAvatarId: null, voiceSlug: null }

describe('evaluateVideoRoutePolicy', () => {
  it('matches legacy decideVideoRoute outcomes while adding structured metadata', () => {
    const decision = evaluateVideoRoutePolicy({
      videoConfig: withPresenter,
      script: 'Hi there, quick update.',
    })
    expect(decision.selectedRoute).toBe('avatar')
    expect(decision.decisionType).toBe('video_route')
    expect(decision.policyVersion).toBe('video-route-v1')
    expect(decision.candidates).toHaveLength(3)
    expect(decision.confidence).toBeGreaterThan(0.8)
    expect(decision.reasonCodes).toContain('avatar_feasible')
  })

  it('flags missing information for ambiguous multi-scene requests', () => {
    const decision = evaluateVideoRoutePolicy({ videoConfig: noPresenter })
    expect(decision.selectedRoute).toBe('multi_scene')
    expect(decision.needsClarification).toBe(true)
    expect(decision.missingInformation).toContain('video_length_or_format_intent')
  })

  it('never stores raw script text in evidence signals', () => {
    const decision = evaluateVideoRoutePolicy({
      videoConfig: withPresenter,
      script: 'Secret operator script that must not be echoed verbatim.',
    })
    const serialized = JSON.stringify(decision)
    expect(serialized).not.toContain('Secret operator script')
    expect(decision.evidence.some((item) => item.signal.startsWith('script_length_'))).toBe(true)
  })

  it('scores avatar below single scene when explicit scene format is set', () => {
    const decision = evaluateVideoRoutePolicy({
      videoConfig: withPresenter,
      script: 'Hi',
      explicitFormat: 'scene',
      requestedSeconds: 8,
    })
    expect(decision.selectedRoute).toBe('single_scene')
    const avatar = decision.candidates.find((candidate) => candidate.route === 'avatar')
    const single = decision.candidates.find((candidate) => candidate.route === 'single_scene')
    expect(avatar && single && avatar.score < single.score).toBe(true)
  })

  it('records script-over-cap reason codes without selecting avatar', () => {
    const longScript = 'x'.repeat(HEYGEN_SCRIPT_CAP + 1)
    const decision = evaluateVideoRoutePolicy({
      videoConfig: withPresenter,
      script: longScript,
      wantsAvatar: true,
    })
    expect(decision.selectedRoute).not.toBe('avatar')
    expect(decision.reasonCodes).toContain('script_over_avatar_cap')
  })

  it('keeps short-length single scene parity', () => {
    const decision = evaluateVideoRoutePolicy({
      videoConfig: noPresenter,
      requestedSeconds: SINGLE_CLIP_MAX_SECONDS,
    })
    expect(decision.selectedRoute).toBe('single_scene')
  })
})
