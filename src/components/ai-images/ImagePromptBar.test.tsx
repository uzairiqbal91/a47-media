import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ImagePromptBar } from './ImagePromptBar'

const props = {
  onGenerate: vi.fn().mockResolvedValue({ accepted: true }),
  isGenerating: false,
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
  it('does not offer a multi-image batch for GPT Image 2', () => {
    render(<ImagePromptBar {...props} model="gpt-image-2" />)

    expect(screen.getByText(/Generates 1 image per request/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '2' })).not.toBeInTheDocument()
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
    expect(screen.getByRole('button', { name: 'Generate images' })).toBeDisabled()
  })
})
