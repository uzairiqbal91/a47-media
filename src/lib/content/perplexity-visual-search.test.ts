import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/openrouter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/openrouter')>()
  return { ...actual, callOpenRouterWithCitations: vi.fn() }
})
vi.mock('@/lib/content/source-image', () => ({ extractSourcePhoto: vi.fn() }))
vi.mock('@/lib/content/source-photo-validation', () => ({ isUsableSourcePhoto: vi.fn() }))

import { callOpenRouterWithCitations } from '@/lib/ai/openrouter'
import { buildVisualSearchPrompt, discoverFocusedVisualSources, discoverPerplexityVisualSources } from '@/lib/content/perplexity-visual-search'
import { extractSourcePhoto } from '@/lib/content/source-image'
import { isUsableSourcePhoto } from '@/lib/content/source-photo-validation'

describe('discoverPerplexityVisualSources', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.OPENROUTER_API_KEY = 'test-key'
  })

  it('turns cited pages into traced usable and rejected image candidates', async () => {
    vi.mocked(callOpenRouterWithCitations).mockResolvedValue({
      content: 'Two relevant reports.',
      citations: [
        { url: 'https://news.example/a', title: 'Report A' },
        { url: 'https://news.example/b', title: 'Report B' },
      ],
    })
    vi.mocked(extractSourcePhoto)
      .mockResolvedValueOnce({ imageUrl: 'https://cdn.example/a.jpg' })
      .mockResolvedValueOnce(null)
    vi.mocked(isUsableSourcePhoto).mockResolvedValueOnce(true)

    const result = await discoverPerplexityVisualSources({
      articleTitle: 'Exact event',
      slides: [{ position: 1, headline: 'What happened' }],
      requestedImages: 2,
    })

    expect(result.status).toBe('completed')
    expect(result.candidatePages).toEqual([
      {
        pageUrl: 'https://news.example/a',
        outlet: 'news.example',
        pageTitle: 'Report A',
        imageUrl: 'https://cdn.example/a.jpg',
        status: 'usable',
      },
      {
        pageUrl: 'https://news.example/b',
        outlet: 'news.example',
        pageTitle: 'Report B',
        status: 'no_share_image',
      },
    ])
  })

  it('skips paid search when verified images already satisfy the carousel', async () => {
    const result = await discoverPerplexityVisualSources({
      articleTitle: 'Exact event',
      slides: [],
      requestedImages: 0,
    })

    expect(result.status).toBe('skipped')
    expect(callOpenRouterWithCitations).not.toHaveBeenCalled()
  })

  it('fails open so the existing AI fallback can continue', async () => {
    vi.mocked(callOpenRouterWithCitations).mockRejectedValue(new Error('provider unavailable'))

    const result = await discoverPerplexityVisualSources({
      articleTitle: 'Exact event',
      slides: [{ position: 1, headline: 'What happened' }],
      requestedImages: 1,
    })

    expect(result.status).toBe('failed')
    expect(result.error).toContain('provider unavailable')
  })
})

describe('buildVisualSearchPrompt', () => {
  const base = {
    articleTitle: 'Anthony Loke opens Penang Sentral',
    slides: [{ position: 1, headline: 'A new northern gateway' }],
    requestedImages: 3,
  }

  it('leads with the named subjects the photo has to depict', () => {
    const prompt = buildVisualSearchPrompt({
      ...base,
      protectedEntities: ['Anthony Loke', 'Penang Sentral'],
    })
    expect(prompt).toContain('must depict these named subjects: Anthony Loke, Penang Sentral')
  })

  it('demands the specific occurrence rather than the topic', () => {
    const prompt = buildVisualSearchPrompt({ ...base, eventLabel: 'ceremony' })
    expect(prompt).toContain('specific ceremony')
    expect(prompt).toContain('not the general topic')
  })

  it('steers toward outlets comparable to the verified reporting', () => {
    const prompt = buildVisualSearchPrompt({ ...base, sourceOutlets: ['The Star', 'Bernama'] })
    expect(prompt).toContain('The Star, Bernama')
  })

  it('omits the subject and event lines when the story names neither', () => {
    const prompt = buildVisualSearchPrompt(base)
    expect(prompt).not.toContain('must depict these named subjects')
    expect(prompt).not.toContain('not the general topic')
    expect(prompt).toContain('Anthony Loke opens Penang Sentral')
    expect(prompt).not.toContain('SEARCH ANGLE')
  })

  it('ENG-891 — each of the photo desk\'s angles says what to look for, and never a stock library', () => {
    const event = buildVisualSearchPrompt({ ...base, focus: 'event', eventLabel: 'opening ceremony', eventDate: '2026-09-20' })
    expect(event).toContain('SEARCH ANGLE: photographs of the exact occurrence — opening ceremony (2026-09-20)')
    const entity = buildVisualSearchPrompt({ ...base, focus: 'entity', protectedEntities: ['Penang Sentral'] })
    expect(entity).toContain('the named subjects themselves — Penang Sentral')
    expect(entity).toContain('company press rooms')
    expect(buildVisualSearchPrompt({ ...base, focus: 'broad' })).toContain('Wikimedia Commons')
    expect(event).toContain('Never a stock-photo library')
  })

  it('ENG-2245 — the person angle asks for pages whose main photo is the named people, on any occasion', () => {
    const person = buildVisualSearchPrompt({ ...base, focus: 'person', protectedEntities: ['Mattar Al Tayer'], eventLabel: 'groundbreaking' })
    expect(person).toContain('pages whose main photograph shows the named people below')
    expect(person).toContain('SEARCH ANGLE: pages whose MAIN photograph shows Mattar Al Tayer themselves')
    expect(person).not.toContain('for this exact event')
    expect(person).not.toContain('They must show the specific groundbreaking')
    expect(person).toContain('Never a stock-photo library')
  })
})

