import { describe, expect, it } from 'vitest'
import { getWanR2vDurationBounds, parseWan27Media } from '@/lib/ai/wan-video-inputs'

const own = (name: string) => 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/' + name

describe('Wan 2.7 media contract', () => {
  it('accepts first and last frames with driving audio', () => {
    expect(parseWan27Media('i2v', [
      { type: 'first_frame', url: own('start.png'), name: 'start.png' },
      { type: 'last_frame', url: own('end.png'), name: 'end.png' },
      { type: 'driving_audio', url: own('line.mp3'), name: 'line.mp3', durationSec: 4 },
    ])).toMatchObject({ ok: true, mode: 'first_last_frame' })
  })

  it('rejects driving audio on video continuation', () => {
    expect(parseWan27Media('i2v', [
      { type: 'first_clip', url: own('clip.mp4'), name: 'clip.mp4', durationSec: 5 },
      { type: 'driving_audio', url: own('line.mp3'), name: 'line.mp3' },
    ])).toEqual({ ok: false, error: 'Driving audio is not supported when continuing a video' })
  })

  it('sets the R2V cap to the registry maximum with image-only references', () => {
    expect(getWanR2vDurationBounds([
      { type: 'reference_image', url: own('person.png'), name: 'person.png' },
    ])).toEqual({ min: 2, max: 10 })
  })

  it('sets the R2V cap to ten seconds if a reference is a video', () => {
    expect(getWanR2vDurationBounds([
      { type: 'reference_video', url: own('person.mp4'), name: 'person.mp4', durationSec: 8 },
    ])).toEqual({ min: 2, max: 10 })
  })
})
