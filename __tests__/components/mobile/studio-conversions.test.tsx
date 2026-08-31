/**
 * ENG-303 U8 / U9 — AI Images and AI Avatars results-first (R7, R9, R10, R12, R25).
 *
 * `Test expectation`: the single-column-at-320px outcome is CSS-only and unassertable under
 * jsdom with `css: false` — the Verification Contract's viewport sweep covers it. What is
 * assertable is the hook-driven mounting split and the submit-result contract.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AiImageStudio } from '@/components/ai-images/AiImageStudio'
import { AvatarStudio } from '@/components/ai-avatars/AvatarStudio'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import type { AiAvatarGeneration, PresetAvatar } from '@/lib/ai/ai-avatar-models'

const toastError = vi.fn()
vi.mock('sonner', () => ({
  toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn() },
}))

const realMatchMedia = window.matchMedia

function setViewport(isPhone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: isPhone,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

const processingImage = {
  id: 'img-1',
  status: 'processing',
  prompt: 'A newsroom at dawn',
  size: '2K',
  created_at: new Date('2026-08-14T00:00:00Z').toISOString(),
} as unknown as AiImageGeneration

const presets: PresetAvatar[] = [
  { id: 'p1', name: 'Amina', angle: 'front', previewUrl: 'https://example.com/p1.png' } as PresetAvatar,
]
const voices = [{ slug: 'v1', name: 'Warm' }]

beforeEach(() => {
  toastError.mockClear()
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  window.matchMedia = realMatchMedia
  vi.unstubAllGlobals()
})

describe('AI Images — U8', () => {
  it('opens on results with no prompt bar mounted at phone widths (R7)', () => {
    setViewport(true)
    render(<AiImageStudio initialImages={[processingImage]} />)

    expect(screen.getByText('My images')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create images' })).toBeInTheDocument()
    expect(screen.queryByPlaceholderText(/describe/i)).not.toBeInTheDocument()
  })

  it('mounts the desktop prompt bar when the hook reports desktop', () => {
    setViewport(false)
    render(<AiImageStudio initialImages={[processingImage]} />)

    expect(screen.queryByRole('button', { name: 'Create image' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /generate/i })).toBeInTheDocument()
  })

  it('keeps the per-card processing state through the restructure (R10)', () => {
    setViewport(true)
    const { container } = render(<AiImageStudio initialImages={[processingImage]} />)
    expect(container.querySelector('[data-processing]')).not.toBeNull()
  })

  it('AE6 — a refused submission keeps the sheet open with the reason inside it', async () => {
    setViewport(true)
    ;(globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({ error: 'Rate limit reached' }),
    })

    render(<AiImageStudio initialImages={[]} />)

    await userEvent.click(screen.getByRole('button', { name: 'Create images' }))
    const prompt = await screen.findByPlaceholderText(/describe/i)
    await userEvent.type(prompt, 'a newsroom')
    await userEvent.click(screen.getByRole('button', { name: /^generate images$/i }))

    const dialog = await screen.findByRole('dialog')
    const alert = await screen.findByRole('alert')
    expect(dialog).toContainElement(alert)
    expect(alert).toHaveTextContent('Rate limit reached')
    expect(toastError).not.toHaveBeenCalled()
  })

  it('AE2 — an accepted submission closes the sheet', async () => {
    setViewport(true)
    ;(globalThis.fetch as ReturnType<typeof vi.fn>).mockImplementation(async (url: string) =>
      String(url).includes('?') || String(url) === '/api/ai-images'
        ? { ok: true, status: 200, json: async () => ({ images: [] }) }
        : { ok: true, status: 200, json: async () => ({ images: [] }) }
    )

    render(<AiImageStudio initialImages={[]} />)

    await userEvent.click(screen.getByRole('button', { name: 'Create images' }))
    await userEvent.type(await screen.findByPlaceholderText(/describe/i), 'a newsroom')
    await userEvent.click(screen.getByRole('button', { name: /^generate images$/i }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('the empty state names no form position that no longer exists', () => {
    setViewport(true)
    render(<AiImageStudio initialImages={[]} />)

    const copy = screen.getByText(/generate AI images/i)
    expect(copy.textContent).not.toMatch(/\bbelow\b/i)
  })
})

describe('AI Avatars — U9', () => {
  const completedAvatar = {
    id: 'av-1',
    status: 'processing',
    script: 'Good morning.',
    thumbnail_url: 'https://example.com/a.png',
    created_at: new Date('2026-08-14T00:00:00Z').toISOString(),
  } as unknown as AiAvatarGeneration

  it('opens on results with no generator form mounted at phone widths (R7)', () => {
    setViewport(true)
    render(<AvatarStudio presets={presets} voices={voices} initialAvatars={[completedAvatar]} />)

    expect(screen.getByRole('button', { name: 'Create avatar video' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Script')).not.toBeInTheDocument()
  })

  it('mounts the desktop panel form when the hook reports desktop', () => {
    setViewport(false)
    render(<AvatarStudio presets={presets} voices={voices} initialAvatars={[completedAvatar]} />)

    expect(screen.queryByRole('button', { name: 'Create avatar video' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Script')).toBeInTheDocument()
  })

  it('keeps the per-row status badge through the restructure (R10)', () => {
    setViewport(true)
    render(<AvatarStudio presets={presets} voices={voices} initialAvatars={[completedAvatar]} />)

    expect(screen.getByText('processing')).toBeInTheDocument()
  })

  it('AE6 — a refused submission keeps the sheet open with the reason inside it', async () => {
    setViewport(true)
    ;(globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 402,
      json: async () => ({ error: 'Not enough credits' }),
    })

    render(<AvatarStudio presets={presets} voices={voices} initialAvatars={[]} />)

    await userEvent.click(screen.getByRole('button', { name: 'Create avatar video' }))
    await userEvent.type(await screen.findByLabelText('Script'), 'Good morning.')
    await userEvent.click(screen.getByRole('button', { name: 'Generate avatar video' }))

    const dialog = await screen.findByRole('dialog')
    const alert = await screen.findByRole('alert')
    expect(dialog).toContainElement(alert)
    expect(alert).toHaveTextContent('Not enough credits')
    expect(toastError).not.toHaveBeenCalled()
  })

  it('AE2 — an accepted submission closes the sheet and leaves the job pending', async () => {
    setViewport(true)
    ;(globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: 'av-new' }),
    })

    render(<AvatarStudio presets={presets} voices={voices} initialAvatars={[]} />)

    await userEvent.click(screen.getByRole('button', { name: 'Create avatar video' }))
    await userEvent.type(await screen.findByLabelText('Script'), 'Good morning.')
    await userEvent.click(screen.getByRole('button', { name: 'Generate avatar video' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText('Good morning.')).toBeInTheDocument()
    expect(screen.getByText('processing')).toBeInTheDocument()
  })

  it('the desktop panel still toasts a refusal — there is no sheet to render it into', async () => {
    setViewport(false)
    ;(globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 402,
      json: async () => ({ error: 'Not enough credits' }),
    })

    render(<AvatarStudio presets={presets} voices={voices} initialAvatars={[]} />)

    await userEvent.type(screen.getByLabelText('Script'), 'Good morning.')
    await userEvent.click(screen.getByRole('button', { name: 'Generate avatar video' }))

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith('Not enough credits', { description: undefined })
    )
  })
})
