import { afterEach, describe, expect, it } from 'vitest'
import { imageDataUrl, ownedStudioPreview, promptChatTurnContent } from './prompt-chat-media'

describe('prompt chat media', () => {
  const previous = process.env.NEXT_PUBLIC_SUPABASE_URL
  afterEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = previous
  })

  it('accepts this user\'s studio object and refuses anyone else', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    expect(ownedStudioPreview(
      'https://proj.supabase.co/storage/v1/object/sign/ai_videos/pub-1/uploads/clip.mp4?token=abc',
      'pub-1',
    )).toEqual({ bucket: 'ai_videos', path: 'pub-1/uploads/clip.mp4' })
    expect(ownedStudioPreview(
      'https://proj.supabase.co/storage/v1/object/sign/ai_videos/other/uploads/clip.mp4',
      'pub-1',
    )).toBeNull()
    expect(ownedStudioPreview('https://cdn.example/car.png', 'pub-1')).toBeNull()
  })

  it('labels a photo before the image and puts a clip note in text', () => {
    const content = promptChatTurnContent({
      userText: 'match the sheet',
      images: [{ token: '@Image 1', label: 'sheet', dataUrl: 'data:image/png;base64,QQ==' }],
      videos: [{ token: '@Video 1', label: 'clip', note: 'A hand holds the bottle.' }],
    })
    expect(content).toEqual([
      { type: 'text', text: '@Image 1 (sheet):' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,QQ==' } },
      { type: 'text', text: '@Video 1 (clip): A hand holds the bottle.' },
      { type: 'text', text: 'match the sheet' },
    ])
    expect(imageDataUrl(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toMatch(/^data:image\/png;base64,/)
  })
})
