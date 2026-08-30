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
})