describe('ENG-891 — the photo desk\'s web search', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.OPENROUTER_API_KEY = 'test-key'
  })

  it('searches three angles, asks each for every picture slide, and merges them in order without duplicates', async () => {
    vi.mocked(callOpenRouterWithCitations)
      .mockResolvedValueOnce({ content: '', citations: [{ url: 'https://a.example/event', title: 'Event' }] })
      .mockResolvedValueOnce({ content: '', citations: [{ url: 'https://a.example/event', title: 'Event again' }, { url: 'https://gov.example/press', title: 'Press room' }] })
      .mockRejectedValueOnce(new Error('broad search down'))
    vi.mocked(extractSourcePhoto).mockImplementation(async (url: string) => ({ imageUrl: `${url}.jpg`, pageText: `text of ${url}` }))
    vi.mocked(isUsableSourcePhoto).mockResolvedValue(true)
    const result = await discoverFocusedVisualSources({ articleTitle: 'Blue Line opens', slides: [{ position: 1, headline: 'a' }, { position: 2, headline: 'b' }], requestedImages: 5 })
    expect(callOpenRouterWithCitations).toHaveBeenCalledTimes(3)
    const prompts = vi.mocked(callOpenRouterWithCitations).mock.calls.map((call) => call[1] as string)
    expect(prompts.map((prompt) => prompt.match(/SEARCH ANGLE: \w+/)?.[0])).toEqual(['SEARCH ANGLE: photographs', 'SEARCH ANGLE: photographs', 'SEARCH ANGLE: broader'])
    expect(prompts[0]).toContain('We need 5 additional distinct editorial photos')
    expect(result.status).toBe('completed')
    expect(result.candidatePages.map((page) => [page.pageUrl, page.focus, page.pageText])).toEqual([
      ['https://a.example/event', 'event', 'text of https://a.example/event'],
      ['https://gov.example/press', 'entity', 'text of https://gov.example/press'],
    ])
    expect(result.searches).toEqual([
      { focus: 'event', status: 'completed', pages: 1 },
      { focus: 'entity', status: 'completed', pages: 2 },
      { focus: 'broad', status: 'failed', pages: 0, error: 'broad search down' },
    ])
  })

  it('ENG-2245 — with named people, a person angle runs first, asked about those people only', async () => {
    vi.mocked(callOpenRouterWithCitations).mockReset()
    vi.mocked(extractSourcePhoto).mockReset()
    vi.mocked(callOpenRouterWithCitations).mockResolvedValue({ content: '', citations: [] })
    const result = await discoverFocusedVisualSources({
      articleTitle: 'Al Ittihad Road upgrade', slides: [{ position: 3, headline: 'c' }], requestedImages: 1,
      protectedEntities: ['Mattar Al Tayer', 'Al Ittihad Road'], people: ['Mattar Al Tayer'],
    })
    expect(result.searches?.map((search) => search.focus)).toEqual(['person', 'event'])
    const prompts = vi.mocked(callOpenRouterWithCitations).mock.calls.map((call) => call[1] as string)
    expect(prompts[0]).toContain('MAIN photograph shows Mattar Al Tayer themselves')
    expect(prompts[0]).not.toContain('Al Ittihad Road themselves')
    // No people: the angles as before.
    vi.mocked(callOpenRouterWithCitations).mockClear()
    const plain = await discoverFocusedVisualSources({ articleTitle: 'x', slides: [{ position: 3, headline: 'c' }], requestedImages: 1 })
    expect(plain.searches?.map((search) => search.focus)).toEqual(['event'])
  })

  it('scales to the shortfall: one angle for one or two photos, and stops reading pages once it has enough (review, 1 Oct)', async () => {
    vi.mocked(callOpenRouterWithCitations).mockReset()
    vi.mocked(extractSourcePhoto).mockReset()
    vi.mocked(callOpenRouterWithCitations).mockResolvedValue({
      content: '',
      citations: Array.from({ length: 9 }, (_, index) => ({ url: `https://news${index}.example/story`, title: `Story ${index}` })),
    })
    vi.mocked(extractSourcePhoto).mockImplementation(async (url: string) => ({ imageUrl: `${url}.jpg` }))
    vi.mocked(isUsableSourcePhoto).mockResolvedValue(true)
    const result = await discoverFocusedVisualSources({ articleTitle: 'Blue Line opens', slides: [{ position: 3, headline: 'c' }], requestedImages: 1 })
    expect(callOpenRouterWithCitations).toHaveBeenCalledTimes(1)
    expect(result.searches?.map((search) => search.focus)).toEqual(['event'])
    // Two usable photos are enough for one slide: the first wave of three pages, not all nine.
    expect(extractSourcePhoto).toHaveBeenCalledTimes(3)
    expect(result.candidatePages).toHaveLength(3)
  })
})
