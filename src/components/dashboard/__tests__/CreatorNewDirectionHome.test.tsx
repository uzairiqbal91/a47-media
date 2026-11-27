import type React from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CreatorNewDirectionHome } from '../CreatorNewDirectionHome'
import { consumeCreationPrefill } from '@/lib/dashboard/creation-prefill'
import { VIDEO_STUDIO_TEMPLATES } from '@/lib/dashboard/video-studio-templates'
import { inspirationCatalog, type VideoInspirationItem } from '@/lib/dashboard/inspiration-catalog'

const showcaseClip: VideoInspirationItem = {
  id: 'showcase-jennifer',
  title: 'jennifer_lopez',
  alt: 'jennifer_lopez',
  prompt: 'ONE UNBROKEN 15-SECOND TAKE',
  type: 'video',
  previewSrc: 'https://example.supabase.co/storage/v1/object/sign/ai_videos/showcase/jennifer.mp4',
  posterSrc: '',
  width: 1920,
  height: 1080,
  publishedAt: '2026-10-06T07:17:56.519Z',
  rank: 0,
  videoPrefill: { model: 'seedance-2-5', duration: 15, ratio: '16:9', generateAudio: true },
}

/** Server flight promises notify `.then()` listeners and return undefined. */
function flightThenable<T>(settle: (resolve: (value: T) => void) => void): Promise<T> {
  const listeners: Array<(value: T) => void> = []
  let settled: T | undefined
  let ready = false
  const thenable = {
    then(onFulfilled?: (value: T) => unknown) {
      if (onFulfilled) {
        if (ready) onFulfilled(settled as T)
        else listeners.push(onFulfilled)
      }
      return undefined
    },
  }
  settle((value) => {
    ready = true
    settled = value
    listeners.splice(0).forEach((listener) => listener(value))
  })
  return thenable as unknown as Promise<T>
}

