// @vitest-environment node
/** ENG-1303 — a carousel's caption tells its whole story: a hook and the story, at most 80 words, never a list. */
import { describe, expect, it, vi } from 'vitest'

import { CAPTION_STORY_MAX_WORDS, carouselCaptionSystem, fitCaptionStory, storyWordCount, writeCarouselCaption } from '../carousel-caption'

describe('fitCaptionStory — PURE', () => {
  it('a numbered list (the old styled caption) becomes prose', () => {
    const fixed = fitCaptionStory('Introducing VideoClaw\n1. The challenge of video creation\n2. Generating ads at scale')
    expect(fixed).toBe('Introducing VideoClaw\nThe challenge of video creation. Generating ads at scale.')
    expect(fixed).not.toMatch(/^\d+\./m)
  })

  it('over 80 words ends at the last full sentence inside the limit; hashtags do not count and stay', () => {
    const sentence = 'VideoClaw turns a plain prompt into a finished video in minutes. '
    const long = `${sentence.repeat(9).trim()}\n\n#AI #video`
    expect(storyWordCount(long)).toBeGreaterThan(CAPTION_STORY_MAX_WORDS)
    const fitted = fitCaptionStory(long)
    expect(storyWordCount(fitted)).toBeLessThanOrEqual(CAPTION_STORY_MAX_WORDS)
    expect(fitted).toMatch(/minutes\.\n\n#AI #video$/)
  })

  it('one marked line is prose, not a list (review of #1696)', () => {
    expect(fitCaptionStory('2026. What a year for AI video.\n\nVideoClaw launched.')).toBe('2026. What a year for AI video.\n\nVideoClaw launched.')
    expect(fitCaptionStory('- Not a list, just a dash.')).toBe('- Not a list, just a dash.')
  })

  it('a caption inside the limit is unchanged; one long sentence is cut with an ellipsis', () => {
    expect(fitCaptionStory('A hook.\n\nThe story in two sentences. Short.')).toBe('A hook.\n\nThe story in two sentences. Short.')
    const run = Array.from({ length: 100 }, (_, i) => `word${i}`).join(' ')
    expect(fitCaptionStory(run).endsWith('…')).toBe(true)
    expect(storyWordCount(fitCaptionStory(run))).toBe(CAPTION_STORY_MAX_WORDS)
  })
})

describe('writeCarouselCaption', () => {
  const slides = [{ headline: 'Introducing VideoClaw', body: 'Describe a video; it makes it.' }, { headline: 'Ads at scale', body: '100 ads for A/B testing.' }]
  const reply = (caption: string) => ({ content: JSON.stringify({ caption }), finishReason: 'stop', model: 'm', usage: null, costUsd: 0.001, requestId: 'r' })

  it('asks for one story, a hook, at most 80 words, no list, the brand\'s guideline on emojis and hashtags', async () => {
    const call = vi.fn(async () => reply('VideoClaw makes videos from a sentence.\n\nIts founder shows 100 ads made from one prompt.'))
    const out = await writeCarouselCaption({ brandName: 'Torchlight 10', guideline: 'Never use emojis.', slides, workspaceId: 'ws', call: call as never })
    expect(out).toBe('VideoClaw makes videos from a sentence.\n\nIts founder shows 100 ads made from one prompt.')
    const [system, user] = call.mock.calls[0] as unknown as [string, string]
    expect(system).toMatch(/tells the whole story/)
    expect(system).toMatch(/at most 80 words/)
    expect(system).toMatch(/never a list/)
    expect(system).toMatch(/SEVERAL different stories: open with the theme/)
    expect(user).toMatch(/<guideline>[\s\S]*Never use emojis/)
    expect(user).toMatch(/Slide 2: Ads at scale — 100 ads for A\/B testing\./)
  })

  it('no guideline: no emojis or hashtags; a list answer is fixed; a failure is null (the caller falls back)', async () => {
    const call = vi.fn(async () => reply('Hook.\n1. One\n2. Two'))
    expect(await writeCarouselCaption({ brandName: 'B', guideline: null, slides, workspaceId: 'ws', call: call as never })).toBe('Hook.\nOne. Two.')
    expect(String((call.mock.calls[0] as unknown[])[1])).toMatch(/no emojis, no hashtags/)
    expect(await writeCarouselCaption({ brandName: 'B', guideline: null, slides, workspaceId: 'ws', call: vi.fn(async () => { throw new Error('down') }) as never })).toBeNull()
    expect(carouselCaptionSystem('B')).toMatch(/no sources, credits, handles or links/)
  })
})
