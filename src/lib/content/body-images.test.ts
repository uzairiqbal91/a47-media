import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mock the embedding backend so source ranking is deterministic and offline.
vi.mock('@/lib/ai/embeddings', () => ({ generateEmbeddings: vi.fn() }))

import { generateEmbeddings } from '@/lib/ai/embeddings'
import {
  countWords,
  targetImageCount,
  splitBodyAndFootnote,
  splitProseIntoChunks,
  rankSourcesForChunks,
  WORDS_PER_IMAGE,
} from './body-images'
import type { Source } from './sources'

const mockedEmbed = vi.mocked(generateEmbeddings)

/** Build a paragraph of exactly `n` words. */
const words = (n: number, tag = 'w') =>
  Array.from({ length: n }, (_, i) => `${tag}${i}`).join(' ')

beforeEach(() => mockedEmbed.mockReset())

describe('countWords', () => {
  it('counts whitespace-delimited words and handles empties', () => {
    expect(countWords('one two three')).toBe(3)
    expect(countWords('  spaced   out \n words ')).toBe(3)
    expect(countWords('')).toBe(0)
    expect(countWords('   ')).toBe(0)
  })
})

describe('targetImageCount', () => {
  it('is ceil(words / 200), min 1, matching the lead ratio (hero counts as #1)', () => {
    expect(targetImageCount(0)).toBe(1) // empty → still the hero
    expect(targetImageCount(150)).toBe(1) // 0–200 → 1
    expect(targetImageCount(200)).toBe(1)
    expect(targetImageCount(201)).toBe(2) // 200–400 → 2
    expect(targetImageCount(400)).toBe(2)
    expect(targetImageCount(1000)).toBe(5) // 1000 → 5
    expect(targetImageCount(1400)).toBe(7) // 1400 → 7
  })
  it('caps at the per-story maximum', () => {
    expect(targetImageCount(100000)).toBe(8)
  })
})

describe('splitBodyAndFootnote', () => {
  it('peels the appended Sources block off the prose', () => {
    const body = `${words(50)}\n\n---\nSources:\n1. Reuters — https://reuters.com/x`
    const { prose, footnote } = splitBodyAndFootnote(body)
    expect(prose).toBe(words(50))
    expect(footnote).toContain('Sources:')
    expect(footnote).not.toContain('w0 w1') // prose stays out of the footnote
  })
  it('returns the whole body as prose when there is no footnote', () => {
    const body = words(30)
    expect(splitBodyAndFootnote(body)).toEqual({ prose: body, footnote: '' })
  })

  it('IGNORES a bare "Sources:" in prose with no structural rule (the unsafe-substring trap)', () => {
    // `hasSourcesBlock` is a deliberately unsafe bare `includes('Sources:')` — splitting on it cut the
    // article at a word the writer used and silently excluded every later paragraph from images.
    // Only OUR structural `---\nSources:` footnote counts.
    const body = `Sources: close to the deal say talks collapsed.\n\n${words(50)}`
    expect(splitBodyAndFootnote(body)).toEqual({ prose: body, footnote: '' })
  })

  it('splits at the LAST structural marker when the prose also quotes one', () => {
    const quoted = `The style guide says to end with\n\n---\nSources:\nlike so.`
    const real = '\n\n---\nSources:\n1. Reuters — https://reuters.com/x'
    const { prose, footnote } = splitBodyAndFootnote(quoted + real)
    expect(footnote).toBe('---\nSources:\n1. Reuters — https://reuters.com/x')
    expect(prose).toContain('like so.')
  })
})

describe('splitProseIntoChunks', () => {
  it('packs paragraphs into ~200-word chunks (one chunk per image slot)', () => {
    // 6 paragraphs × 100 words = 600 words → 3 chunks of ~200.
    const prose = Array.from({ length: 6 }, (_, i) => words(100, `p${i}_`)).join('\n\n')
    const chunks = splitProseIntoChunks(prose)
    expect(chunks).toHaveLength(3)
    chunks.forEach((c) => expect(countWords(c)).toBeGreaterThanOrEqual(WORDS_PER_IMAGE))
  })

  it('keeps a single short article as one chunk (hero-only, no body images)', () => {
    expect(splitProseIntoChunks(words(120))).toHaveLength(1)
  })

  it('never splits mid-paragraph — a lone huge paragraph stays one chunk', () => {
    expect(splitProseIntoChunks(words(800))).toHaveLength(1)
  })

  it('folds a thin trailing remainder into the previous chunk', () => {
    // 200 + 20 words → the 20-word tail should not spawn its own thin image.
    const prose = `${words(200, 'a')}\n\n${words(20, 'b')}`
    const chunks = splitProseIntoChunks(prose)
    expect(chunks).toHaveLength(1)
    expect(chunks[0]).toContain('b0')
  })

  it('returns nothing for empty prose', () => {
    expect(splitProseIntoChunks('   ')).toEqual([])
  })
})

describe('rankSourcesForChunks', () => {
  const sources: Source[] = [
    { url: 'https://a.com', title: 'Alpha', source_name: 'A' },
    { url: 'https://b.com', title: 'Bravo', source_name: 'B' },
  ]

  it('ranks each chunk by cosine similarity to the source embeddings', async () => {
    // chunk vectors then source vectors. chunk0 aligns with source1, chunk1 with source0.
    mockedEmbed.mockResolvedValue([
      [0, 1], // chunk 0
      [1, 0], // chunk 1
      [1, 0], // source 0 (Alpha)
      [0, 1], // source 1 (Bravo)
    ])
    const ranked = await rankSourcesForChunks(['c0', 'c1'], sources)
    expect(ranked[0][0]).toBe(1) // chunk 0 → Bravo first
    expect(ranked[1][0]).toBe(0) // chunk 1 → Alpha first
  })

  it('falls back to citation order when embeddings are unusable (catch branch)', async () => {
    // Right count, but the vectors are null — cosine() dereferences them and throws inside the try,
    // exercising the catch. (A rejected mock would be cleaner, but vitest's spy flags the mocked
    // rejection as unhandled regardless of how the caller consumes it.)
    mockedEmbed.mockResolvedValue([null, null, null, null] as unknown as number[][])
    const ranked = await rankSourcesForChunks(['c0', 'c1'], sources)
    expect(ranked).toEqual([
      [0, 1],
      [0, 1],
    ])
  })

  it('falls back to citation order on a malformed embedding count', async () => {
    mockedEmbed.mockResolvedValue([[1, 0]]) // too few vectors
    const ranked = await rankSourcesForChunks(['c0'], sources)
    expect(ranked).toEqual([[0, 1]])
  })

  it('returns identity ranking when there are no sources', async () => {
    expect(await rankSourcesForChunks(['c0'], [])).toEqual([[]])
    expect(mockedEmbed).not.toHaveBeenCalled()
  })
})
