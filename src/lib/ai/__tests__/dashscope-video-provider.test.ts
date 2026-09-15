import { describe, expect, it } from 'vitest'
import { buildWanInput } from '../dashscope-video-provider'

const OWN = (name: string) => `https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/${name}`

describe('buildWanInput', () => {
  it('serializes I2V driving audio in media without input audio_url', () => {
    const input = buildWanInput('wan2.7-i2v', 'The presenter speaks', undefined, {
      media: [
        { type: 'first_frame', url: OWN('presenter.png'), name: 'presenter.png' },
        { type: 'driving_audio', url: OWN('line.wav'), name: 'line.wav', durationSec: 4 },
      ],
    })

    expect(input).toMatchObject({ media: [
      { type: 'first_frame', url: OWN('presenter.png'), name: 'presenter.png' },
      { type: 'driving_audio', url: OWN('line.wav'), name: 'line.wav', durationSec: 4 },
    ] })
    expect(input).not.toHaveProperty('audio_url')
  })

  it('serializes an I2V continuation clip as first_clip media', () => {
    expect(buildWanInput('wan2.7-i2v', 'Continue the motion', undefined, {
      media: [{ type: 'first_clip', url: OWN('clip.mp4'), name: 'clip.mp4', durationSec: 5 }],
    })).toMatchObject({ media: [{ type: 'first_clip', url: OWN('clip.mp4'), name: 'clip.mp4', durationSec: 5 }] })
  })

  it('serializes a legacy I2V imgUrl retry as first_frame media', () => {
    expect(buildWanInput('wan2.7-i2v', 'Animate the still', undefined, {
      imgUrl: OWN('legacy.png'),
    })).toMatchObject({ media: [{ type: 'first_frame', url: OWN('legacy.png'), name: 'input.jpg' }] })
  })

  it('preserves R2V voice beside its visual reference', () => {
    expect(buildWanInput('wan2.7-r2v', 'Image 1 speaks', undefined, {
      media: [{ type: 'reference_image', url: OWN('person.png'), name: 'person.png', reference_voice: OWN('voice.wav') }],
    })).toMatchObject({
      media: [{ type: 'reference_image', reference_voice: OWN('voice.wav') }],
    })
  })
})
