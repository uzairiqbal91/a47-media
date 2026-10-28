import { describe, expect, it } from 'vitest'
import { CLIP_LENGTH_LABEL, videoLengthLabel } from '@/lib/ai/video-length'

describe('videoLengthLabel (ENG-1730)', () => {
  it('prefers the saved length over the requested one', () => {
    expect(videoLengthLabel({ duration_sec: 9, options: { duration: -1 } })).toBe('9s')
    expect(videoLengthLabel({ duration_sec: 9, options: { duration: 5 } }, ' s')).toBe('9 s')
  })

  it('never prints a -1 "match the clip" request (production job ba8b531b…)', () => {
    expect(videoLengthLabel({ duration_sec: null, options: { duration: -1 } })).toBe(CLIP_LENGTH_LABEL)
    expect(videoLengthLabel({ options: { duration: -1 } }, ' s')).toBe('Clip length')
  })

  it('falls back to the requested length when none is saved, as before', () => {
    expect(videoLengthLabel({ duration_sec: null, options: { duration: 5 } })).toBe('5s')
    expect(videoLengthLabel({ options: { duration: 4.04 } })).toBe('4s')
  })

  it('shows nothing when no length is known', () => {
    expect(videoLengthLabel({ duration_sec: null, options: {} })).toBeNull()
    expect(videoLengthLabel({ options: null })).toBeNull()
    expect(videoLengthLabel({ duration_sec: 0, options: { duration: '5' } })).toBeNull()
  })
})
