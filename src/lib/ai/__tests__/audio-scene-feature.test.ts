import { describe, expect, it } from 'vitest'
import { getAudioSceneFeature } from '../audio-scene-feature'

describe('getAudioSceneFeature', () => {
  it('fails closed when Sound Scene is not explicitly enabled', () => {
    expect(getAudioSceneFeature('user-1', {
      AUDIO_STUDIO_SOUND_SCENE_USERS: 'user-1',
      AUDIO_STUDIO_IMAGE_MODE_ENABLED: 'true',
      AUDIO_STUDIO_TIMING_ENABLED: 'true',
    })).toEqual({ soundScene: false, imageMode: false, timing: false })
  })

  it('fails closed for users outside the allowlist', () => {
    expect(getAudioSceneFeature('user-2', {
      AUDIO_STUDIO_SOUND_SCENE_ENABLED: 'true',
      AUDIO_STUDIO_SOUND_SCENE_USERS: 'user-1',
    })).toEqual({ soundScene: false, imageMode: false, timing: false })
  })

  it('enables an allowlisted user and only explicitly enabled capabilities', () => {
    expect(getAudioSceneFeature('user-1', {
      AUDIO_STUDIO_SOUND_SCENE_ENABLED: 'true',
      AUDIO_STUDIO_SOUND_SCENE_USERS: ' user-1 , user-2 ',
      AUDIO_STUDIO_IMAGE_MODE_ENABLED: 'true',
      AUDIO_STUDIO_TIMING_ENABLED: 'false',
    })).toEqual({ soundScene: true, imageMode: true, timing: false })
  })

  it('supports a deliberate wildcard rollout', () => {
    expect(getAudioSceneFeature('any-user', {
      AUDIO_STUDIO_SOUND_SCENE_ENABLED: 'true',
      AUDIO_STUDIO_SOUND_SCENE_USERS: '*',
      AUDIO_STUDIO_TIMING_ENABLED: 'true',
    })).toEqual({ soundScene: true, imageMode: false, timing: true })
  })
})
