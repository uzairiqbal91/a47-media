import { describe, expect, it } from 'vitest'
import {
  clipAtBoundary,
  fallbackStoryEpisode,
  inventStoryEpisode,
  parseStoryEpisode,
} from '@/lib/automation/story-episode'
import { buildStoryPrompt } from '@/lib/automation/run-story'

describe('clipAtBoundary (ENG-2423)', () => {
  it('returns short text unchanged', () => {
    expect(clipAtBoundary('Hello world.', 80)).toBe('Hello world.')
  })

  it('cuts at a sentence end when one fits', () => {
    const text = 'First sentence here. Second sentence keeps going for a while after that.'
    expect(clipAtBoundary(text, 40)).toBe('First sentence here.')
  })

  it('never ends mid-word', () => {
    const text = 'Guests of the A47 webinar who want a simple demo of how a channel is built.'
    const clipped = clipAtBoundary(text, 55)
    expect(clipped.length).toBeLessThanOrEqual(55)
    // The next character in the source (if any) must not continue a truncated word.
    const at = text.indexOf(clipped)
    expect(at).toBe(0)
    const next = text[clipped.length]
    expect(next === undefined || next === ' ' || /[.!?]/.test(clipped.slice(-1))).toBe(true)
  })

  it('does not leave a trailing partial brand word like "The bran."', () => {
    const text = 'End with a send line and a question. The brand voice is warm and clear for families.'
    const clipped = clipAtBoundary(text, 52)
    expect(clipped).not.toMatch(/bran\.?$/i)
    expect(clipped).toContain('question')
  })
})

describe('parseStoryEpisode / fallback (ENG-2423)', () => {
  it('parses a valid JSON episode', () => {
    const episode = parseStoryEpisode(JSON.stringify({
      title: 'The Missing Note',
      summary: 'Reed and Mara find a lost letter in the desk world.',
      beats: ['Reed opens a drawer.', 'Mara finds a note.', 'They read it together.', 'They smile and wave.'],
      characters: ['Reed', 'Mara'],
      lines: ['Look at this!'],
    }), [])
    expect(episode).toMatchObject({
      title: 'The Missing Note',
      characters: ['Reed', 'Mara'],
    })
    expect(episode?.beats).toHaveLength(4)
  })

  it('rejects episodes that still contain never-say words after stripping fails', () => {
    const episode = parseStoryEpisode(JSON.stringify({
      title: 'Shop now for magic',
      summary: 'Buy the candle today.',
      beats: ['Shop now.', 'Buy it.', 'Order here.'],
      characters: [],
      lines: [],
    }), ['Shop now', 'Buy'])
    expect(episode).toBeNull()
  })

  it('falls back to a deterministic episode from the instruction', () => {
    const episode = fallbackStoryEpisode({
      instruction: 'Daily desk adventures',
      characters: ['Reed', 'Mara'],
      setting: 'a candle shop desk',
    })
    expect(episode.title).toContain('Daily desk')
    expect(episode.beats.length).toBeGreaterThanOrEqual(3)
    expect(episode.characters).toEqual(['Reed', 'Mara'])
  })

  it('inventStoryEpisode uses the model when provided and falls back otherwise', async () => {
    const fromModel = await inventStoryEpisode({
      instruction: 'Tiny Crew World',
      characters: ['Reed'],
      avoid: ['Shop now'],
    }, {
      call: async () => JSON.stringify({
        title: 'Reed\'s Rainy Day',
        summary: 'Reed finds a tiny umbrella and shares it.',
        beats: ['Reed looks at rain.', 'Finds an umbrella.', 'Shares it with Mara.', 'They dance.'],
        characters: ['Reed', 'Mara'],
        lines: ['Stay dry!'],
      }),
    })
    expect(fromModel.title).toBe('Reed\'s Rainy Day')
    expect(fromModel.beats).toHaveLength(4)

    const fallback = await inventStoryEpisode({
      instruction: 'Tiny Crew World',
      characters: ['Reed'],
    }, {
      call: async () => { throw new Error('offline') },
    })
    expect(fallback.title).toBeTruthy()
    expect(fallback.beats.length).toBeGreaterThanOrEqual(3)
  })
})

describe('buildStoryPrompt with concrete episode (ENG-2423)', () => {
  it('embeds the episode and never asks Seedance to invent one', () => {
    const prompt = buildStoryPrompt({
      instruction: 'Tiny Crew World adventures. End with a send line and a question. The brand voice is warm.',
      episode: {
        title: 'The Missing Note',
        summary: 'Reed and Mara find a lost letter.',
        beats: ['Reed opens a letter', 'Mara gasps', 'They hug', 'They wave goodbye'],
        characters: ['Reed', 'Mara'],
        lines: ['We found it!'],
      },
      brandName: 'Wick & Key',
      person: 'Reed and Mara',
      setting: 'a candle shop desk',
      avoid: ['prices', 'faces of real people'],
      voice: { sound: 'Gentle storytime', avoid: 'Buy now' },
    })
    expect(prompt).toContain('Episode title: The Missing Note')
    expect(prompt).toContain('Reed opens a letter')
    expect(prompt).toContain('We found it!')
    expect(prompt).toContain('Never show or say')
    expect(prompt).toContain('Buy now')
    expect(prompt.toLowerCase()).not.toContain('invent one fresh episode')
    expect(prompt).not.toMatch(/\bbran\.?\s*$/i)
    expect(prompt.length).toBeLessThanOrEqual(1800)
  })

  it('keeps characters and never-say when packing against the limit', () => {
    const longTheme = 'A very long series theme. '.repeat(80)
    const prompt = buildStoryPrompt({
      instruction: longTheme,
      episode: {
        title: 'Short Title',
        summary: 'A short summary of the episode that must stay.',
        beats: ['Beat one starts.', 'Beat two continues.', 'Beat three ends.'],
        characters: ['Reed', 'Mara'],
        lines: ['Hello!'],
      },
      avoid: ['Shop now', 'Buy the product', 'Discount code'],
      voice: { sound: 'Warm', avoid: 'Order today' },
    })
    expect(prompt).toContain('Episode title: Short Title')
    expect(prompt).toContain('Characters on screen: Reed, Mara')
    expect(prompt).toContain('Never show or say')
    expect(prompt).toContain('Shop now')
    expect(prompt.length).toBeLessThanOrEqual(1800)
    // No mid-word cut at the end.
    expect(prompt).not.toMatch(/\s\w{1,2}$/)
  })
})
