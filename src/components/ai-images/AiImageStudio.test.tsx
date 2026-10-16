import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { AiImageStudio } from './AiImageStudio'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import { consumeCreationPrefill } from '@/lib/dashboard/creation-prefill'
import { toast } from 'sonner'

const { push, refresh } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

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

const IMAGE_STUDIO_HISTORY_URL = '/api/v1/ai-images?scope=studio'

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

async function selectManualSeedream(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Choose image model' }))
  await user.click(screen.getByRole('option', { name: 'Seedream 5.0' }))
}

afterEach(() => {
  push.mockReset()
  vi.mocked(toast.error).mockReset()
  sessionStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
})

describe('AiImageStudio desktop generation', () => {
  it('starts on GPT Image 2.5 Flare with no Auto option', async () => {
    const user = userEvent.setup()
    render(<AiImageStudio initialImages={[]} />)

    expect(screen.getByRole('button', { name: 'Choose image model' })).toHaveTextContent('GPT Image 2.5')
    expect(screen.queryByRole('button', { name: 'Configure' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Choose image model' }))
    expect(screen.queryByRole('option', { name: 'Auto' })).not.toBeInTheDocument()
  })

  it('imports an inspiration reference into the user-owned image bucket before prefilling it', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(new TextEncoder().encode('image'), { status: 200, headers: { 'content-type': 'image/webp' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ url: 'https://project.supabase.co/storage/v1/object/public/ai_images/publisher-1/inspiration.webp' }), { status: 200 }))
    vi.stubGlobal('fetch', fetch)

    render(<AiImageStudio
      initialImages={[]}
      initialDraft={{ mode: 'image', prompt: 'A new variation', referenceUrl: '/inspiration/images/monumental-gateway.webp' }}
    />)

    expect(await screen.findByRole('img', { name: 'Reference 1' })).toHaveAttribute(
      'src',
      'https://project.supabase.co/storage/v1/object/public/ai_images/publisher-1/inspiration.webp',
    )
  })

  it('resolves a selected library creation before attaching it as a reference', async () => {
    const sourceImageId = '44444444-4444-4444-8444-444444444444'
    const sourceUrl = 'https://project.supabase.co/storage/v1/object/public/ai-generated-images/publisher-1/source.webp'
    const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ url: sourceUrl }), { status: 200 }))
    vi.stubGlobal('fetch', fetch)

    render(<AiImageStudio
      initialImages={[]}
      initialDraft={{ mode: 'image', prompt: 'A new variation', sourceImageId }}
    />)

    expect(await screen.findByRole('img', { name: 'Reference 1' })).toHaveAttribute('src', sourceUrl)
    expect(fetch).toHaveBeenCalledWith('/api/v1/ai-images/upload-reference', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ sourceImageId }),
    }))
  })

  it('keeps the creation panel focused on its specific heading', () => {
    render(<AiImageStudio initialImages={[]} />)

    const creationControls = screen.getByRole('region', { name: 'Image creation controls' })
    expect(within(creationControls).queryByText('Create', { exact: true })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Create image' })).toBeVisible()
  })

  it('keeps creations in the library until a thumbnail is clicked', async () => {
    const user = userEvent.setup()
    const older = completedImage('older', 'Older city study', '2026-08-29T10:00:00.000Z')
    const newest = completedImage('newest', 'Newest product portrait', '2026-08-30T10:00:00.000Z')

    render(<AiImageStudio initialImages={[older, newest]} />)

    expect(screen.queryByRole('region', { name: 'Selected creation' })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: `Open image: ${older.prompt}` }))

    const dialog = await screen.findByRole('dialog', { name: older.prompt }, { timeout: 10_000 })
    expect(within(dialog).getByRole('img', { name: older.prompt })).toBeInTheDocument()
  })

  it('uses the same controls as the library image preview', async () => {
    const user = userEvent.setup()
    const image = completedImage('selected', 'A selected image', '2026-08-30T10:00:00.000Z')

    render(<AiImageStudio initialImages={[image]} />)
    await user.click(screen.getByRole('button', { name: `Open image: ${image.prompt}` }))

    const dialog = await screen.findByRole('dialog', { name: image.prompt })
    expect(within(dialog).getByRole('button', { name: 'Create variation' })).toHaveClass('bg-primary')
    expect(within(dialog).getByRole('button', { name: 'Regenerate' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Download' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Animate in Video' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Edit image' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Rename creation' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: `Favourite ${image.prompt}` })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete image' })).toBeInTheDocument()
    expect(within(dialog).queryByText('seedream-5-0-260128')).not.toBeInTheDocument()
    expect(within(dialog).getByText('Seedream 5.0').closest('dd')?.querySelector('img')).toHaveAttribute('src', '/provider-marks/byteplus.svg')
    expect(within(dialog).queryByRole('button', { name: 'Use as reference' })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Reuse settings' })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument()
  })

  it('opens from the keyboard, closes with Escape, and reopens the selected image', async () => {
    const user = userEvent.setup()
    const image = completedImage('keyboard-image', 'Keyboard image', '2026-08-30T10:00:00.000Z')
    render(<AiImageStudio initialImages={[image]} />)

    const card = screen.getByRole('button', { name: `Open image: ${image.prompt}` })
    card.focus()
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('dialog', { name: image.prompt })).toBeVisible()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await user.click(card)
    expect(await screen.findByRole('dialog', { name: image.prompt })).toBeVisible()
  })

  it('hides navigation controls at image boundaries', async () => {
    const user = userEvent.setup()
    const first = completedImage('first', 'First image', '2026-08-29T10:00:00.000Z')
    const second = completedImage('second', 'Second image', '2026-08-30T10:00:00.000Z')

    render(<AiImageStudio initialImages={[first, second]} />)
    await user.click(screen.getByRole('button', { name: `Open image: ${first.prompt}` }))

    const dialog = await screen.findByRole('dialog', { name: first.prompt })
    expect(within(dialog).queryByRole('button', { name: 'Previous creation' })).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Next creation' })).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Next creation' }))
    expect(within(dialog).getByRole('button', { name: 'Previous creation' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Next creation' })).not.toBeInTheDocument()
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
    const dialog = await screen.findByRole('dialog', { name: image.prompt })
    await user.click(within(dialog).getByRole('button', { name: 'Delete image' }))
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Delete service unavailable')
    expect(screen.getByRole('button', { name: 'Delete image' })).toBeInTheDocument()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch).toHaveBeenNthCalledWith(1, `/api/v1/ai-images/${image.id}/edits`)
    expect(fetch).toHaveBeenNthCalledWith(2, `/api/v1/ai-images/${image.id}`, { method: 'DELETE' })
  })

  it('regenerates with the selected creation prompt, references, model, quality, and aspect ratio', async () => {
    const user = userEvent.setup()
    const image: AiImageGeneration = {
      ...completedImage('gpt-result', 'Glass architecture under a blue sky', '2026-08-30T10:00:00.000Z'),
      model: 'gpt-image-2.5-flare',
      quality: 'high',
      size: '16:9',
      reference_image_url: JSON.stringify(['https://media.example/reference.png']),
    }

    render(<AiImageStudio initialImages={[image]} />)
    await user.click(screen.getByRole('button', { name: `Open image: ${image.prompt}` }))
    await user.click(screen.getByRole('button', { name: 'Regenerate' }))

    expect(screen.getByRole('button', { name: 'Choose image model' })).toHaveTextContent('GPT Image 2.5')
    expect(screen.getByRole('textbox', { name: 'Describe your image' })).toHaveValue(image.prompt)
    expect(screen.getByRole('img', { name: 'Reference 1' })).toHaveAttribute('src', 'https://media.example/reference.png')
    expect(screen.getByRole('button', { name: 'Landscape' })).toHaveAttribute('aria-pressed', 'true')

    await user.click(screen.getByRole('button', { name: 'Advanced settings' }))
    expect(screen.getByRole('button', { name: 'High' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('uses the selected creation itself as the reference for a variation', async () => {
    const user = userEvent.setup()
    const image: AiImageGeneration = {
      ...completedImage('variation-source', 'A glass pavilion at sunrise', '2026-08-30T10:00:00.000Z'),
      model: 'gemini-3-pro-image',
      size: '9:16',
    }

    render(<AiImageStudio initialImages={[image]} />)
    await user.click(screen.getByRole('button', { name: `Open image: ${image.prompt}` }))
    await user.click(screen.getByRole('button', { name: 'Create variation' }))

    expect(screen.getByRole('textbox', { name: 'Describe your image' })).toHaveValue(image.prompt)
    expect(screen.getByRole('img', { name: 'Reference 1' })).toHaveAttribute('src', image.image_url)
    expect(screen.getByRole('button', { name: 'Choose image model' })).toHaveTextContent('Nano Banana Pro')
    expect(screen.getByRole('button', { name: 'Portrait' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('persists favourites through the shared library metadata endpoint', async () => {
    const user = userEvent.setup()
    const image = completedImage('favourite-image', 'Favourite this image', '2026-08-30T10:00:00.000Z')
    const fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ metadata: { displayName: null, isFavorite: true } }),
    })
    vi.stubGlobal('fetch', fetch)

    render(<AiImageStudio initialImages={[image]} />)
    await user.click(screen.getByRole('button', { name: `Open image: ${image.prompt}` }))
    await user.click(screen.getByRole('button', { name: `Favourite ${image.prompt}` }))

    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      `/api/media-library/image/${image.id}/metadata`,
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ isFavorite: true }),
      }),
    ))
    expect(screen.getByRole('button', { name: `Favourite ${image.prompt}` })).toHaveAttribute('aria-pressed', 'true')
  })

  it('hands Animate in Video to the same video prefill flow as the library', async () => {
    const user = userEvent.setup()
    const image = completedImage('44444444-4444-4444-8444-444444444444', 'Animate this scene', '2026-08-30T10:00:00.000Z')

    render(<AiImageStudio initialImages={[image]} />)
    await user.click(screen.getByRole('button', { name: `Open image: ${image.prompt}` }))
    await user.click(screen.getByRole('button', { name: 'Animate in Video' }))

    const handoff = consumeCreationPrefill('video')
    expect(handoff).toEqual({
      mode: 'video',
      prompt: '',
      sourceImageId: image.id,
    })
    expect(handoff?.prompt).not.toBe(image.prompt)
    expect(push).toHaveBeenCalledWith('/dashboard/ai-videos')
  })

  it('keeps a newly completed creation in the library without opening the modal', async () => {
    const user = userEvent.setup()
    const existing = completedImage('existing', 'Existing image', '2026-08-29T10:00:00.000Z')
    const generated = completedImage('generated', 'Freshly generated image', '2026-08-30T10:00:00.000Z')
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ images: [{ id: generated.id, status: 'completed', image_url: generated.image_url }] }),
      })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ images: [generated, existing] }) }))

    render(<AiImageStudio initialImages={[existing]} />)
    await selectManualSeedream(user)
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
    await selectManualSeedream(user)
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

  it('reports a content-policy rejection returned inside a successful batch response', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          images: [{
            id: 'rejected-image',
            status: 'failed',
            error_message: 'Seedream API error 400: {"error":{"code":"InputTextSensitiveContentDetected","message":"blocked","request_id":"secret-request-id"}}',
          }],
        }),
      })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ images: [] }) }))

    render(<AiImageStudio initialImages={[]} />)
    await selectManualSeedream(user)
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), 'A restricted prompt')
    await user.click(screen.getByRole('button', { name: /^Generate 1 image/ }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      'This prompt was blocked by the image model’s safety checks.',
      { description: 'Try rephrasing it and remove restricted or sensitive details.' },
    ))
    expect(toast.error).not.toHaveBeenCalledWith(expect.stringContaining('secret-request-id'), expect.anything())
    expect(document.querySelectorAll('[data-processing]')).toHaveLength(0)
  })

  it('reports a Gemini safety refusal with the standard safety guidance', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          images: [{ id: 'rejected-image', status: 'failed', error_message: 'Gemini refused: Gemini blocked the prompt: SAFETY' }],
        }),
      })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ images: [] }) }))

    render(<AiImageStudio initialImages={[]} />)
    await selectManualSeedream(user)
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), 'A restricted prompt')
    await user.click(screen.getByRole('button', { name: /^Generate 1 image/ }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      'This prompt was blocked by the image model’s safety checks.',
      { description: 'Try rephrasing it and remove restricted or sensitive details.' },
    ))
  })

  it('explains a rate-limited batch result without exposing the provider error', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          images: [{ id: 'busy-image', status: 'failed', error_message: 'Seedream API error 429: request_id=secret-request-id' }],
        }),
      })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ images: [] }) }))

    render(<AiImageStudio initialImages={[]} />)
    await selectManualSeedream(user)
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), 'A busy prompt')
    await user.click(screen.getByRole('button', { name: /^Generate 1 image/ }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      'Image service is busy.',
      { description: 'Wait a minute and try again, or choose a different model.' },
    ))
    expect(toast.error).not.toHaveBeenCalledWith(expect.stringContaining('secret-request-id'), expect.anything())
  })

  it('does not render persisted failed creations in image history', () => {
    render(<AiImageStudio initialImages={[failedImage]} />)

    expect(screen.queryByText('A reconstructed newsroom desk')).not.toBeInTheDocument()
    expect(screen.getByText('Create your first image')).toBeInTheDocument()
  })

  it('derives one submitted GPT image after switching from a four-image Manual Seedream batch', async () => {
    const user = userEvent.setup()
    let resolvePost: ((value: { ok: boolean; status: number; json: () => Promise<{ error: string }> }) => void) | undefined
    const fetch = vi.fn().mockImplementation(() => new Promise(resolve => { resolvePost = resolve }))
    vi.stubGlobal('fetch', fetch)

    render(<AiImageStudio initialImages={[]} />)
    await selectManualSeedream(user)
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), 'A single portrait')
    await user.click(screen.getByRole('button', { name: '4' }))
    await user.click(screen.getByRole('button', { name: 'Choose image model' }))
    await user.click(screen.getByRole('option', { name: 'GPT Image 2.5' }))
    await user.click(screen.getByRole('button', { name: /^Generate 1 image/ }))

    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({
      model: 'gpt-image-2.5-flare',
      count: 1,
    })
    expect(document.querySelectorAll('[data-processing]')).toHaveLength(1)

    resolvePost?.({ ok: false, status: 402, json: async () => ({ error: 'Not enough credits' }) })
    await waitFor(() => expect(document.querySelectorAll('[data-processing]')).toHaveLength(0))
  })

  it('submits Nano Banana Flash as one image after model selection', async () => {
    const user = userEvent.setup()
    let resolvePost: ((value: { ok: boolean; status: number; json: () => Promise<{ error: string }> }) => void) | undefined
    const fetch = vi.fn().mockImplementation(() => new Promise(resolve => { resolvePost = resolve }))
    vi.stubGlobal('fetch', fetch)

    render(<AiImageStudio initialImages={[]} />)
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), 'A fast product illustration')
    await user.click(screen.getByRole('button', { name: 'Choose image model' }))
    await user.click(screen.getByRole('option', { name: /Nano Banana Flash/ }))
    await user.click(screen.getByRole('button', { name: /^Generate 1 image/ }))

    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({
      model: 'nano-banana-flash',
      count: 1,
    })

    resolvePost?.({ ok: false, status: 402, json: async () => ({ error: 'Not enough credits' }) })
    await waitFor(() => expect(document.querySelectorAll('[data-processing]')).toHaveLength(0))
  })
})


