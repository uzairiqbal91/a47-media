import { describe, it, expect } from 'vitest'
import { decideVideoRoute, SINGLE_CLIP_MAX_SECONDS } from '../route-video'

describe('decideVideoRoute', () => {
  it('routes a short requested length to a supported single-scene render', () => {
    const d = decideVideoRoute({ requestedSeconds: SINGLE_CLIP_MAX_SECONDS })
    expect(d.route).toBe('single_scene')
  })

  it('routes non-trivial requests to a reviewable multi-scene storyboard', () => {
    expect(decideVideoRoute({}).route).toBe('multi_scene')
    expect(decideVideoRoute({ requestedSeconds: 45 }).route).toBe('multi_scene')
  })
})
