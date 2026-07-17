import { describe, it, expect } from 'vitest'
import { decideVideoRoute, HEYGEN_SCRIPT_CAP, SINGLE_CLIP_MAX_SECONDS } from '../route-video'

const withPresenter = { presenterAvatarId: 'preset-1', voiceSlug: 'ali' }
const noPresenter = { presenterAvatarId: null, voiceSlug: null }

describe('decideVideoRoute', () => {
  it('routes to avatar when a presenter+voice is configured and the script is short', () => {
    const d = decideVideoRoute({ videoConfig: withPresenter, script: 'Hi there, quick update.' })
    expect(d.route).toBe('avatar')
  })

  it('routes to avatar on an explicit use_avatar ask (chat override)', () => {
    const d = decideVideoRoute({ videoConfig: withPresenter, script: 'Hello', wantsAvatar: true })
    expect(d.route).toBe('avatar')
  })

  it('a script OVER the HeyGen cap can NEVER route to avatar (no failed HeyGen spend)', () => {
    const longScript = 'x'.repeat(HEYGEN_SCRIPT_CAP + 1)
    const d = decideVideoRoute({ videoConfig: withPresenter, script: longScript, wantsAvatar: true })
    expect(d.route).not.toBe('avatar')
    expect(d.reason).toMatch(/cap/i)
  })

  it('avatar requested but no presenter configured → falls to scene-based', () => {
    const d = decideVideoRoute({ videoConfig: noPresenter, script: 'Hello', wantsAvatar: true, requestedSeconds: 8 })
    expect(d.route).toBe('single_scene')
  })

  it('explicit format:"scene" skips the avatar path even with a presenter', () => {
    const d = decideVideoRoute({ videoConfig: withPresenter, script: 'Hi', explicitFormat: 'scene', requestedSeconds: 8 })
    expect(d.route).toBe('single_scene')
  })

  it('a short requested length with no presenter → single scene', () => {
    const d = decideVideoRoute({ videoConfig: noPresenter, requestedSeconds: SINGLE_CLIP_MAX_SECONDS })
    expect(d.route).toBe('single_scene')
  })

  it('a non-trivial request (no presenter, no/long length) defaults to multi_scene — no spend', () => {
    expect(decideVideoRoute({ videoConfig: noPresenter }).route).toBe('multi_scene')
    expect(decideVideoRoute({ videoConfig: noPresenter, requestedSeconds: 45 }).route).toBe('multi_scene')
  })

  it('avatar needs an actual script — a configured presenter with no script is not an avatar route', () => {
    const d = decideVideoRoute({ videoConfig: withPresenter, script: null, requestedSeconds: 40 })
    expect(d.route).toBe('multi_scene')
  })

  it('a presenter configured but only voice missing → not avatar-feasible', () => {
    const d = decideVideoRoute({
      videoConfig: { presenterAvatarId: 'preset-1', voiceSlug: null },
      script: 'Hi',
      requestedSeconds: 8,
    })
    expect(d.route).toBe('single_scene')
  })
})
