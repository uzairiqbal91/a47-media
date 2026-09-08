import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { inspirationCatalog } from '@/lib/dashboard/inspiration-catalog'
import { InspirationGallery } from '../InspirationGallery'

describe('InspirationGallery', () => {
  it('opens the selected inspiration item for variation', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    const item = inspirationCatalog[0]
    render(<InspirationGallery items={[item]} onSelect={onSelect} />)

    await user.click(screen.getByRole('button', { name: `Make something like ${item.title}` }))

    expect(onSelect).toHaveBeenCalledWith(item)
  })

  it('uses masonry columns at every screen size to avoid empty desktop grid cells', () => {
    render(<InspirationGallery items={inspirationCatalog.slice(0, 4)} onSelect={vi.fn()} />)

    const gallery = screen.getByLabelText('Inspiration gallery')
    expect(gallery).toHaveClass('columns-2', 'sm:columns-3', 'xl:columns-4')
    expect(gallery).not.toHaveClass('lg:grid')
    expect(screen.getByRole('article', { name: 'Featured inspiration' })).toHaveTextContent('Make something like this')
    expect(screen.getAllByRole('article')).toHaveLength(4)
  })
})
