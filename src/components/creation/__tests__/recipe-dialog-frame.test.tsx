import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RecipeDialogFrame } from '@/components/creation/recipe-dialog'
import { DialogDescription, DialogTitle } from '@/components/ui/dialog'

/** Phase 3, Dialog step two: the legacy previews and the Seedream editor render on this frame with
 *  `panelTone="light"`, keeping the keyboard steps `shared/PreviewDialogShell` had. */
function renderFrame(overrides: Partial<React.ComponentProps<typeof RecipeDialogFrame>> = {}) {
  const onPrevious = vi.fn()
  const onNext = vi.fn()
  render(
    <RecipeDialogFrame open onOpenChange={vi.fn()} media={<div>media</div>} mediaLabel="Video viewer" onPrevious={onPrevious} onNext={onNext} panelTone="light" panelLabel="Video details" closeLabel="Close video preview" {...overrides}>
      <div>
        <DialogTitle>First video</DialogTitle>
        <DialogDescription className="sr-only">Details.</DialogDescription>
        <input aria-label="Editable title" defaultValue="First video" />
        <button type="button">Nested control</button>
      </div>
    </RecipeDialogFrame>,
  )
  return { onPrevious, onNext }
}

describe('RecipeDialogFrame with a light panel', () => {
  it('names the media group and the panel landmark, and keeps the panel on light tokens', () => {
    renderFrame()
    expect(screen.getByRole('dialog', { name: 'First video' })).toHaveClass('theme-creator', 'theme-a47')
    expect(screen.getByRole('group', { name: 'Video viewer' })).toBeInTheDocument()
    const panel = screen.getByRole('complementary', { name: 'Video details' })
    expect(panel).toHaveClass('bg-card', 'text-foreground')
    expect(panel).not.toHaveClass('bg-stage-card')
    expect(screen.getByRole('button', { name: 'Close video preview' })).toHaveAttribute('data-recipe-close')
  })

  it('keeps the stage panel by default', () => {
    renderFrame({ panelTone: undefined })
    expect(screen.getByRole('complementary', { name: 'Video details' })).toHaveClass('bg-stage-card')
  })

  it('steps with the arrow keys outside text fields', async () => {
    const user = userEvent.setup()
    const { onPrevious, onNext } = renderFrame()
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(onPrevious).toHaveBeenCalledOnce()
    expect(onNext).toHaveBeenCalledOnce()
    await user.click(screen.getByRole('textbox', { name: 'Editable title' }))
    await user.keyboard('{ArrowLeft}{ArrowRight}')
    expect(onPrevious).toHaveBeenCalledOnce()
    expect(onNext).toHaveBeenCalledOnce()
  })
})
