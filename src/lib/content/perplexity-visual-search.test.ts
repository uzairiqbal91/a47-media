import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/openrouter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/openrouter')>()
  return { ...actual, callOpenRouterWithCitations: vi.fn() }
})
vi.mock('@/lib/content/source-image', () => ({ extractSourceImageUrl: vi.fn() }))
vi.mock('@/lib/content/source-photo-validation', () => ({ isUsableSourcePhoto: vi.fn() }))

import { callOpenRouterWithCitations } from '@/lib/ai/openrouter'
import { buildVisualSearchPrompt, discoverPerplexityVisualSources } from '@/lib/content/perplexity-visual-search'
import { extractSourceImageUrl } from '@/lib/content/source-image'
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
    vi.mocked(extractSourceImageUrl)
      .mockResolvedValueOnce('https://cdn.example/a.jpg')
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
  })
})
