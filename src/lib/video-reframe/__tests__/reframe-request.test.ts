import { describe, expect, it } from 'vitest'
import { parseReframeBody } from '@/lib/video-reframe/reframe-request'

const gen = '11111111-1111-4111-8111-111111111111'

describe('parseReframeBody', () => {
  it('reads an AI fill request', () => {
    expect(parseReframeBody({ generationId: gen, mode: 'ai_fill', aspectRatio: '16:9', resolution: '1080p', prompt: ' x ', shownCents: 810 })).toEqual({
      source: { generationId: gen },
      choice: { mode: 'ai_fill', aspectRatio: '16:9', resolution: '1080p', prompt: 'x', position: null },
      shownCents: 810,
      reframeId: null,
    })
  })
  it('keeps the job id the browser picked, only when it is a UUID', () => {
    const id = '22222222-2222-4222-8222-222222222222'
    expect(parseReframeBody({ generationId: gen, mode: 'ai_fill', aspectRatio: '16:9', reframeId: id })?.reframeId).toBe(id)
    expect(parseReframeBody({ generationId: gen, mode: 'ai_fill', aspectRatio: '16:9', reframeId: 'x' })?.reframeId).toBeNull()
  })
  it('defaults to 720p and keeps a dragged crop box only for crop', () => {
    const crop = parseReframeBody({ uploadUrl: 'https://x/y.mp4', mode: 'crop_follow', aspectRatio: '9:16', position: { x: 0.3, y: 0.5 } })
    expect(crop?.choice.resolution).toBe('720p')
    expect(crop?.choice.position).toEqual({ x: 0.3, y: 0.5 })
    expect(parseReframeBody({ generationId: gen, mode: 'ai_fill', aspectRatio: '9:16', position: { x: 0.3, y: 0.5 } })?.choice.position).toBeNull()
  })
  it('refuses bad input', () => {
    expect(parseReframeBody({ generationId: gen, mode: 'stretch', aspectRatio: '9:16' })).toBeNull()
    expect(parseReframeBody({ generationId: gen, mode: 'ai_fill', aspectRatio: 'tall' })).toBeNull()
    expect(parseReframeBody({ generationId: 'nope', mode: 'ai_fill', aspectRatio: '9:16' })).toBeNull()
    expect(parseReframeBody({ generationId: gen, mode: 'ai_fill', aspectRatio: '9:16', resolution: '4k' })).toBeNull()
  })
})
