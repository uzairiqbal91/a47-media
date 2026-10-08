import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { RecipePanel, RecipeSettings } from './recipe-panel'
import { HomeRecipeDialog } from '@/components/home/home-recipe-dialog'
import type { InspirationItem } from '@/lib/dashboard/inspiration-catalog'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

describe('RecipePanel', () => {
  it('copies the prompt from the corner button and confirms it', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    render(<RecipePanel title="Bad hair morning" prompt="A woman brushes her hair" primary={{ label: 'Use this recipe', onSelect: vi.fn() }} />)

    await user.click(screen.getByRole('button', { name: 'Copy prompt' }))
    expect(writeText).toHaveBeenCalledWith('A woman brushes her hair')
    expect(toast.success).toHaveBeenCalledWith('Prompt copied')
    expect(screen.getByRole('button', { name: 'Prompt copied' })).toBeInTheDocument()
  })

  it('leaves out sections with no data', () => {
    render(<RecipePanel title="Blank" primary={{ label: 'Use this recipe', onSelect: vi.fn() }} />)
    expect(screen.queryByText('Prompt')).toBeNull()
    expect(screen.queryByText('You add')).toBeNull()
    expect(screen.queryByText('Settings')).toBeNull()
    expect(screen.queryByText(/credits/)).toBeNull()
  })

})

describe('RecipeSettings', () => {
  it('shows self-explanatory values alone and labels the rest', () => {
    render(<RecipeSettings settings={[{ label: 'Model', value: 'Seedance 2.5' }, { label: 'Voice', value: 'Aria' }, { label: 'Length', value: '' }]} />)
    const chips = within(screen.getByRole('list')).getAllByRole('listitem')
    expect(chips).toHaveLength(2)
    expect(chips[0]).toHaveTextContent('Model: Seedance 2.5')
    expect(chips[0]).toHaveAttribute('title', 'Model: Seedance 2.5')
    expect(chips[1]).toHaveTextContent('VoiceAria')
  })
})

describe('HomeRecipeDialog', () => {
  const image: InspirationItem = {
    id: 'fox-meadow', title: 'Field notes', alt: 'A red fox', prompt: 'A red fox in misty dawn light.', type: 'image',
    previewSrc: '/inspiration/images/fox-meadow.webp', width: 1086, height: 1448, publishedAt: '2026-08-20T09:00:00.000Z', rank: 10,
  }

  it('fills the image studio with the recipe, or animates it in Video', async () => {
    const user = userEvent.setup()
    const onCreate = vi.fn()
    render(<HomeRecipeDialog item={image} open onOpenChange={vi.fn()} onCreate={onCreate} />)

    expect(screen.getByRole('dialog', { name: 'Field notes' })).toBeInTheDocument()
    expect(screen.getByText('3:4')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Use this recipe' }))
    expect(onCreate).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'image', prompt: image.prompt, referenceUrl: image.previewSrc }))
    await user.click(screen.getByRole('button', { name: 'Animate in Video' }))
    expect(onCreate).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'video', prompt: image.prompt, referenceUrl: image.previewSrc }))
  })
})
