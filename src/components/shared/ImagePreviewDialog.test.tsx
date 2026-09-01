import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Copy, Download, ImagePlus } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'
import { ImagePreviewDialog } from './ImagePreviewDialog'

const image = {
  src: 'https://media.example/preview.png',
  alt: 'Blue editorial poster',
  title: 'Blue editorial poster',
  prompt: 'A blue editorial poster with geometric shapes',
  createdAt: '2026-09-01T08:00:00.000Z',
  model: 'Seedream 5.0',
  size: '2K',
  quality: 'High',
}

function renderDialog(overrides: Partial<React.ComponentProps<typeof ImagePreviewDialog>> = {}) {
  const onDelete = vi.fn().mockResolvedValue(undefined)
  const props: React.ComponentProps<typeof ImagePreviewDialog> = {
    open: true,
    image,
    position: { current: 1, total: 2 },
    onOpenChange: vi.fn(),
    onNext: vi.fn(),
    primaryAction: { label: 'Primary action', icon: Download, onSelect: vi.fn() },
    secondaryActions: [
      { label: 'First secondary', icon: ImagePlus, onSelect: vi.fn() },
      { label: 'Second secondary', icon: Copy, onSelect: vi.fn() },
    ],
    moreActions: [{ label: 'Copy URL', icon: Copy, onSelect: vi.fn() }],
    onDelete,
    ...overrides,
  }

  return { ...render(<ImagePreviewDialog {...props} />), onDelete }
}

describe('ImagePreviewDialog', () => {
  it('uses the shared soft layout and hides unavailable navigation', () => {
    renderDialog()

    expect(screen.getByRole('dialog', { name: image.title })).toHaveClass('lg:rounded-[28px]')
    expect(screen.getByTestId('image-preview-media')).toHaveClass('rounded-[20px]')
    expect(screen.getByRole('button', { name: 'Primary action' })).toHaveClass('rounded-[14px]')
    expect(screen.getByRole('button', { name: 'First secondary' })).toHaveClass('rounded-[14px]')
    expect(screen.queryByRole('button', { name: 'Previous image' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next image' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More actions' })).toHaveClass('rounded-full')
  })

  it('places infrequent actions in the More menu', async () => {
    const user = userEvent.setup()
    renderDialog()

    expect(screen.queryByRole('menuitem', { name: 'Copy URL' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'More actions' }))
    expect(screen.getByRole('menuitem', { name: 'Copy URL' })).toBeInTheDocument()
  })

  it('requires inline confirmation, supports cancellation, and resets for another image', async () => {
    const user = userEvent.setup()
    const { onDelete, rerender } = renderDialog()

    await user.click(screen.getByRole('button', { name: 'Delete image' }))
    expect(onDelete).not.toHaveBeenCalled()
    expect(screen.getByText('Delete image?')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Cancel delete' }))
    expect(screen.queryByText('Delete image?')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Delete image' }))
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }))
    expect(onDelete).toHaveBeenCalledTimes(1)

    rerender(
      <ImagePreviewDialog
        open
        image={{ ...image, src: 'https://media.example/next.png', title: 'Next image' }}
        onOpenChange={vi.fn()}
        primaryAction={{ label: 'Primary action', icon: Download, onSelect: vi.fn() }}
        secondaryActions={[
          { label: 'First secondary', icon: ImagePlus, onSelect: vi.fn() },
          { label: 'Second secondary', icon: Copy, onSelect: vi.fn() },
        ]}
        onDelete={onDelete}
      />,
    )

    expect(screen.queryByText('Delete image?')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete image' })).toBeInTheDocument()
  })

  it('navigates with the arrow keys', async () => {
    const user = userEvent.setup()
    const onPrevious = vi.fn()
    const onNext = vi.fn()
    renderDialog({ onPrevious, onNext })

    await user.keyboard('{ArrowLeft}{ArrowRight}')
    expect(onPrevious).toHaveBeenCalledTimes(1)
    expect(onNext).toHaveBeenCalledTimes(1)
  })
})
