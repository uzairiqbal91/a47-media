import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { NewDirectionImageStage } from './NewDirectionImageStage'
import { inspirationCatalog } from '@/lib/dashboard/inspiration-catalog'

function renderStage(onUseTemplate = vi.fn()) {
  render(<NewDirectionImageStage images={[]} sort="newest" view="grid" onSortChange={vi.fn()}
    onViewChange={vi.fn()} selectedId={null} onOpen={vi.fn()} onRetry={vi.fn()} onUseTemplate={onUseTemplate} />)
  return onUseTemplate
}

const template = inspirationCatalog.find(item => item.type === 'image')!

describe('Image template cards', () => {
  it('previews the recipe before applying its prompt', async () => {
    const onUseTemplate = renderStage()
    await userEvent.click(screen.getByRole('button', { name: `Open template: ${template.title}` }))

    const dialog = screen.getByRole('dialog', { name: template.title })
    expect(dialog).toHaveTextContent(template.prompt)
    expect(onUseTemplate).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use template' }))
    expect(onUseTemplate).toHaveBeenCalledExactlyOnceWith(template.prompt)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('recreates a library template directly and returns to creations', async () => {
    const onUseTemplate = renderStage()
    await userEvent.click(screen.getByRole('tab', { name: 'Template Library' }))
    await userEvent.click(screen.getByRole('button', { name: `Recreate ${template.title}` }))

    expect(onUseTemplate).toHaveBeenCalledExactlyOnceWith(template.prompt)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Creations' })).toHaveAttribute('aria-selected', 'true')
  })
})
