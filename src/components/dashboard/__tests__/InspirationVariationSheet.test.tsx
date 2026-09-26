import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { inspirationCatalog, type InspirationItem } from '@/lib/dashboard/inspiration-catalog'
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

  it('opens a published showcase card on the video ratio and sends the edited prompt and shape', async () => {
    const user = userEvent.setup()
    const onCreate = vi.fn()
    const item: InspirationItem = {
      id: 'showcase-1',
      title: 'Night market',
      alt: 'Night market',
      prompt: 'Original source prompt',
      type: 'image',
      previewSrc: '/inspiration/posters/showcase-recipe.webp',
      width: 1920,
      height: 1080,
      publishedAt: '2026-09-24T00:00:00.000Z',
      rank: 0,
      videoPrefill: { model: 'seedance-2-5', duration: 15, ratio: '9:16', generateAudio: true },
    }

    render(<InspirationVariationSheet item={item} open onOpenChange={vi.fn()} onCreate={onCreate} />)

    const dialog = screen.getByRole('dialog', { name: 'Night market' })
    expect(within(dialog).getByRole('button', { name: 'Portrait (9:16)' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(dialog).getByRole('button', { name: 'Square (1:1)' })).toHaveAttribute('aria-pressed', 'false')
    expect(within(dialog).getByRole('button', { name: 'video' })).toHaveAttribute('aria-pressed', 'true')

    await user.clear(within(dialog).getByLabelText('Your variation'))
    await user.type(within(dialog).getByLabelText('Your variation'), 'Edited night market prompt')
    await user.click(within(dialog).getByRole('button', { name: 'Landscape (16:9)' }))
    await user.click(within(dialog).getByRole('button', { name: 'Create video' }))

    expect(onCreate).toHaveBeenCalledWith({
      mode: 'video',
      prompt: 'Edited night market prompt',
      shape: '16:9',
      count: 1,
      model: 'seedance-2-5',
      options: { duration: 15, ratio: '16:9', generateAudio: true },
    })
  })

  it('plays a sound-scene example and emits its structured creation draft', async () => {
    const user = userEvent.setup()
    const onCreate = vi.fn()
    const item = inspirationCatalog.find((entry) => entry.type === 'audio')
    expect(item?.type).toBe('audio')
    if (!item || item.type !== 'audio') return

    render(<InspirationVariationSheet item={item} open onOpenChange={vi.fn()} onCreate={onCreate} />)

    const dialog = screen.getByRole('dialog', { name: item.title })
    expect(within(dialog).getByLabelText(`Play ${item.title}`)).toHaveAttribute('src', item.audioSrc)
    expect(within(dialog).getByLabelText('Prompt used')).toHaveValue(item.prompt)
    expect(within(dialog).getByLabelText('Prompt used')).toHaveAttribute('readonly')
    expect(within(dialog).getByText(`${item.durationSeconds} seconds`)).toBeVisible()
    expect(within(dialog).queryByRole('group', { name: 'Variation settings' })).not.toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Create audio' }))

    expect(onCreate).toHaveBeenCalledWith({
      mode: 'sound-scene',
      prompt: item.prompt,
      durationSeconds: item.durationSeconds,
      promptParts: item.promptParts,
      references: item.references.map(({ label: _label, ...reference }) => reference),
      referenceLabels: Object.fromEntries(item.references.map((reference) => [reference.referenceKey, reference.label])),
    })
  })
})
