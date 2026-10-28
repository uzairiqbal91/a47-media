import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { AI_IMAGE_MODELS } from '@/lib/ai/ai-image-models'
import { ImagePromptBar } from './ImagePromptBar'

const props = {
  onGenerate: vi.fn().mockResolvedValue({ accepted: true }),
  availableSlots: 4,
  gptQuality: 'medium' as const,
  gptSize: '1:1' as const,
  onQualityChange: vi.fn(),
  onSizeChange: vi.fn(),
  onModelChange: vi.fn(),
  referenceImages: [],
  onAddReference: vi.fn(),
  onRemoveReference: vi.fn(),
  onClearAllReferences: vi.fn(),
}

describe('ImagePromptBar model limits', () => {
  it.each(Object.keys(AI_IMAGE_MODELS))('offers prompt enhancement for %s', model => {
    render(<ImagePromptBar {...props} model={model as keyof typeof AI_IMAGE_MODELS} initialPrompt="An editorial portrait" />)

    expect(screen.getByRole('button', { name: 'Enhance prompt' })).toBeInTheDocument()
  })

  it('offers prompt enhancement in Auto mode', () => {
    render(<ImagePromptBar {...props} model="seedream" isAuto initialPrompt="An editorial portrait" />)

    expect(screen.getByRole('button', { name: 'Enhance prompt' })).toBeInTheDocument()
  })

  it('configures one image in Auto mode without exposing quantity controls', async () => {
    const user = userEvent.setup()
    const onGenerate = vi.fn().mockResolvedValue({ accepted: true })
    render(<ImagePromptBar {...props} onGenerate={onGenerate} model="seedream" isAuto />)

    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), 'An editorial portrait')

    expect(screen.getByRole('button', { name: /^Configure/ })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Advanced settings' })).not.toBeInTheDocument()
    expect(screen.queryByText('Quantity')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '2' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Generates 1 image per request/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^Configure/ }))

    expect(onGenerate).toHaveBeenCalledWith(expect.objectContaining({ count: 1 }))
  })

  it('reports prompt and ordered reference changes through one invalidation callback', async () => {
    const user = userEvent.setup()
    const onFingerprintInputChange = vi.fn()
    const { rerender } = render(
      <ImagePromptBar
        {...props}
        model="seedream"
        isAuto
        referenceImages={[{ url: 'https://example.test/one.png' }, { url: 'https://example.test/two.png' }]}
        onFingerprintInputChange={onFingerprintInputChange}
      />,
    )
    onFingerprintInputChange.mockClear()

    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), 'A')
    expect(onFingerprintInputChange).toHaveBeenCalled()
    onFingerprintInputChange.mockClear()

    rerender(
      <ImagePromptBar
        {...props}
        model="seedream"
        isAuto
        referenceImages={[{ url: 'https://example.test/two.png' }, { url: 'https://example.test/one.png' }]}
        onFingerprintInputChange={onFingerprintInputChange}
      />,
    )
    expect(onFingerprintInputChange).toHaveBeenCalled()
  })

  it('disables an approved Auto plan immediately while a new reference uploads', async () => {
    const user = userEvent.setup()
    let resolveUpload: ((response: Response) => void) | undefined
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise<Response>(resolve => {
      resolveUpload = resolve
    })))
    const { container } = render(
      <ImagePromptBar {...props} model="seedream" isAuto hasAutoPlan initialPrompt="A configured image" />,
    )
    const generate = screen.getByRole('button', { name: /^Generate/ })
    expect(generate).toBeEnabled()

    const input = container.querySelector<HTMLInputElement>('input[type="file"]')
    expect(input).not.toBeNull()
    fireEvent.change(input!, {
      target: { files: [new File(['reference'], 'reference.png', { type: 'image/png' })] },
    })

    await waitFor(() => expect(generate).toBeDisabled())
    await user.click(generate)
    expect(props.onGenerate).not.toHaveBeenCalled()

    resolveUpload?.(new Response(JSON.stringify({ url: 'https://media.example/reference.png' }), { status: 200 }))
  })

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

    // ENG-1142: a GPT image holds $0.27 of usage and settles to its exact cost, so it reads "up to".
    expect(screen.getByRole('button', { name: 'Generateup to $0.27' })).toHaveClass('h-12', 'w-full', 'bg-primary-dark')
  })

  it('does not offer a multi-image batch for GPT Image 2', () => {
    render(<ImagePromptBar {...props} model="gpt-image-2" />)

    expect(screen.getByText(/Generates 1 image per request/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '2' })).not.toBeInTheDocument()
  })

  it('puts GPT Image 2.5 variants under Advanced settings', async () => {
    const user = userEvent.setup()
    const onModelChange = vi.fn()
    render(
      <ImagePromptBar
        {...props}
        model="gpt-image-2.5-flare"
        onModelChange={onModelChange}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Sunburst' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Advanced settings' }))
    expect(screen.getByText(/Flare is faster for quick iterations/)).toBeInTheDocument()
    expect(screen.getByText(/Sunburst prioritizes visual quality/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Sunburst' }))

    expect(onModelChange).toHaveBeenCalledWith('gpt-image-2.5-sunburst')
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
    expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
  })

  it('holds generation until an inspiration reference finishes importing', () => {
    render(<ImagePromptBar {...props} model="seedream" initialPrompt="A reference-led image" isImportingReference />)

    expect(screen.getByRole('button', { name: /^Generate/ })).toBeDisabled()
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
    expect(screen.getByRole('button', { name: 'Generate$0.09' })).toBeEnabled()
  })
})

// Moved from __tests__/components/mobile/touch-reachable-controls.test.tsx (ENG-303 U5) when the
// old-look ImageCard and VideoCard it also covered were deleted (ENG-1716).
describe('ImagePromptBar touch reach', () => {
  it('starts nothing at `opacity-0` unless the hiding itself is desktop-only', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const source = readFileSync(resolve(process.cwd(), 'src/components/ai-images/ImagePromptBar.tsx'), 'utf8')
    expect(/(?<![\w:-])opacity-0(?![\w.])/.exec(source), 'ImagePromptBar still starts a control at opacity-0 on a phone').toBeNull()
  })
})
