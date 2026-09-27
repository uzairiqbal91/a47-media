import { expect, it } from 'vitest'
import { getMusicFeature } from '../music-feature'

const USER = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'

it('fails closed without both switch and exact allowlist membership', () => {
  expect(getMusicFeature(USER, {})).toBe(false)
  expect(getMusicFeature(USER, { AUDIO_STUDIO_MUSIC_ENABLED: 'true' })).toBe(false)
  expect(getMusicFeature(USER, { AUDIO_STUDIO_MUSIC_ENABLED: 'false', AUDIO_STUDIO_MUSIC_ALLOWLIST: USER })).toBe(false)
  expect(getMusicFeature(USER, { AUDIO_STUDIO_MUSIC_ENABLED: 'true', AUDIO_STUDIO_MUSIC_ALLOWLIST: USER })).toBe(true)
  expect(getMusicFeature(OTHER, { AUDIO_STUDIO_MUSIC_ENABLED: 'true', AUDIO_STUDIO_MUSIC_ALLOWLIST: USER })).toBe(false)
})

it('accepts only a sole wildcard for broad release', () => {
  expect(getMusicFeature(USER, { AUDIO_STUDIO_MUSIC_ENABLED: 'true', AUDIO_STUDIO_MUSIC_ALLOWLIST: '*' })).toBe(true)
  expect(getMusicFeature(USER, { AUDIO_STUDIO_MUSIC_ENABLED: 'true', AUDIO_STUDIO_MUSIC_ALLOWLIST: `*,${USER}` })).toBe(false)
})
