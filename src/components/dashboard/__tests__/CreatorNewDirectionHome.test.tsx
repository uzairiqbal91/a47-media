import { act, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CreatorNewDirectionHome } from '../CreatorNewDirectionHome'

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

  it('does not throw while a flight gallery promise is still loading', () => {
    const publishedCardsPromise = flightThenable<[]>((resolve) => { void resolve })
    expect(() => render(<CreatorNewDirectionHome publishedCardsPromise={publishedCardsPromise} />)).not.toThrow()
    expect(screen.queryByRole('heading', { name: 'What are we making today?' })).not.toBeInTheDocument()
    expect(screen.queryByPlaceholderText('Describe your idea, or add a reference…')).not.toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Loading inspiration' })).toBeInTheDocument()
  })

  it('shows the hero and prompt once cover images are ready', async () => {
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
      then(onFulfilled?: (cards: []) => unknown) {
        onFulfilled?.([])
        return undefined
      },
    } as unknown as Promise<[]>

    render(<CreatorNewDirectionHome publishedCardsPromise={publishedCardsPromise} />)
    expect(screen.queryByRole('heading', { name: 'What are we making today?' })).not.toBeInTheDocument()
    expect(screen.queryByPlaceholderText('Describe your idea, or add a reference…')).not.toBeInTheDocument()
    expect(pending.length).toBeGreaterThan(0)

    await act(async () => {
      pending.splice(0).forEach((load) => load())
    })

    expect(screen.getByRole('heading', { name: 'What are we making today?' })).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Describe your idea, or add a reference…')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'UGC' })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Loading inspiration' })).not.toBeInTheDocument()
  })
})
