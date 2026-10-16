import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { NewDirectionLibraryView } from '../NewDirectionLibrary'

const image = (id: string, overrides: Partial<MediaLibraryItem> = {}): MediaLibraryItem => ({
  key: `image:${id}`, id, type: 'image', title: `Still ${id}`, createdAt: '2026-10-14T10:00:00.000Z', status: 'completed', refunded: false,
  isFavorite: false, mediaUrl: `https://media.example/${id}.png`, durationSeconds: null, prompt: null, model: null, ...overrides,
})

function renderLibrary({ items = [image('a', { isFavorite: true }), image('b')], view = 'grid', state = 'ready', openKey = null }: { items?: MediaLibraryItem[]; view?: 'grid' | 'list'; state?: 'loading' | 'ready'; openKey?: string | null } = {}) {
  return render(<NewDirectionLibraryView filters={{ type: 'all', favorite: false, query: '', sort: 'newest' }} onFiltersChange={vi.fn()} view={view}
    onViewChange={vi.fn()} state={state} error={null} loadMoreError={null} loadingMore={false} items={items} hasMore={false} filtered={false}
    onRetry={vi.fn()} onLoadMore={vi.fn()} onClearFilters={vi.fn()} onStartCreating={vi.fn()} onFavorite={vi.fn()} onOpen={vi.fn()} openKey={openKey} dialog={null} />)
}

describe('Library grid and list details (ENG-1313)', () => {
  it('fills a favourited grid heart in the accent, like the list, with press feedback', () => {
    renderLibrary()
    const on = screen.getByRole('button', { name: 'Favourite Still a' })
    const off = screen.getByRole('button', { name: 'Favourite Still b' })
    expect(on).toHaveClass('text-stage-accent', 'a47-press-icon', 'min-[700px]:size-8')
    expect(on.querySelector('svg')).toHaveClass('fill-current')
    expect(off).toHaveClass('text-white')
    expect(screen.getAllByRole('button', { name: /^Download/ })[0]).toHaveClass('a47-press-icon')
  })

  it('marks the item open in the preview, in grid and list', () => {
    const { unmount } = renderLibrary({ openKey: 'image:b' })
    expect(screen.getByRole('button', { name: 'Open image: Still b' })).toHaveAttribute('aria-current', 'true')
    expect(screen.getByRole('button', { name: 'Open image: Still a' })).not.toHaveAttribute('aria-current')
    unmount()
    renderLibrary({ openKey: 'image:b', view: 'list' })
    expect(screen.getByRole('button', { name: 'Open image: Still b' })).toHaveAttribute('aria-current', 'true')
  })

  it('marks a cancelled or generating tile that is open, and still presses', () => {
    const { unmount } = renderLibrary({
      items: [image('c', { status: 'cancelled', title: 'Still c' }), image('d', { status: 'processing', title: 'Still d' })],
      openKey: 'image:c',
    })
    const cancelled = screen.getByRole('button', { name: 'Open Still c, cancelled' })
    const generating = screen.getByRole('button', { name: 'Open Still d, generating' })
    expect(cancelled).toHaveAttribute('aria-current', 'true')
    expect(cancelled.closest('article')).toHaveClass('library-tile', 'ring-2')
    expect(generating).not.toHaveAttribute('aria-current')
    expect(generating.closest('article')).toHaveClass('library-tile')
    unmount()
    renderLibrary({
      items: [image('c', { status: 'cancelled', title: 'Still c' }), image('d', { status: 'processing', title: 'Still d' })],
      openKey: 'image:d',
      view: 'list',
    })
    expect(screen.getByRole('button', { name: 'Open image: Still d, Generating…' })).toHaveAttribute('aria-current', 'true')
    expect(screen.getByRole('button', { name: 'Open image: Still c, Cancelled' })).not.toHaveAttribute('aria-current')
  })

  it('loads with a skeleton shaped like the view, without a shimmer', () => {
    const { container, unmount } = renderLibrary({ items: [], state: 'loading' })
    const grid = screen.getByRole('status', { name: 'Loading library' })
    expect(grid).toHaveClass('grid')
    expect(grid.querySelectorAll('.aspect-square')).toHaveLength(8)
    expect(container.querySelector('.animate-pulse')).toBeNull()
    unmount()
    renderLibrary({ items: [], state: 'loading', view: 'list' })
    expect(screen.getByRole('status', { name: 'Loading library' }).querySelectorAll('.h-16')).toHaveLength(8)
  })
})
