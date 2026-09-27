export interface MusicFeatureEnv {
  AUDIO_STUDIO_MUSIC_ENABLED?: string
  AUDIO_STUDIO_MUSIC_ALLOWLIST?: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function getMusicFeature(userId: string, env: MusicFeatureEnv = process.env as MusicFeatureEnv): boolean {
  if (env.AUDIO_STUDIO_MUSIC_ENABLED !== 'true' || !UUID.test(userId)) return false
  const allowlist = env.AUDIO_STUDIO_MUSIC_ALLOWLIST?.split(',').map(value => value.trim().toLowerCase()) ?? []
  if (allowlist.length === 1 && allowlist[0] === '*') return true
  return allowlist.every(value => UUID.test(value)) && allowlist.includes(userId.toLowerCase())
}