it('restores saved original image choices and leaves generation to the user', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  render(<AiImageStudio initialRecreation={{ kind: 'image', id: 'saved-original', prompt: 'Original prompt', negativePrompt: 'No logos', model: 'seedream', size: '2K', quality: null, references: ['https://example.test/original-reference.png'], count: 3 }} />)
  expect(await screen.findByPlaceholderText(/describe the image/i)).toHaveValue('Original prompt')
  await userEvent.click(screen.getByRole('button', { name: 'Advanced settings' }))
  expect(screen.getByRole('textbox', { name: /negative prompt/i })).toHaveValue('No logos')
  expect(fetcher).not.toHaveBeenCalled()
})


it('restores the same saved prompt again after edits without starting a generation', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const recreation = { kind: 'image' as const, id: 'same-saved-image', prompt: 'Original saved prompt', negativePrompt: '', model: 'seedream' as const, size: '2K' as const, quality: null, references: [], count: 1 }
  const { rerender } = render(<AiImageStudio initialRecreation={recreation} />)
  const input = await screen.findByPlaceholderText(/describe the image/i)
  await userEvent.clear(input)
  await userEvent.type(input, 'Edited draft')
  expect(input).toHaveValue('Edited draft')
  rerender(<AiImageStudio initialRecreation={{ ...recreation }} />)
  expect(input).toHaveValue('Original saved prompt')
  expect(fetcher).not.toHaveBeenCalled()
})


