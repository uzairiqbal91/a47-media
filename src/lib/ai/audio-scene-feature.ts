export interface AudioSceneFeatureEnv {
  AUDIO_STUDIO_SOUND_SCENE_ENABLED?: string
  AUDIO_STUDIO_IMAGE_MODE_ENABLED?: string
  AUDIO_STUDIO_TIMING_ENABLED?: string
}

export interface AudioSceneFeature {
  soundScene: boolean
  imageMode: boolean
  timing: boolean
}

export function getAudioSceneFeature(
  env: AudioSceneFeatureEnv = process.env as AudioSceneFeatureEnv,
): AudioSceneFeature {
  const soundScene = env.AUDIO_STUDIO_SOUND_SCENE_ENABLED === 'true'

  return {
    soundScene,
    imageMode: soundScene && env.AUDIO_STUDIO_IMAGE_MODE_ENABLED === 'true',
    timing: soundScene && env.AUDIO_STUDIO_TIMING_ENABLED === 'true',
  }
}
