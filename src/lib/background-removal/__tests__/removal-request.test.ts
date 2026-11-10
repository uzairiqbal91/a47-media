import { describe, expect, it } from 'vitest'
import { parseRemovalBody } from '@/lib/background-removal/removal-request'
import { birefnetInput, birefnetResultFile } from '@/lib/ai/fal-birefnet'

const ID = '22222222-2222-4222-8222-222222222222'

describe('parseRemovalBody', () => {
  it('reads a library photo with defaults', () => {
    expect(parseRemovalBody({ kind: 'image', generationId: ID })).toEqual({
      source: { kind: 'image', generationId: ID },
      choice: { subject: 'product', quality: 'standard' },
      shownCents: null,
      removalId: null,
    })
  })

  it('reads the job id the browser picked, and drops a bad one (ENG-1984)', () => {
    expect(parseRemovalBody({ kind: 'image', generationId: ID, removalId: ID.toUpperCase() })?.removalId).toBe(ID)
    expect(parseRemovalBody({ kind: 'image', generationId: ID, removalId: 'nope' })?.removalId).toBeNull()
  })

  it('reads an uploaded video with settings and the price shown', () => {
    expect(parseRemovalBody({ kind: 'video', uploadUrl: 'https://x.supabase.co/a.mp4', subject: 'person', quality: 'high', shownCents: 16 })).toMatchObject({
      source: { kind: 'video', uploadUrl: 'https://x.supabase.co/a.mp4' },
      choice: { subject: 'person', quality: 'high' },
      shownCents: 16,
    })
  })

  it('refuses a missing kind, a bad id or an unknown setting', () => {
    expect(parseRemovalBody({ generationId: ID })).toBeNull()
    expect(parseRemovalBody({ kind: 'image', generationId: 'nope' })).toBeNull()
    expect(parseRemovalBody({ kind: 'image', generationId: ID, subject: 'cat' })).toBeNull()
  })
})

describe('fal BiRefNet request and result', () => {
  it('asks for a PNG photo and a WebM video, with the picked model and resolution', () => {
    expect(birefnetInput({ kind: 'image', sourceUrl: 'https://s/p.png', subject: 'detail', quality: 'high' })).toMatchObject({
      image_url: 'https://s/p.png', model: 'Matting', operating_resolution: '2048x2048', output_format: 'png', refine_foreground: true,
    })
    expect(birefnetInput({ kind: 'video', sourceUrl: 'https://s/v.mp4', subject: 'person', quality: 'standard' })).toMatchObject({
      video_url: 'https://s/v.mp4', model: 'Portrait', operating_resolution: '1024x1024', video_output_type: 'VP9 (.webm)',
    })
  })

  it('reads the cut-out file, and nothing without an https link', () => {
    expect(birefnetResultFile('video', { video: { url: 'https://fal.media/v.webm', content_type: 'video/webm', width: 1920, height: 1080, duration: 8 } })).toEqual({
      url: 'https://fal.media/v.webm', contentType: 'video/webm', width: 1920, height: 1080, durationSec: 8,
    })
    expect(birefnetResultFile('image', { image: { url: 'http://fal.media/p.png' } })).toBeNull()
    expect(birefnetResultFile('image', { video: { url: 'https://fal.media/v.webm' } })).toBeNull()
  })
})
