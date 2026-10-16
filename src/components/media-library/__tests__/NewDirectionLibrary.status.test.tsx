import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { NewDirectionLibraryView } from '../NewDirectionLibrary'

const item = (overrides: Partial<MediaLibraryItem>): MediaLibraryItem => ({
  key: 'video:v1', id: 'v1', type: 'video', title: 'Sneaker drop', createdAt: new Date().toISOString(), status: 'cancelled',
  refunded: true, isFavorite: false, mediaUrl: null, durationSeconds: null, prompt: null, model: 'seedance-2-5', ...overrides,
})

function renderLibrary(items: MediaLibraryItem[], view: 'grid' | 'list', onOpen = vi.fn()) {
  render(<NewDirectionLibraryView filters={{ type: 'all', favorite: false, query: '', sort: 'newest' }} onFiltersChange={vi.fn()} view={view}
    onViewChange={vi.fn()} state="ready" error={null} loadMoreError={null} loadingMore={false} items={items} hasMore={false} filtered={false}
    onRetry={vi.fn()} onLoadMore={vi.fn()} onClearFilters={vi.fn()} onStartCreating={vi.fn()} onFavorite={vi.fn()} onOpen={onOpen} dialog={null} />)
  return onOpen
}

describe('Library status (ENG-1308)', () => {
  it('shows a cancelled video as a still Cancelled tile that still opens its preview', () => {
    const onOpen = renderLibrary([item({})], 'grid')
    expect(screen.getByText('Cancelled')).toBeInTheDocument()
    expect(screen.getByText('Credits returned')).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.queryByText('Generating…')).not.toBeInTheDocument()
    screen.getByRole('button', { name: 'Open Sneaker drop, cancelled' }).click()
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it('leaves out "Credits returned" when the refund did not happen, and names it in the list', () => {
    renderLibrary([item({ refunded: false })], 'grid')
    expect(screen.getByText('Cancelled')).toBeInTheDocument()
    expect(screen.queryByText('Credits returned')).not.toBeInTheDocument()
  })

  it('never reads "Generating…" for a status it does not know', () => {
    renderLibrary([item({ key: 'video:v2', id: 'v2', title: 'Odd', status: 'archived' }), item({ key: 'video:v3', id: 'v3', title: 'Listed', status: 'cancelled' })], 'list')
    expect(screen.queryByText('Generating…')).not.toBeInTheDocument()
    expect(screen.getByText(/Cancelled · Credits returned/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open video: Listed, Cancelled · Credits returned' })).toBeInTheDocument()
  })
})
