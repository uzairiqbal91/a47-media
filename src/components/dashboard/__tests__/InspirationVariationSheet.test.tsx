import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { inspirationCatalog } from '@/lib/dashboard/inspiration-catalog'
import { InspirationVariationSheet } from '../InspirationVariationSheet'

describe('InspirationVariationSheet', () => {
  it('presents the selected asset beside editable variation controls', async () => {
    const user = userEvent.setup()
    const onCreate = vi.fn()
    render(<InspirationVariationSheet item={inspirationCatalog[0]} open onOpenChange={vi.fn()} onCreate={onCreate} />)

    const dialog = screen.getByRole('dialog', { name: 'Monumental passage' })
    const title = within(dialog).getByRole('heading', { name: 'Monumental passage' })
    const settings = within(dialog).getByRole('group', { name: 'Variation settings' })
    expect(within(dialog).getByRole('region', { name: 'Inspiration preview' })).toBeInTheDocument()
    expect(title).toHaveStyle({ fontFamily: 'var(--font-inter), Inter, sans-serif' })
    expect(settings).not.toHaveClass('divide-y', 'border-y')
    expect(within(dialog).getByRole('button', { name: 'Start from scratch' })).not.toHaveClass('underline')

    await user.clear(within(dialog).getByLabelText('Your variation'))
    await user.type(within(dialog).getByLabelText('Your variation'), 'A brighter editorial scene')
    await user.click(within(dialog).getByRole('button', { name: 'Portrait (9:16)' }))
    await user.click(within(dialog).getByRole('button', { name: 'Increase quantity' }))
    expect(within(dialog).getByLabelText('Image quantity')).toHaveTextContent('2')
    await user.click(within(dialog).getByRole('button', { name: 'Create image' }))

    expect(onCreate).toHaveBeenCalledWith({
      mode: 'image',
      prompt: 'A brighter editorial scene',
      shape: '9:16',
      count: 2,
      referenceUrl: '/inspiration/images/monumental-gateway.webp',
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
