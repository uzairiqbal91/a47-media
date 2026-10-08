import { render, screen, within } from '@testing-library/react'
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
})
