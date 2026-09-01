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

afterEach(() => vi.unstubAllGlobals())

describe('AiImageStudio desktop generation', () => {
  it('previews the newest completed creation inline and changes selection without a dialog', async () => {
    const user = userEvent.setup()
    const older = completedImage('older', 'Older city study', '2026-08-29T10:00:00.000Z')
    const newest = completedImage('newest', 'Newest product portrait', '2026-08-30T10:00:00.000Z')

    render(<AiImageStudio initialImages={[older, newest]} />)

    const workspace = screen.getByRole('region', { name: 'Selected creation' })
    expect(within(workspace).getByRole('img', { name: newest.prompt })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: `Open image: ${older.prompt}` }))

    expect(within(screen.getByRole('region', { name: 'Selected creation' })).getByRole('img', { name: older.prompt })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('offers only supported actions in the selected creation workspace', () => {
    const image = completedImage('selected', 'A selected image', '2026-08-30T10:00:00.000Z')

    render(<AiImageStudio initialImages={[image]} />)

    const workspace = screen.getByRole('region', { name: 'Selected creation' })
    expect(within(workspace).getByRole('button', { name: 'Download' })).toBeInTheDocument()
    expect(within(workspace).getByRole('button', { name: 'Copy URL' })).toBeInTheDocument()
    expect(within(workspace).getByRole('button', { name: 'Use as reference' })).toBeInTheDocument()
    expect(within(workspace).getByRole('button', { name: 'Reuse settings' })).toBeInTheDocument()
    expect(within(workspace).getByRole('button', { name: 'Delete' })).toBeInTheDocument()
    expect(within(workspace).queryByRole('button', { name: /upscale/i })).not.toBeInTheDocument()
    expect(within(workspace).queryByRole('button', { name: /animate/i })).not.toBeInTheDocument()
    expect(within(workspace).queryByRole('button', { name: /variation/i })).not.toBeInTheDocument()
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
    await user.click(screen.getByRole('button', { name: 'Reuse settings' }))

    expect(screen.getByRole('button', { name: 'Choose image model' })).toHaveTextContent('GPT Image 2')
    expect(screen.getByRole('textbox', { name: 'Describe your image' })).toHaveValue(image.prompt)
    expect(screen.getByRole('img', { name: 'Reference 1' })).toHaveAttribute('src', 'https://media.example/reference.png')
    expect(screen.getByRole('button', { name: 'Landscape' })).toHaveAttribute('aria-pressed', 'true')

    await user.click(screen.getByRole('button', { name: 'Advanced settings' }))
    expect(screen.getByRole('button', { name: 'High' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('selects the newly completed creation after generation', async () => {
    const user = userEvent.setup()
    const existing = completedImage('existing', 'Existing image', '2026-08-29T10:00:00.000Z')
    const generated = completedImage('generated', 'Freshly generated image', '2026-08-30T10:00:00.000Z')
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200 })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ images: [generated, existing] }) }))

    render(<AiImageStudio initialImages={[existing]} />)
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), generated.prompt)
    await user.click(screen.getByRole('button', { name: /^Generate 1 image/ }))

    const workspace = screen.getByRole('region', { name: 'Selected creation' })
    expect(await within(workspace).findByRole('img', { name: generated.prompt })).toBeInTheDocument()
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
