import { describe, expect, it } from 'vitest'
import { beatsFromTimestamps, stripAudioTags } from '@/lib/ai/reel/beats-from-timestamps'
import type { CharAlignment } from '@/lib/ai/elevenlabs-tts'

/** Even per-character alignment (0.1s/char) for the exact string — mirrors the 1:1 API contract. */
function align(text: string, perChar = 0.1): CharAlignment {
  const characters = Array.from(text)
  return {
    characters,
    startTimesS: characters.map((_c, i) => +(i * perChar).toFixed(4)),
    endTimesS: characters.map((_c, i) => +((i + 1) * perChar).toFixed(4)),
  }
}

describe('stripAudioTags', () => {
  it('removes v3 audio tags and collapses whitespace', () => {
    expect(stripAudioTags('[excited] Wow. [building tension] Gone.')).toBe('Wow. Gone.')
    expect(stripAudioTags('No tags here.')).toBe('No tags here.')
  })
})

describe('beatsFromTimestamps', () => {
  it('maps each sentence to its real spoken time', () => {
    const text = 'The funds lost money. Never.'
    const beats = beatsFromTimestamps(text, align(text), 2.8)
    expect(beats).toHaveLength(2)
    expect(beats[0].voText).toBe('The funds lost money.')
    expect(beats[1].voText).toBe('Never.')
    // first opens at 0, last closes on the true duration, monotonic
    expect(beats[0].startS).toBe(0)
    expect(beats.at(-1)!.endS).toBe(2.8)
    beats.reduce((prev, b) => { expect(b.startS).toBeGreaterThanOrEqual(prev); expect(b.endS).toBeGreaterThan(b.startS); return b.endS }, 0)
  })

  it('strips audio tags from voText while keeping offset-accurate times', () => {
    const text = '[excited] Wow. [sad] Gone.'
    const beats = beatsFromTimestamps(text, align(text), 2.6)
    expect(beats.map((b) => b.voText)).toEqual(['Wow.', 'Gone.'])
    // times come from the real char positions (tags included in the alignment), not word count
    expect(beats[0].startS).toBe(0)
    expect(beats[1].startS).toBeGreaterThan(beats[0].endS - 1) // second beat starts later in the clip
  })

  it('returns [] when there is no alignment or duration', () => {
    expect(beatsFromTimestamps('Hi.', { characters: [], startTimesS: [], endTimesS: [] }, 5)).toEqual([])
    expect(beatsFromTimestamps('Hi.', align('Hi.'), 0)).toEqual([])
  })
})