const { push, generateHomeMedia } = vi.hoisted(() => ({ push: vi.fn(), generateHomeMedia: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
// Every card on screen loads here; the four-at-once limit has its own tests (visible-card-video).
vi.mock('@/components/creation/visible-card-video', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/components/creation/visible-card-video')>(),
  CardPlaybackLimit: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock('@/lib/dashboard/home-generate', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/dashboard/home-generate')>(),
  generateHomeMedia,
}))

describe('CreatorNewDirectionHome UGC rail', () => {
  beforeEach(() => {
    push.mockClear()
    generateHomeMedia.mockClear()
    window.sessionStorage.clear()
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(target: Element) {
        this.callback([{ target, isIntersecting: true, intersectionRatio: 1 } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
      }
      disconnect() {}
      unobserve() {}
    })
  })
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it('shows the three UGC clips Fish picked (ENG-1316) instead of the image starters', () => {
    render(<CreatorNewDirectionHome />)
    const ugc = screen.getByRole('region', { name: 'UGC' })

    expect(within(ugc).getByText('UGC ad')).toBeInTheDocument()
    expect(within(ugc).getByText('Froggy Prince')).toBeInTheDocument()
    expect(within(ugc).getByText('Serum review')).toBeInTheDocument()
    expect(ugc.querySelectorAll('video')).toHaveLength(3)
    // ENG-1316 Part B: the card plays the light 480p copy; the preview keeps the original.
    expect(ugc.querySelector('video[src="/home/cards/froggy-prince.mp4"]')).toBeInTheDocument()
    expect(ugc.querySelector('video[src="/home/ugc/froggy-prince.mp4"]')).not.toBeInTheDocument()
    for (const title of ['Plated dish', 'Terrace door', 'Gallery walk', 'Café rush']) {
      expect(within(ugc).queryByText(title)).not.toBeInTheDocument()
    }
    expect(within(ugc).queryByText('Soft horizon')).not.toBeInTheDocument()
    expect(within(ugc).queryByText('Kickflip')).not.toBeInTheDocument()
    expect(within(ugc).queryByText('Poolside modern')).not.toBeInTheDocument()
    expect(within(ugc).queryByText('Three olives')).not.toBeInTheDocument()
  })

  it('keeps starter cards in place and puts an unlabelled approved clip in More from A47', () => {
    render(<CreatorNewDirectionHome publishedCards={[showcaseClip]} />)
    const starters = screen.getByRole('region', { name: 'A good place to start' })
    const ugc = screen.getByRole('region', { name: 'UGC' })
    const seedance = screen.getByRole('region', { name: 'More from A47' })

    expect(within(starters).getByText('UGC ad')).toBeInTheDocument()
    expect(within(starters).queryByText('jennifer_lopez')).not.toBeInTheDocument()
    expect(within(ugc).queryByText('jennifer_lopez')).not.toBeInTheDocument()
    expect(within(seedance).getByText('jennifer_lopez')).toBeInTheDocument()
    expect(seedance.querySelector('video')).toHaveAttribute('src', `${showcaseClip.previewSrc}#t=0.1`)
    expect(ugc.compareDocumentPosition(seedance) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('does not throw while the published rails are still loading', () => {
    const publishedPagePromise = flightThenable<{ cards: []; hasMore: false }>((resolve) => { void resolve })
    expect(() => render(<CreatorNewDirectionHome publishedPagePromise={publishedPagePromise} />)).not.toThrow()
    expect(screen.getByRole('heading', { name: 'What are we making today?' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'A good place to start' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'UGC' })).toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Loading more videos' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'More from A47' })).not.toBeInTheDocument()
  })

  it('shows the hero and prompt while published clips are still on the way', () => {
    const publishedPagePromise = {
      then(onFulfilled?: (page: { cards: []; hasMore: false }) => unknown) {
        onFulfilled?.({ cards: [], hasMore: false })
        return undefined
      },
    } as unknown as Promise<{ cards: []; hasMore: false }>

    render(<CreatorNewDirectionHome publishedPagePromise={publishedPagePromise} />)

    expect(screen.getByRole('heading', { name: 'What are we making today?' })).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Describe your idea, or add a reference…')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'UGC' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'More from A47' })).not.toBeInTheDocument()
  })

  it('renders video genre starters in "A good place to start" and unlabelled showcase cards in "More from A47" below UGC', async () => {
    const showcaseCards = [
      {
        id: 'showcase-1',
        title: 'jighit',
        prompt: 'Cinematic continuous handheld shot',
        alt: 'jighit',
        type: 'video' as const,
        previewSrc: 'https://cdn.example.com/jighit.mp4',
        posterSrc: 'https://cdn.example.com/jighit.jpg',
        width: 1920,
        height: 1080,
        publishedAt: '2026-10-06T00:00:00.000Z',
        rank: 1,
      },
      {
        id: 'showcase-2',
        title: 'yernaz',
        prompt: 'Surreal scale-play performance film',
        alt: 'yernaz',
        type: 'video' as const,
        previewSrc: 'https://cdn.example.com/yernaz.mp4',
        posterSrc: 'https://cdn.example.com/yernaz.jpg',
        width: 1080,
        height: 1920,
        publishedAt: '2026-10-06T00:00:00.000Z',
        rank: 2,
      },
    ]

    const pending: Array<() => void> = []
    class DeferredImage {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_src: string) {
        pending.push(() => this.onload?.())
      }
    }
    vi.stubGlobal('Image', DeferredImage)
    const publishedPagePromise = {
      then(onFulfilled?: (page: { cards: typeof showcaseCards; hasMore: boolean }) => unknown) {
        onFulfilled?.({ cards: showcaseCards, hasMore: false })
        return undefined
      },
    } as unknown as Promise<{ cards: typeof showcaseCards; hasMore: boolean }>

    render(<CreatorNewDirectionHome publishedPagePromise={publishedPagePromise} />)

    await act(async () => {
      pending.splice(0).forEach((load) => load())
    })

    const starterRegion = screen.getByRole('region', { name: 'A good place to start' })
    const ugcRegion = screen.getByRole('region', { name: 'UGC' })
    const seedanceRegion = screen.getByRole('region', { name: 'More from A47' })

    for (const title of ['UGC ad', 'Product hero', 'Fashion', 'Cinematic']) {
      expect(within(starterRegion).getByText(title)).toBeInTheDocument()
    }
    expect(starterRegion.querySelectorAll('video')).toHaveLength(4)
    expect(within(starterRegion).queryByText('jighit')).not.toBeInTheDocument()
    expect(within(starterRegion).queryByText('yernaz')).not.toBeInTheDocument()

    // UGC has the UGC clips
    expect(within(ugcRegion).getByText('Froggy Prince')).toBeInTheDocument()

    // Unlabelled showcase cards go in "More from A47" (ENG-1316)
    expect(within(seedanceRegion).getByText('jighit')).toBeInTheDocument()
    expect(within(seedanceRegion).getByText('yernaz')).toBeInTheDocument()

    // Order of sections in document
    const regions = screen.getAllByRole('region')
    const regionNames = regions.map((r) => r.getAttribute('aria-labelledby'))
    const starterIndex = regionNames.indexOf('home-start-heading')
    const ugcIndex = regionNames.indexOf('home-ugc-heading')
    const seedanceIndex = regionNames.indexOf('home-more-heading')

    expect(starterIndex).toBeLessThan(ugcIndex)
    expect(ugcIndex).toBeLessThan(seedanceIndex)
  })

  it('groups labelled showcase cards into the use-case sections in order, unlabelled ones last (ENG-1316)', () => {
    const card = (id: string, title: string, useCase: VideoInspirationItem['useCase']): VideoInspirationItem => ({
      ...showcaseClip, id, title, alt: title, useCase,
    })
    render(<CreatorNewDirectionHome publishedCards={[
      card('showcase-c1', 'Desert dusk', 'cinematic'),
      card('showcase-u1', 'Sneaker review', 'ugc'),
      card('showcase-p1', 'Serum pour', 'product'),
      card('showcase-n1', 'Untagged walk', null),
      card('showcase-f1', 'Café outfit', 'fashion'),
    ]} />)

    const ugc = screen.getByRole('region', { name: 'UGC' })
    expect(within(ugc).getByText('Froggy Prince')).toBeInTheDocument()
    expect(within(ugc).getByText('Sneaker review')).toBeInTheDocument()
    // Fish's hand-picked UGC clips lead the section.
    expect(within(ugc).getByText('Froggy Prince').compareDocumentPosition(within(ugc).getByText('Sneaker review')) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(within(screen.getByRole('region', { name: 'Product showcases' })).getByText('Serum pour')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Fashion & lifestyle' })).getByText('Café outfit')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Cinematic storytelling' })).getByText('Desert dusk')).toBeInTheDocument()
    const more = screen.getByRole('region', { name: 'More from A47' })
    expect(within(more).getByText('Untagged walk')).toBeInTheDocument()
    expect(within(more).queryByText('Serum pour')).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Seedance 2.5' })).not.toBeInTheDocument()

    const order = screen.getAllByRole('region').map((r) => r.getAttribute('aria-labelledby')).filter((id) => id?.startsWith('home-'))
    expect(order).toEqual([
      'home-start-heading', 'home-ugc-heading', 'home-product-heading',
      'home-fashion-heading', 'home-cinematic-heading', 'home-more-heading',
    ])
  })

  it('leaves out use-case sections with no videos', () => {
    render(<CreatorNewDirectionHome publishedCards={[showcaseClip]} />)
    expect(screen.getByRole('region', { name: 'UGC' })).toBeInTheDocument()
    for (const name of ['Product showcases', 'Fashion & lifestyle', 'Cinematic storytelling']) {
      expect(screen.queryByRole('region', { name })).not.toBeInTheDocument()
    }
  })

  it('recreates an opening video example in Video Studio without generating', () => {
    render(<CreatorNewDirectionHome />)
    const starter = VIDEO_STUDIO_TEMPLATES.find((item) => item.id === 'video-studio-cinematic')!
    const region = screen.getByRole('region', { name: 'A good place to start' })
    fireEvent.click(within(region).getByRole('button', { name: 'Recreate Cinematic' }))
    expect(push).toHaveBeenCalledWith('/dashboard/ai-videos')
    expect(consumeCreationPrefill('video')).toEqual({ mode: 'video', prompt: starter.prompt })
    expect(generateHomeMedia).not.toHaveBeenCalled()
  })

  it('keeps published model settings when recreating directly from Home', () => {
    render(<CreatorNewDirectionHome publishedCards={[showcaseClip]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Recreate jennifer_lopez' }))
    expect(consumeCreationPrefill('video')).toEqual({
      mode: 'video', prompt: showcaseClip.prompt, model: 'seedance-2-5',
      options: { duration: 15, ratio: '16:9', generateAudio: true },
    })
    expect(push).toHaveBeenCalledWith('/dashboard/ai-videos')
    expect(generateHomeMedia).not.toHaveBeenCalled()
  })

  it('recreates an audio example in Sound scene with its references', () => {
    const item = inspirationCatalog.find((example) => example.type === 'audio')!
    render(<CreatorNewDirectionHome publishedCards={[item]} />)
    fireEvent.click(screen.getByRole('button', { name: `Recreate ${item.title}` }))
    expect(push).toHaveBeenCalledWith('/dashboard/ai-audio?mode=sound-scene')
    expect(consumeCreationPrefill('sound-scene')).toMatchObject({
      mode: 'sound-scene', prompt: item.prompt,
      ...(item.type === 'audio' ? { durationSeconds: item.durationSeconds, promptParts: item.promptParts } : {}),
    })
    expect(generateHomeMedia).not.toHaveBeenCalled()
  })

  it('lays cards out in rows of four at their real shape (ENG-1316 Part B)', () => {
    const wide = Array.from({ length: 5 }, (_, index) => ({ ...showcaseClip, id: `showcase-${index}`, title: `Example ${index}` }))
    const tall = { ...showcaseClip, id: 'showcase-tall', title: 'Tall one', width: 1080, height: 1920 }
    render(<CreatorNewDirectionHome publishedCards={[...wide.slice(0, 3), tall, ...wide.slice(3)]} />)
    const region = screen.getByRole('region', { name: 'More from A47' })
    const rows = region.querySelectorAll<HTMLElement>('[data-home-row]')
    expect(rows).toHaveLength(2)
    expect(rows[0].style.getPropertyValue('--home-row')).toBe('1.7778fr 1.7778fr 1.7778fr 0.5625fr')
    // A short row keeps its cards at full-row size: empty columns take the row's own shape.
    expect(rows[1].style.getPropertyValue('--home-row')).toBe('1.7778fr 1.7778fr 1.7778fr 1.7778fr')
    expect(within(region).getByRole('button', { name: 'Preview Tall one' }).closest('article')).toHaveStyle({ aspectRatio: String(9 / 16) })
  })

})