describe('AiImageStudio tab recovery', () => {
  it('refreshes history and frees stale processing slots when the tab becomes visible', async () => {
    const stale = { ...completedImage('stale', 'Old processing image', '2026-10-01T00:00:00Z'), status: 'processing' as const }
    const fresh = completedImage('fresh', 'Created in another tab', '2026-10-02T00:00:00Z')
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ images: [fresh] })))
    vi.stubGlobal('fetch', fetcher)
    render(<AiImageStudio initialImages={[stale]} />)
    expect(document.querySelectorAll('[data-processing]')).toHaveLength(1)

    fireEvent(document, new Event('visibilitychange'))

    expect(await screen.findByRole('button', { name: `Open image: ${fresh.prompt}` })).toBeInTheDocument()
    expect(document.querySelectorAll('[data-processing]')).toHaveLength(0)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher).toHaveBeenCalledWith(IMAGE_STUDIO_HISTORY_URL)
  })

  it('drops Power Studio rows from a tab refresh so they cannot take a slot', async () => {
    const studio = completedImage('studio', 'Studio image', '2026-10-01T00:00:00Z')
    const power = {
      ...completedImage('power', 'Power Studio image', '2026-10-02T00:00:00Z'),
      source: 'power-studio',
      status: 'processing' as const,
      image_url: null,
    }
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ images: [power, studio] })))
    vi.stubGlobal('fetch', fetcher)
    render(<AiImageStudio initialImages={[studio]} />)

    fireEvent(document, new Event('visibilitychange'))

    expect(fetcher).toHaveBeenCalledWith(IMAGE_STUDIO_HISTORY_URL)
    expect(await screen.findByRole('button', { name: `Open image: ${studio.prompt}` })).toBeInTheDocument()
    expect(screen.queryByText(power.prompt)).not.toBeInTheDocument()
    expect(document.querySelectorAll('[data-processing]')).toHaveLength(0)
  })

  it('does not refresh hidden tabs and keeps history after a failed refresh, then retries on focus', async () => {
    const existing = completedImage('existing', 'Existing image', '2026-10-01T00:00:00Z')
    const fresh = completedImage('fresh', 'A later image', '2026-10-02T00:00:00Z')
    const fetcher = vi.fn()
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ images: [fresh, existing] })))
    vi.stubGlobal('fetch', fetcher)
    render(<AiImageStudio initialImages={[existing]} />)
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    fireEvent(document, new Event('visibilitychange'))
    fireEvent(window, new Event('focus'))
    expect(fetcher).not.toHaveBeenCalled()

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    await act(async () => { fireEvent(window, new Event('focus')) })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: `Open image: ${existing.prompt}` })).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
    fireEvent(window, new Event('focus'))
    expect(await screen.findByRole('button', { name: `Open image: ${fresh.prompt}` })).toBeInTheDocument()
  })

  it('deduplicates overlapping focus and visibility requests and updates an existing image', async () => {
    const existing = completedImage('existing', 'Same image', '2026-10-01T00:00:00Z')
    let resolveRefresh!: (response: Response) => void
    const fetcher = vi.fn(() => new Promise<Response>(resolve => { resolveRefresh = resolve }))
    vi.stubGlobal('fetch', fetcher)
    render(<AiImageStudio initialImages={[existing]} />)
    fireEvent(window, new Event('focus'))
    fireEvent(document, new Event('visibilitychange'))
    fireEvent(window, new Event('focus'))
    expect(fetcher).toHaveBeenCalledTimes(1)
    await act(async () => {
      resolveRefresh(new Response(JSON.stringify({ images: [{ ...existing, image_url: 'https://media.example/refreshed.png' }] })))
    })
    expect(screen.getByRole('img', { name: existing.prompt })).toHaveAttribute('src', 'https://media.example/refreshed.png')
  })

  it('preserves an optimistic image and its completion when older refresh responses arrive', async () => {
    const user = userEvent.setup()
    const generated = completedImage('generated', 'Made during refresh', '2026-10-03T00:00:00Z')
    const refreshResolvers: Array<(response: Response) => void> = []
    let resolveGeneration!: (response: Response) => void
    const fetcher = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (input === '/api/v1/ai-images' && init?.method === 'POST') {
        return new Promise<Response>(resolve => { resolveGeneration = resolve })
      }
      return new Promise<Response>(resolve => { refreshResolvers.push(resolve) })
    })
    vi.stubGlobal('fetch', fetcher)
    render(<AiImageStudio initialImages={[]} />)
    await selectManualSeedream(user)
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), generated.prompt)
    fireEvent(window, new Event('focus'))
    await user.click(screen.getByRole('button', { name: /^Generate 1 image/ }))
    expect(document.querySelectorAll('[data-processing]')).toHaveLength(1)
    await act(async () => { refreshResolvers[0](new Response(JSON.stringify({ images: [] }))) })
    expect(document.querySelectorAll('[data-processing]')).toHaveLength(1)
    fireEvent(window, new Event('focus'))
    expect(refreshResolvers).toHaveLength(1)
    await act(async () => {
      resolveGeneration(new Response(JSON.stringify({ images: [{ id: generated.id, status: 'completed', image_url: generated.image_url }] })))
    })
    expect(refreshResolvers).toHaveLength(2)
    await act(async () => { refreshResolvers[1](new Response(JSON.stringify({ images: [generated] }))) })
    expect(screen.getByRole('button', { name: `Open image: ${generated.prompt}` })).toBeInTheDocument()
    expect(document.querySelectorAll('[data-processing]')).toHaveLength(0)
  })

  it.each(['completed', 'failed'] as const)('defers real processing history during a local %s generation and flushes afterward', async status => {
    const user = userEvent.setup()
    const generated = completedImage('generated', 'Image acknowledged during refresh', '2026-10-03T00:00:00Z')
    let resolveGeneration!: (response: Response) => void
    let finished = false
    const historyFetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ images: finished ? status === 'completed' ? [generated] : [] : [{ ...generated, status: 'processing', image_url: null }] }))))
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (input === '/api/v1/ai-images' && init?.method === 'POST') {
        return new Promise<Response>(resolve => { resolveGeneration = resolve })
      }
      return historyFetch()
    }))
    render(<AiImageStudio initialImages={[]} />)
    await selectManualSeedream(user)
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), generated.prompt)
    await user.click(screen.getByRole('button', { name: /^Generate 1 image/ }))
    await act(async () => { fireEvent(window, new Event('focus')) })
    expect(document.querySelectorAll('[data-processing]')).toHaveLength(1)
    expect(historyFetch).not.toHaveBeenCalled()

    finished = true
    await act(async () => {
      resolveGeneration(new Response(JSON.stringify({ images: [{ id: generated.id, status, image_url: generated.image_url, error_message: status === 'failed' ? 'Provider timed out' : undefined }] })))
    })
    expect(document.querySelectorAll('[data-processing]')).toHaveLength(0)
    expect(screen.queryAllByRole('button', { name: `Open image: ${generated.prompt}` })).toHaveLength(status === 'completed' ? 1 : 0)
    expect(historyFetch).toHaveBeenCalledTimes(1)
  })

  it.each([500, 200])('keeps loaded history after an unsuccessful or invalid response (%s)', async status => {
    const existing = completedImage('existing', 'Kept image', '2026-10-01T00:00:00Z')
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'Unavailable' }), { status }))
    vi.stubGlobal('fetch', fetcher)
    render(<AiImageStudio initialImages={[existing]} />)
    await act(async () => { fireEvent(window, new Event('focus')) })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: `Open image: ${existing.prompt}` })).toBeInTheDocument()
  })

  it('keeps the open preview selected and refreshes after it is closed', async () => {
    const user = userEvent.setup()
    const existing = completedImage('existing', 'Previewed image', '2026-10-01T00:00:00Z')
    const fresh = completedImage('fresh', 'Another tab image', '2026-10-02T00:00:00Z')
    let resolveRefresh!: (response: Response) => void
    const historyFetch = vi.fn(() => new Promise<Response>(resolve => { resolveRefresh = resolve }))
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => input === IMAGE_STUDIO_HISTORY_URL
      ? historyFetch()
      : Promise.resolve(new Response(JSON.stringify({ edit: null })))))
    render(<AiImageStudio initialImages={[existing]} />)
    fireEvent(window, new Event('focus'))
    await user.click(screen.getByRole('button', { name: `Open image: ${existing.prompt}` }))
    await act(async () => { resolveRefresh(new Response(JSON.stringify({ images: [fresh, existing] }))) })
    expect(screen.getByRole('dialog', { name: existing.prompt })).toBeInTheDocument()
    fireEvent(window, new Event('focus'))
    expect(historyFetch).toHaveBeenCalledTimes(1)

    await user.keyboard('{Escape}')
    expect(historyFetch).toHaveBeenCalledTimes(2)
    await act(async () => { resolveRefresh(new Response(JSON.stringify({ images: [fresh, existing] }))) })
    expect(screen.getByRole('button', { name: `Open image: ${fresh.prompt}` })).toBeInTheDocument()
  })

  it('does not refresh when closing a preview without a pending request', async () => {
    const user = userEvent.setup()
    const image = completedImage('existing', 'Previewed image', '2026-10-01T00:00:00Z')
    const historyFetch = vi.fn()
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => input === IMAGE_STUDIO_HISTORY_URL
      ? historyFetch()
      : Promise.resolve(new Response(JSON.stringify({ edit: null })))))
    render(<AiImageStudio initialImages={[image]} />)
    await user.click(screen.getByRole('button', { name: `Open image: ${image.prompt}` }))
    await user.keyboard('{Escape}')
    expect(historyFetch).not.toHaveBeenCalled()
  })

  it.each(['visible', 'hidden'])('flushes a suppressed refresh after closing a %s preview', async visibility => {
    const user = userEvent.setup()
    const image = completedImage('existing', 'Previewed image', '2026-10-01T00:00:00Z')
    const historyFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ images: [image] })))
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => input === IMAGE_STUDIO_HISTORY_URL
      ? historyFetch()
      : Promise.resolve(new Response(JSON.stringify({ edit: null })))))
    render(<AiImageStudio initialImages={[image]} />)
    await user.click(screen.getByRole('button', { name: `Open image: ${image.prompt}` }))
    fireEvent(window, new Event('focus'))
    fireEvent(document, new Event('visibilitychange'))
    expect(historyFetch).not.toHaveBeenCalled()
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: visibility })
    await user.keyboard('{Escape}')
    if (visibility === 'hidden') {
      expect(historyFetch).not.toHaveBeenCalled()
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
      await act(async () => { fireEvent(document, new Event('visibilitychange')) })
    }
    expect(historyFetch).toHaveBeenCalledTimes(1)
  })

  it('removes recovery listeners on unmount', () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    const { unmount } = render(<AiImageStudio initialImages={[]} />)
    unmount()
    fireEvent(window, new Event('focus'))
    fireEvent(document, new Event('visibilitychange'))
    expect(fetcher).not.toHaveBeenCalled()
  })
})
