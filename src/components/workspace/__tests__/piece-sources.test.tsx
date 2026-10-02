/**
 * ENG-1000 — a carousel's piece screen lists the articles it was built from, with links, and slide
 * by slide why it has its photo (or none), under the caption and before the tools for changing it.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { ContentDetailPanel } from '../ContentDetailPanel'

vi.mock('next/navigation', () => ({
  usePathname: () => '/w/ws-1',
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), message: vi.fn() } }))

const SOURCES = [
  { name: 'aljazeera.com', url: 'https://www.aljazeera.com/sports/ronaldo', title: 'Why did Ronaldo leave Portugal’s training camp?' },
  { name: 'espn.com', url: 'https://www.espn.com/soccer/story/1' },
]
const SLIDE_PHOTOS = [
  {
    position: 1,
    outcome: 'no_photo',
    why: 'No photo passed: the photos found showed a different place. The slide is text only.',
  },
  {
    position: 2,
    outcome: 'photo',
    from: { outlet: 'heavy.com', url: 'https://heavy.com/sports/ronaldo-exit/' },
    why: 'Found by the web photo search, not in a cited article.',
  },
]

function carousel(overrides: Record<string, unknown> = {}) {
  return {
    id: 'co-1', title: 'Three things', summary: '', formatName: 'Carousel', formatCategory: 'carousel',
    reviewStatus: 'pending_review', rejectionReason: null, content: {},
    carouselCopy: {
      slides: [1, 2].map((n) => ({ content: { headline: `Slide ${n}`, image_url: `https://example.com/s${n}.png` } })),
      caption: 'The caption a reviewer must read.',
    },
    photoCredits: ['Photo: heavy.com'],
    sources: SOURCES,
    slidePhotos: SLIDE_PHOTOS,
    carouselQa: null, generatedImageUrls: [], renderVariants: [],
    audioFile: null, videoUrl: null, videoStatus: null,
    createdAt: '2026-10-01T00:00:00Z', guidelineVerdict: null,
    ...overrides,
  }
}

function mount(detail: Record<string, unknown>) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.endsWith('/detail')) return new Response(JSON.stringify(detail), { status: 200 })
    return new Response(JSON.stringify({}), { status: 200 })
  }))
  return render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} onRequestReject={vi.fn()} />)
}

function before(a: Element, b: Element): boolean {
  return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
}

afterEach(() => vi.unstubAllGlobals())

describe('the Sources block on a carousel', () => {
  it('links every source, headline first, in a new tab', async () => {
    mount(carousel())
    const block = await screen.findByTestId('piece-sources')
    expect(within(block).getByText('Sources (2)')).toBeTruthy()
    const aljazeera = within(block).getByRole('link', { name: /Why did Ronaldo leave/ })
    expect(aljazeera.getAttribute('href')).toBe('https://www.aljazeera.com/sports/ronaldo')
    expect(aljazeera.getAttribute('target')).toBe('_blank')
    expect(aljazeera.getAttribute('rel')).toContain('noopener')
    // No stored headline: the outlet is the link.
    expect(within(block).getByRole('link', { name: 'espn.com' }).getAttribute('href')).toBe('https://www.espn.com/soccer/story/1')
  })

  it('says, slide by slide, where the photo came from and why — or why there is none', async () => {
    mount(carousel())
    const noPhoto = await screen.findByTestId('slide-photo-1')
    expect(noPhoto.textContent).toContain('Slide 1 · No photo')
    expect(noPhoto.textContent).toContain('the photos found showed a different place')
    const photo = screen.getByTestId('slide-photo-2')
    expect(photo.textContent).toContain('Slide 2 · Photo from heavy.com')
    expect(within(photo).getByRole('link', { name: 'heavy.com' }).getAttribute('href')).toBe('https://heavy.com/sports/ronaldo-exit/')
    expect(photo.textContent).toContain('Found by the web photo search')
  })

  it('sits under the caption and above the tools for changing the piece', async () => {
    mount(carousel())
    const block = await screen.findByTestId('piece-sources')
    const caption = screen.getByText('The caption a reviewer must read.')
    const tools = screen.getByText('Re-render and Canva export').closest('details')!
    expect(before(caption, block)).toBe(true)
    expect(before(block, tools)).toBe(true)
  })

  it('says so when the piece cites nothing', async () => {
    mount(carousel({ sources: [], slidePhotos: [] }))
    expect(await screen.findByText('This piece cites no sources.')).toBeTruthy()
  })

  it('renders nothing from a deployment that does not send the fields — never "no sources"', async () => {
    mount(carousel({ sources: undefined, slidePhotos: undefined }))
    await screen.findByText('The caption a reviewer must read.')
    expect(screen.queryByTestId('piece-sources')).toBeNull()
    expect(screen.queryByText('This piece cites no sources.')).toBeNull()
  })
})

describe('ENG-980 — the Brand claims box, next to Sources (team only)', () => {
  const brandClaims = {
    labelled: [
      { text: 'We make the best coffee in Dubai.', label: 'Opinion', origin: 'operator' },
      { text: 'Our app cuts reporting time in half.', label: 'Brand claim', origin: 'brand_kit' },
    ],
    checked: [{ text: 'Our coffee is better than Starbucks.', why: 'It names a competitor' }],
  }

  it('labels the brand\'s own lines, names what stays checked, and says the labels are not printed', async () => {
    mount(carousel({ brandClaims }))
    const box = await screen.findByTestId('piece-brand-claims')
    expect(within(box).getByText('Brand claims (3)')).toBeTruthy()
    expect(within(box).getByText('Opinion')).toBeTruthy()
    expect(within(box).getByText('Brand claim')).toBeTruthy()
    expect(box.textContent).toContain("The operator's own words. Not fact-checked against the news.")
    expect(box.textContent).toContain('From the Brand Kit list.')
    expect(box.textContent).toContain('It names a competitor. It needs a source or your approval.')
    expect(box.textContent).toContain('They are not printed on the post.')
    // Beside Sources, before it.
    expect(before(box, screen.getByTestId('piece-sources'))).toBe(true)
  })

  it('a text piece shows it too (a scheduled post closing on a Brand Kit claim)', async () => {
    const kit = 'Torchlight 10 turns a news story into a carousel in under ten minutes.'
    mount(carousel({
      formatName: 'Custom Text', formatCategory: 'text', carouselCopy: null, generatedImageUrls: [],
      content: { content: { body: `Editors still verify.\n\n${kit}` } },
      brandClaims: { labelled: [{ text: kit, label: 'Brand claim', origin: 'brand_kit' }], checked: [] },
    }))
    const box = await screen.findByTestId('piece-brand-claims')
    expect(box.textContent).toContain(kit)
    expect(box.textContent).toContain('From the Brand Kit list.')
  })

  it('a piece with none shows no box', async () => {
    mount(carousel({ brandClaims: null }))
    await screen.findByTestId('piece-sources')
    expect(screen.queryByTestId('piece-brand-claims')).toBeNull()
  })
})
