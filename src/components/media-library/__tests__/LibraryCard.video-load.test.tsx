import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { LibraryGrid } from '../LibraryGrid'
import { libraryVideoTileLoad } from '../library-video-tile'

type Observer = {
  callback: (entries: Array<{ isIntersecting: boolean; target: Element }>) => void
  element: Element | null
}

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

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('libraryVideoTileLoad', () => {
  it('withholds the file until the tile is on screen, then loads metadata only', () => {
    expect(libraryVideoTileLoad('https://media.example/clip.mp4', false)).toEqual({ preload: 'none' })
    expect(libraryVideoTileLoad(null, true)).toEqual({ preload: 'none' })
    expect(libraryVideoTileLoad('https://media.example/clip.mp4', true)).toEqual({
      src: 'https://media.example/clip.mp4',
      preload: 'metadata',
    })
  })
})

describe('Library video tiles', () => {
  it('gives eight off-screen videos no file address', () => {
    installObserver()
    const { container } = render(
      <LibraryGrid items={Array.from({ length: 8 }, (_, index) => video(index + 1))} view="grid" onFavorite={vi.fn()} onOpen={vi.fn()} />,
    )

    const tiles = container.querySelectorAll('video')
    expect(tiles).toHaveLength(8)
    expect(container.querySelectorAll('video[src]')).toHaveLength(0)
    for (const tile of tiles) expect(tile).toHaveAttribute('preload', 'none')
  })

  it('loads metadata for the two tiles marked on screen', () => {
    const observers = installObserver()
    const { container } = render(
      <LibraryGrid items={Array.from({ length: 8 }, (_, index) => video(index + 1))} view="grid" onFavorite={vi.fn()} onOpen={vi.fn()} />,
    )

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

  it('drops the file address once the first frame is painted', () => {
    const observers = installObserver()
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({ drawImage() {} }) as unknown as CanvasRenderingContext2D)
    const toDataURL = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,frame')
    const { container } = render(
      <LibraryGrid items={[video(1)]} view="grid" onFavorite={vi.fn()} onOpen={vi.fn()} />,
    )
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
    expect(screen.queryByText('Preview unavailable')).not.toBeInTheDocument()
    getContext.mockRestore()
    toDataURL.mockRestore()
  })

  it('shows a poster while the video address stays empty', () => {
    installObserver()
    const { container } = render(
      <LibraryGrid items={[video(1, 'https://media.example/poster.jpg')]} view="grid" onFavorite={vi.fn()} onOpen={vi.fn()} />,
    )

    const tile = container.querySelector('video')
    expect(tile).toHaveAttribute('poster', 'https://media.example/poster.jpg')
    expect(tile).not.toHaveAttribute('src')
  })

  it('leaves an image tile as an image', () => {
    installObserver()
    const { container } = render(
      <LibraryGrid items={[image]} view="grid" onFavorite={vi.fn()} onOpen={vi.fn()} />,
    )

    expect(container.querySelector('video')).toBeNull()
    expect(screen.getByRole('img', { name: 'Still arch' })).toBeInTheDocument()
  })

  it('still opens the video the person clicked', async () => {
    installObserver()
    const onOpen = vi.fn()
    const item = video(1)
    render(<LibraryGrid items={[item]} view="grid" onFavorite={vi.fn()} onOpen={onOpen} />)

    await userEvent.click(screen.getByRole('button', { name: 'Open video: Clip 1' }))
    expect(onOpen).toHaveBeenCalledWith(item)
  })
})
