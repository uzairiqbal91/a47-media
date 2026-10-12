import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import type { LibraryFilters } from '../LibraryToolbar'
import { NewDirectionLibraryView } from '../NewDirectionLibrary'

type Observer = {
  callback: (entries: Array<{ isIntersecting: boolean; target: Element }>) => void
  element: Element | null
}

const filters: LibraryFilters = { type: 'all', favorite: false, query: '', sort: 'newest' }

function installObserver() {
  const observers: Observer[] = []
  class FakeIntersectionObserver {
    readonly root = null
    readonly rootMargin = ''
    readonly thresholds: ReadonlyArray<number> = []
    private callback: Observer['callback']
    constructor(callback: Observer['callback']) {
      this.callback = callback
      observers.push({ callback, element: null })
    }
    observe(element: Element) {
      const row = observers.find((item) => item.callback === this.callback)
      if (row) row.element = element
    }
    unobserve() {}
    disconnect() {}
    takeRecords() { return [] }
  }
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
  return observers
}

function video(index: number, posterUrl?: string): MediaLibraryItem {
  return {
    key: `video:clip-${index}`,
    id: `clip-${index}`,
    type: 'video',
    title: `Clip ${index}`,
    createdAt: '2026-09-28T00:00:00.000Z',
    status: 'completed',
    refunded: false,
    isFavorite: false,
    mediaUrl: `https://media.example/clip-${index}.mp4`,
    posterUrl: posterUrl ?? null,
    durationSeconds: 5,
    prompt: null,
    model: null,
  }
}

const image: MediaLibraryItem = {
  key: 'image:still-1',
  id: 'still-1',
  type: 'image',
  title: 'Still arch',
  createdAt: '2026-09-28T00:00:00.000Z',
  status: 'completed',
  refunded: false,
  isFavorite: false,
  mediaUrl: 'https://media.example/still.png',
  durationSeconds: null,
  prompt: null,
  model: null,
}

function renderLibrary(items: MediaLibraryItem[], view: 'grid' | 'list', onOpen = vi.fn()) {
  return render(
    <NewDirectionLibraryView
      filters={filters}
      onFiltersChange={vi.fn()}
      view={view}
      onViewChange={vi.fn()}
      state="ready"
      error={null}
      loadMoreError={null}
      loadingMore={false}
      items={items}
      hasMore={false}
      filtered={false}
      onRetry={vi.fn()}
      onLoadMore={vi.fn()}
      onClearFilters={vi.fn()}
      onStartCreating={vi.fn()}
      onFavorite={vi.fn()}
      onOpen={onOpen}
      dialog={null}
    />,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('New Direction Library video tiles', () => {
  it.each(['grid', 'list'] as const)('gives eight off-screen videos no file address in %s view', (view) => {
    installObserver()
    const { container } = renderLibrary(Array.from({ length: 8 }, (_, index) => video(index + 1)), view)

    const tiles = container.querySelectorAll('video')
    expect(tiles).toHaveLength(8)
    expect(container.querySelectorAll('video[src]')).toHaveLength(0)
    for (const tile of tiles) expect(tile).toHaveAttribute('preload', 'none')
  })

  it.each(['list'] as const)('loads metadata for the two tiles marked on screen in %s view', (view) => {
    const observers = installObserver()
    const { container } = renderLibrary(Array.from({ length: 8 }, (_, index) => video(index + 1)), view)

    expect(observers).toHaveLength(8)
    act(() => {
      observers[0].callback([{ isIntersecting: true, target: observers[0].element! }])
      observers[1].callback([{ isIntersecting: true, target: observers[1].element! }])
    })

    const loaded = container.querySelectorAll('video[src]')
    expect(loaded).toHaveLength(2)
    expect(loaded[0]).toHaveAttribute('src', 'https://media.example/clip-1.mp4')
    expect(loaded[1]).toHaveAttribute('src', 'https://media.example/clip-2.mp4')
    for (const tile of loaded) expect(tile).toHaveAttribute('preload', 'metadata')
    expect(container.querySelectorAll('video:not([src])')).toHaveLength(6)
  })

  it.each(['list'] as const)('drops the file address once the first frame is painted in %s view', (view) => {
    const observers = installObserver()
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({ drawImage() {} }) as unknown as CanvasRenderingContext2D)
    const toDataURL = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,frame')
    const { container } = renderLibrary([video(1)], view)
    act(() => {
      observers[0].callback([{ isIntersecting: true, target: observers[0].element! }])
    })
    const tile = container.querySelector('video')
    expect(tile).toHaveAttribute('src', 'https://media.example/clip-1.mp4')
    Object.defineProperty(tile, 'videoWidth', { configurable: true, value: 16 })
    Object.defineProperty(tile, 'videoHeight', { configurable: true, value: 9 })
    act(() => {
      tile?.dispatchEvent(new Event('loadeddata'))
    })
    expect(container.querySelector('video')).toBeNull()
    expect(container.querySelector('img[src="data:image/jpeg;base64,frame"]')).toBeTruthy()
    getContext.mockRestore()
    toDataURL.mockRestore()
  })

  it('shows a poster while the video address stays empty', () => {
    installObserver()
    const { container } = renderLibrary([video(1, 'https://media.example/poster.jpg')], 'grid')

    expect(container.querySelector('img[src="https://media.example/poster.jpg"]')).toBeInTheDocument()
    expect(container.querySelector('video')).toBeInTheDocument()
    expect(container.querySelectorAll('video[src]')).toHaveLength(0)
  })

  it('loops a grid video on screen and pauses it off screen, including cards with a poster', async () => {
    const observers = installObserver()
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    const { container } = renderLibrary([video(1, 'https://media.example/poster.jpg')], 'grid')
    const tile = container.querySelector('video')!
    expect(tile.muted).toBe(true)
    expect(tile).toHaveAttribute('loop')
    act(() => observers[0].callback([{ isIntersecting: true, intersectionRatio: 1, target: tile } as never]))
    expect(tile).toHaveAttribute('src', 'https://media.example/clip-1.mp4')
    expect(play).toHaveBeenCalled()
    act(() => observers[0].callback([{ isIntersecting: false, intersectionRatio: 0, target: tile } as never]))
    expect(pause).toHaveBeenCalled()
  })

  it('leaves an image tile as an image', () => {
    installObserver()
    const { container } = renderLibrary([image], 'grid')

    expect(container.querySelector('video')).toBeNull()
    expect(container.querySelector('img[src="https://media.example/still.png"]')).toBeInTheDocument()
    expect(screen.getByText('Still arch')).toBeInTheDocument()
  })

  it('still opens the video the person clicked', async () => {
    installObserver()
    const onOpen = vi.fn()
    const item = video(1)
    renderLibrary([item], 'grid', onOpen)

    await userEvent.click(screen.getByRole('button', { name: 'Open video: Clip 1' }))
    expect(onOpen).toHaveBeenCalledWith(item)
  })
})
