import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ImagePromptBar } from './ImagePromptBar'

const props = {
  onGenerate: vi.fn().mockResolvedValue({ accepted: true }),
  availableSlots: 4,
  gptQuality: 'medium' as const,
  gptSize: '1:1' as const,
  onQualityChange: vi.fn(),
  onSizeChange: vi.fn(),
  referenceImages: [],
  onAddReference: vi.fn(),
  onRemoveReference: vi.fn(),
  onClearAllReferences: vi.fn(),
}

describe('ImagePromptBar model limits', () => {
  it('keeps model-specific advanced settings collapsed until requested', async () => {
    const user = userEvent.setup()
    render(<ImagePromptBar {...props} model="gpt-image-2" />)

    const trigger = screen.getByRole('button', { name: 'Advanced settings' })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Quality')).not.toBeInTheDocument()

    await user.click(trigger)

    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Quality')).toBeInTheDocument()
  })

  it('makes the pinned generate action prominent enough to lead the form', () => {
    render(<ImagePromptBar {...props} model="gpt-image-2" />)

    expect(screen.getByRole('button', { name: 'Generate 1 image · 1 credit' })).toHaveClass(
      'min-h-12',
      'text-base',
      'font-semibold',
      'shadow-sm',
    )
  })

  it('does not offer a multi-image batch for GPT Image 2', () => {
    render(<ImagePromptBar {...props} model="gpt-image-2" />)

    expect(screen.getByText(/Generates 1 image per request/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '2' })).not.toBeInTheDocument()
  })

  it('caps Nano Banana Flash at one image and ten reference images', () => {
    render(
      <ImagePromptBar
        {...props}
        model="nano-banana-flash"
        referenceImages={Array.from({ length: 11 }, (_, index) => ({ url: `https://example.test/${index}.png` }))}
      />,
    )

    expect(screen.getByText(/supports up to 10 reference images — remove 1 to continue/)).toBeInTheDocument()
    expect(screen.getByText(/Generates 1 image per request/)).toBeInTheDocument()
  })

  it('blocks generation and names the excess references for Pro', () => {
    render(
      <ImagePromptBar
        {...props}
        model="seedream-pro"
        referenceImages={Array.from({ length: 11 }, (_, index) => ({ url: `https://example.test/${index}.png` }))}
      />,
    )

    expect(screen.getByText(/supports up to 10 reference images — remove 1 to continue/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Generate 1 image/ })).toBeDisabled()
  })

  it('holds generation until an inspiration reference finishes importing', () => {
    render(<ImagePromptBar {...props} model="seedream" initialPrompt="A reference-led image" isImportingReference />)

    expect(screen.getByRole('button', { name: /^Generate 1 image/ })).toBeDisabled()
  })

  it('uses rounded mobile fields, uploads, and quantity controls', () => {
    render(<ImagePromptBar {...props} model="seedream" />)

    expect(screen.getByRole('textbox', { name: 'Describe your image' })).toHaveClass('rounded-xl')
    expect(screen.getByText('Add reference image (optional)').closest('label')).toHaveClass('rounded-xl')
    expect(screen.getByRole('button', { name: '1' })).toHaveClass('rounded-xl')
  })

  it('only offers as many quantity pills as remaining slots', () => {
    render(<ImagePromptBar {...props} model="seedream" availableSlots={2} initialPrompt="A mug" />)

    expect(screen.getByRole('button', { name: '2' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '3' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '4' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Generate 1 image · 1 credit' })).toBeEnabled()
  })
})
