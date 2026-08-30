import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { inspirationCatalog } from '@/lib/dashboard/inspiration-catalog'
import { InspirationVariationSheet } from '../InspirationVariationSheet'

describe('InspirationVariationSheet', () => {
  it('returns an edited image prompt with selected shape and bounded count', async () => {
    const user = userEvent.setup()
    const onCreate = vi.fn()
    render(<InspirationVariationSheet item={inspirationCatalog[0]} open onOpenChange={vi.fn()} onCreate={onCreate} />)

    await user.clear(screen.getByLabelText('Change the prompt'))
    await user.type(screen.getByLabelText('Change the prompt'), 'A brighter editorial scene')
    await user.click(screen.getByRole('button', { name: 'Portrait (9:16)' }))
    await user.click(screen.getByRole('button', { name: '2 images' }))
    await user.click(screen.getByRole('button', { name: 'Create image' }))

    expect(onCreate).toHaveBeenCalledWith({
      mode: 'image',
      prompt: 'A brighter editorial scene',
      shape: '9:16',
      count: 2,
    })
  })

  it('routes start from scratch without saving a prefill', async () => {
    const user = userEvent.setup()
    const onStartFromScratch = vi.fn()
    render(<InspirationVariationSheet item={inspirationCatalog[0]} open onOpenChange={vi.fn()} onStartFromScratch={onStartFromScratch} />)

    await user.click(screen.getByRole('button', { name: 'Start from scratch' }))

    expect(onStartFromScratch).toHaveBeenCalledWith('image')
  })
})
