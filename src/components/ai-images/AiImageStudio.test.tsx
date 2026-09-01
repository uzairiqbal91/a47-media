import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { AiImageStudio } from './AiImageStudio'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'

const failedImage: AiImageGeneration = {
  id: 'failed-1',
  publisher_id: 'publisher-1',
  prompt: 'A reconstructed newsroom desk',
  size: '2K',
  status: 'failed',
  error_message: 'Provider timed out',
  reference_image_url: JSON.stringify(['https://example.test/reference.png']),
  created_at: '2026-08-30T10:00:00.000Z',
  updated_at: '2026-08-30T10:00:00.000Z',
}

const completedImage = (
  id: string,
  prompt: string,
  createdAt: string,
): AiImageGeneration => ({
  id,
  publisher_id: 'publisher-1',
  prompt,
  size: '2K',
  model: 'seedream-5-0-260128',
  status: 'completed',
  image_url: `https://media.example/${id}.png`,
  created_at: createdAt,
  updated_at: createdAt,
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('AiImageStudio desktop generation', () => {
  it('keeps creations in the library until a thumbnail is clicked', async () => {
    const user = userEvent.setup()
    const older = completedImage('older', 'Older city study', '2026-08-29T10:00:00.000Z')
    const newest = completedImage('newest', 'Newest product portrait', '2026-08-30T10:00:00.000Z')

    render(<AiImageStudio initialImages={[older, newest]} />)

    expect(screen.queryByRole('region', { name: 'Selected creation' })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: `Open image: ${older.prompt}` }))

    const dialog = screen.getByRole('dialog', { name: 'Image preview' })
    expect(within(dialog).getByRole('img', { name: older.prompt })).toBeInTheDocument()
  })

  it('offers only supported actions in the image preview modal', async () => {
    const user = userEvent.setup()
    const image = completedImage('selected', 'A selected image', '2026-08-30T10:00:00.000Z')

    render(<AiImageStudio initialImages={[image]} />)
    await user.click(screen.getByRole('button', { name: `Open image: ${image.prompt}` }))

    const dialog = screen.getByRole('dialog', { name: 'Image preview' })
    expect(within(dialog).getByRole('button', { name: 'Download' })).toHaveClass('bg-primary')
    expect(within(dialog).getByRole('button', { name: 'Use as reference' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Reuse settings' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Copy URL' })).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete image' })).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'More actions' }))
    expect(screen.getByRole('menuitem', { name: 'Copy URL' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: /upscale/i })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: /animate/i })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: /variation/i })).not.toBeInTheDocument()
  })

  it('hides navigation controls at image boundaries', async () => {
    const user = userEvent.setup()
    const first = completedImage('first', 'First image', '2026-08-29T10:00:00.000Z')
    const second = completedImage('second', 'Second image', '2026-08-30T10:00:00.000Z')

    render(<AiImageStudio initialImages={[first, second]} />)
    await user.click(screen.getByRole('button', { name: `Open image: ${first.prompt}` }))

    const dialog = screen.getByRole('dialog', { name: 'Image preview' })
    expect(within(dialog).queryByRole('button', { name: 'Previous image' })).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Next image' })).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Next image' }))
    expect(within(dialog).getByRole('button', { name: 'Previous image' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Next image' })).not.toBeInTheDocument()
  })

  it('reports a failed delete and allows a safe retry', async () => {
    const user = userEvent.setup()
    const image = completedImage('delete-failure', 'Image that cannot be deleted', '2026-08-30T10:00:00.000Z')
    const fetch = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Delete service unavailable' }),
    })
    vi.stubGlobal('fetch', fetch)

    render(<AiImageStudio initialImages={[image]} />)
    await user.click(screen.getByRole('button', { name: `Open image: ${image.prompt}` }))
    await user.click(screen.getByRole('button', { name: 'Delete image' }))
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Delete service unavailable')
    expect(screen.getByRole('button', { name: 'Delete image' })).toBeInTheDocument()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('reports clipboard failures from the More menu', async () => {
    const user = userEvent.setup()
    const image = completedImage('copy-failure', 'Image with an unavailable URL copy', '2026-08-30T10:00:00.000Z')
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Clipboard unavailable'))

    render(<AiImageStudio initialImages={[image]} />)
    await user.click(screen.getByRole('button', { name: `Open image: ${image.prompt}` }))
    await user.click(screen.getByRole('button', { name: 'More actions' }))
    await user.click(screen.getByRole('menuitem', { name: 'Copy URL' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not copy the image URL.')
  })

  it('reuses the selected creation prompt, references, model, quality, and aspect ratio', async () => {
    const user = userEvent.setup()
    const image: AiImageGeneration = {
      ...completedImage('gpt-result', 'Glass architecture under a blue sky', '2026-08-30T10:00:00.000Z'),
      model: 'gpt-image-2',
      quality: 'high',
      size: '16:9',
      reference_image_url: JSON.stringify(['https://media.example/reference.png']),
    }

    render(<AiImageStudio initialImages={[image]} />)
    await user.click(screen.getByRole('button', { name: `Open image: ${image.prompt}` }))
    await user.click(screen.getByRole('button', { name: 'Reuse settings' }))

    expect(screen.getByRole('button', { name: 'Choose image model' })).toHaveTextContent('GPT Image 2')
    expect(screen.getByRole('textbox', { name: 'Describe your image' })).toHaveValue(image.prompt)
    expect(screen.getByRole('img', { name: 'Reference 1' })).toHaveAttribute('src', 'https://media.example/reference.png')
    expect(screen.getByRole('button', { name: 'Landscape' })).toHaveAttribute('aria-pressed', 'true')

    await user.click(screen.getByRole('button', { name: 'Advanced settings' }))
    expect(screen.getByRole('button', { name: 'High' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('keeps a newly completed creation in the library without opening the modal', async () => {
    const user = userEvent.setup()
    const existing = completedImage('existing', 'Existing image', '2026-08-29T10:00:00.000Z')
    const generated = completedImage('generated', 'Freshly generated image', '2026-08-30T10:00:00.000Z')
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200 })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ images: [generated, existing] }) }))

    render(<AiImageStudio initialImages={[existing]} />)
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), generated.prompt)
    await user.click(screen.getByRole('button', { name: /^Generate 1 image/ }))

    expect(await screen.findByRole('button', { name: `Open image: ${generated.prompt}` })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('sends the selected capped batch request and removes optimistic rows after a refusal', async () => {
    const user = userEvent.setup()
    let resolvePost: ((value: { ok: boolean; status: number; json: () => Promise<{ error: string }> }) => void) | undefined
    const fetch = vi.fn().mockImplementation(() => new Promise(resolve => { resolvePost = resolve }))
    vi.stubGlobal('fetch', fetch)

    render(<AiImageStudio initialImages={[]} />)
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), 'An editorial cover image')
    await user.click(screen.getByRole('button', { name: '4' }))
    await user.click(screen.getByRole('button', { name: /^Generate 4 images/ }))

    expect(document.querySelectorAll('[data-processing]')).toHaveLength(4)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({
      prompt: 'An editorial cover image',
      count: 4,
      model: 'seedream',
      quality: 'medium',
      gpt_size: '1:1',
    })

    resolvePost?.({ ok: false, status: 402, json: async () => ({ error: 'Not enough credits' }) })

    await waitFor(() => expect(document.querySelectorAll('[data-processing]')).toHaveLength(0))
    expect(screen.getByText('Create your first image')).toBeInTheDocument()
  })

  it('does not render persisted failed creations in image history', () => {
    render(<AiImageStudio initialImages={[failedImage]} />)

    expect(screen.queryByText('A reconstructed newsroom desk')).not.toBeInTheDocument()
    expect(screen.getByText('Create your first image')).toBeInTheDocument()
  })

  it('derives one submitted GPT image after switching from a four-image Seedream batch', async () => {
    const user = userEvent.setup()
    let resolvePost: ((value: { ok: boolean; status: number; json: () => Promise<{ error: string }> }) => void) | undefined
    const fetch = vi.fn().mockImplementation(() => new Promise(resolve => { resolvePost = resolve }))
    vi.stubGlobal('fetch', fetch)

    render(<AiImageStudio initialImages={[]} />)
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), 'A single portrait')
    await user.click(screen.getByRole('button', { name: '4' }))
    await user.click(screen.getByRole('button', { name: 'Choose image model' }))
    await user.click(screen.getByRole('option', { name: /GPT Image 2/ }))
    await user.click(screen.getByRole('button', { name: /^Generate 1 image/ }))

    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({
      model: 'gpt-image-2',
      count: 1,
    })
    expect(document.querySelectorAll('[data-processing]')).toHaveLength(1)

    resolvePost?.({ ok: false, status: 402, json: async () => ({ error: 'Not enough credits' }) })
    await waitFor(() => expect(document.querySelectorAll('[data-processing]')).toHaveLength(0))
  })
})
