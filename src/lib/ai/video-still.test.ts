import { describe, expect, it } from 'vitest'
import { videoStillFromOptions } from './video-still'

describe('videoStillFromOptions', () => {
  it('uses a saved image and ignores an extend clip', () => {
    expect(videoStillFromOptions({ firstFrameUrl: 'https://media.example/beach.jpg' })).toBe('https://media.example/beach.jpg')
    expect(videoStillFromOptions({
      references: [{ type: 'video', role: 'reference_video', url: 'https://media.example/clip.mp4' }],
    })).toBeNull()
    expect(videoStillFromOptions({
      references: [{ type: 'image', role: 'reference_image', url: 'https://media.example/face.png' }],
    })).toBe('https://media.example/face.png')
    expect(videoStillFromOptions({
      media: [{ type: 'reference_image', url: 'https://media.example/logo.png' }],
    })).toBe('https://media.example/logo.png')
    expect(videoStillFromOptions({
      media: [{ type: 'reference_audio', url: 'https://media.example/voice.wav' }],
    })).toBeNull()
    expect(videoStillFromOptions(null)).toBeNull()
  })
})
