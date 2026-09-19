import { describe, expect, it } from 'vitest'
import { getAudioSceneFeature } from '../audio-scene-feature'

describe('getAudioSceneFeature', () => {
  it('fails closed when Sound Scene is not explicitly enabled', () => {
    expect(getAudioSceneFeature({
      AUDIO_STUDIO_IMAGE_MODE_ENABLED: 'true',
      AUDIO_STUDIO_TIMING_ENABLED: 'true',
    })).toEqual({ soundScene: false, imageMode: false, timing: false })
  })

  it('enables Sound Scene for every user when its global flag is enabled', () => {
    expect(getAudioSceneFeature({
      AUDIO_STUDIO_SOUND_SCENE_ENABLED: 'true',
      AUDIO_STUDIO_IMAGE_MODE_ENABLED: 'true',
      AUDIO_STUDIO_TIMING_ENABLED: 'false',
    })).toEqual({ soundScene: true, imageMode: true, timing: false })
  })
})
