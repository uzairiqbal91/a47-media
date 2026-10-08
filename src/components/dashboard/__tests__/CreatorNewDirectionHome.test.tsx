import { act, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CreatorNewDirectionHome } from '../CreatorNewDirectionHome'
import type { VideoInspirationItem } from '@/lib/dashboard/inspiration-catalog'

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

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

describe('CreatorNewDirectionHome UGC rail', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('shows the four real UGC clips instead of the image starters', () => {
    render(<CreatorNewDirectionHome />)
    const ugc = screen.getByRole('region', { name: 'UGC' })

    expect(within(ugc).getByText('Plated dish')).toBeInTheDocument()
    expect(within(ugc).getByText('Terrace door')).toBeInTheDocument()
    expect(within(ugc).getByText('Gallery walk')).toBeInTheDocument()
    expect(within(ugc).getByText('Café rush')).toBeInTheDocument()
    expect(within(ugc).queryByText('Soft horizon')).not.toBeInTheDocument()
    expect(within(ugc).queryByText('Kickflip')).not.toBeInTheDocument()
    expect(within(ugc).queryByText('Poolside modern')).not.toBeInTheDocument()
    expect(within(ugc).queryByText('Three olives')).not.toBeInTheDocument()
  })

  it('keeps starter cards in place and plays approved clips under UGC', () => {
    render(<CreatorNewDirectionHome publishedCards={[showcaseClip]} />)
    const starters = screen.getByRole('region', { name: 'A good place to start' })
    const ugc = screen.getByRole('region', { name: 'UGC' })
    const seedance = screen.getByRole('region', { name: 'Seedance 2.5' })

    expect(within(starters).getByText('Monumental passage')).toBeInTheDocument()
    expect(within(starters).queryByText('jennifer_lopez')).not.toBeInTheDocument()
    expect(within(ugc).queryByText('jennifer_lopez')).not.toBeInTheDocument()
    expect(within(seedance).getByText('jennifer_lopez')).toBeInTheDocument()
    expect(within(seedance).getByRole('button', { name: /jennifer_lopez/i }).querySelector('video')).toHaveAttribute('src', showcaseClip.previewSrc)
    expect(ugc.compareDocumentPosition(seedance) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('does not throw while the Seedance rail is still loading', () => {
    const publishedCardsPromise = flightThenable<[]>((resolve) => { void resolve })
    expect(() => render(<CreatorNewDirectionHome publishedCardsPromise={publishedCardsPromise} />)).not.toThrow()
    expect(screen.getByRole('heading', { name: 'What are we making today?' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'A good place to start' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'UGC' })).toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Loading Seedance 2.5' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Seedance 2.5' })).not.toBeInTheDocument()
  })

  it('shows the hero and prompt while Seedance clips are still on the way', () => {
    const publishedCardsPromise = {
      then(onFulfilled?: (cards: []) => unknown) {
        onFulfilled?.([])
        return undefined
      },
    } as unknown as Promise<[]>

    render(<CreatorNewDirectionHome publishedCardsPromise={publishedCardsPromise} />)

    expect(screen.getByRole('heading', { name: 'What are we making today?' })).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Describe your idea, or add a reference…')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'UGC' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Seedance 2.5' })).not.toBeInTheDocument()
  })

  it('renders original starters in "A good place to start" and showcase cards under "Seedance 2.5" below UGC', async () => {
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
    const publishedCardsPromise = {
      then(onFulfilled?: (cards: typeof showcaseCards) => unknown) {
        onFulfilled?.(showcaseCards)
        return undefined
      },
    } as unknown as Promise<typeof showcaseCards>

    render(<CreatorNewDirectionHome publishedCardsPromise={publishedCardsPromise} />)

    await act(async () => {
      pending.splice(0).forEach((load) => load())
    })

    const starterRegion = screen.getByRole('region', { name: 'A good place to start' })
    const ugcRegion = screen.getByRole('region', { name: 'UGC' })
    const seedanceRegion = screen.getByRole('region', { name: 'Seedance 2.5' })

    // "A good place to start" has original image starters, not showcase cards
    expect(within(starterRegion).getByText('Monumental passage')).toBeInTheDocument()
    expect(within(starterRegion).getByText('After-hours edition')).toBeInTheDocument()
    expect(within(starterRegion).queryByText('jighit')).not.toBeInTheDocument()
    expect(within(starterRegion).queryByText('yernaz')).not.toBeInTheDocument()

    // UGC has the UGC clips
    expect(within(ugcRegion).getByText('Plated dish')).toBeInTheDocument()

    // "Seedance 2.5" rail has the showcase cards
    expect(within(seedanceRegion).getByText('jighit')).toBeInTheDocument()
    expect(within(seedanceRegion).getByText('yernaz')).toBeInTheDocument()

    // Order of sections in document
    const regions = screen.getAllByRole('region')
    const regionNames = regions.map((r) => r.getAttribute('aria-labelledby'))
    const starterIndex = regionNames.indexOf('home-start-heading')
    const ugcIndex = regionNames.indexOf('home-ugc-heading')
    const seedanceIndex = regionNames.indexOf('home-seedance-heading')

    expect(starterIndex).toBeLessThan(ugcIndex)
    expect(ugcIndex).toBeLessThan(seedanceIndex)
  })

  it('groups showcase cards by model into separate rails (e.g. Seedance 2.5 and Genjutsu)', () => {
    const publishedCards: any[] = [
      {
        id: 'showcase-s1',
        title: 'Sushi Bistro',
        alt: 'Sushi Bistro',
        prompt: 'Chef preparing sushi',
        type: 'video',
        previewSrc: 'https://example.com/s1.mp4',
        posterSrc: 'https://example.com/s1.jpg',
        width: 1280,
        height: 720,
        publishedAt: '2026-10-06T00:00:00.000Z',
        rank: 0,
        videoPrefill: { model: 'seedance-2-5', duration: 5, ratio: '16:9', generateAudio: true },
      },
      {
        id: 'showcase-g1',
        title: 'Dance Motion',
        alt: 'Dance Motion',
        prompt: 'Hip hop dancer moving fluidly',
        type: 'video',
        previewSrc: 'https://example.com/g1.mp4',
        posterSrc: 'https://example.com/g1.jpg',
        width: 720,
        height: 1280,
        publishedAt: '2026-10-06T01:00:00.000Z',
        rank: 1,
        videoPrefill: { model: 'genjutsu-motion-transfer', duration: 10, ratio: '9:16', generateAudio: false },
      },
    ]

    render(<CreatorNewDirectionHome publishedCards={publishedCards} />)

    const seedanceRegion = screen.getByRole('region', { name: 'Seedance 2.5' })
    const genjutsuRegion = screen.getByRole('region', { name: 'Genjutsu' })

    expect(within(seedanceRegion).getByText('Sushi Bistro')).toBeInTheDocument()
    expect(within(genjutsuRegion).getByText('Dance Motion')).toBeInTheDocument()

    const regions = screen.getAllByRole('region')
    const regionNames = regions.map((r) => r.getAttribute('aria-labelledby'))
    const seedanceIdx = regionNames.indexOf('home-seedance-heading')
    const genjutsuIdx = regionNames.indexOf('home-genjutsu-heading')

    expect(seedanceIdx).toBeGreaterThan(-1)
    expect(genjutsuIdx).toBeGreaterThan(-1)
    expect(seedanceIdx).toBeLessThan(genjutsuIdx)
  })
})
