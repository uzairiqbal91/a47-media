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

  it('leads with a featured desktop hero while retaining mobile masonry', () => {
    render(<InspirationGallery items={inspirationCatalog.slice(0, 4)} onSelect={vi.fn()} />)

    expect(screen.getByLabelText('Inspiration gallery')).toHaveClass('columns-2', 'lg:grid')
    expect(screen.getByRole('article', { name: 'Featured inspiration' })).toHaveTextContent('Make something like this')
    expect(screen.getAllByRole('article')).toHaveLength(4)
  })
})
