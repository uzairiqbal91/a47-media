/**
 * ENG-303 U8 — AI Images results-first (R7, R9, R10, R12, R25).
 *
 * `Test expectation`: the single-column-at-320px outcome is CSS-only and unassertable under
 * jsdom with `css: false` — the Verification Contract's viewport sweep covers it. What is
 * assertable is the hook-driven mounting split and the submit-result contract.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AiImageStudio } from '@/components/ai-images/AiImageStudio'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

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
    render(<AiImageStudio initialImages={[processingImage]} maxConcurrent={4} />)

    expect(screen.getByText('Creations')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create images' })).toBeInTheDocument()
    expect(screen.queryByPlaceholderText(/describe/i)).not.toBeInTheDocument()
  })

  it('mounts the desktop prompt bar when the hook reports desktop', () => {
    setViewport(false)
    render(<AiImageStudio initialImages={[processingImage]} maxConcurrent={4} />)

    expect(screen.queryByRole('button', { name: 'Create image' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Configure' })).toBeInTheDocument()
  })

  it('keeps the per-card processing state through the restructure (R10)', () => {
    setViewport(true)
    const { container } = render(<AiImageStudio initialImages={[processingImage]} maxConcurrent={4} />)
    expect(container.querySelector('[data-processing]')).not.toBeNull()
  })

  it('AE6 — a refused submission keeps the sheet open with the reason inside it', async () => {
    setViewport(true)
    ;(globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({ error: 'Rate limit reached' }),
    })

    render(<AiImageStudio initialImages={[]} maxConcurrent={4} />)

    await userEvent.click(screen.getByRole('button', { name: 'Create images' }))
    await userEvent.click(screen.getByRole('button', { name: 'Choose image model' }))
    await userEvent.click(screen.getByRole('option', { name: 'Seedream 5.0' }))
    const prompt = await screen.findByPlaceholderText(/describe/i)
    await userEvent.type(prompt, 'a newsroom')
    await userEvent.click(screen.getByRole('button', { name: /^generate 1 image/i }))

    const dialog = await screen.findByRole('dialog')
    const alert = await screen.findByRole('alert')
    expect(dialog).toContainElement(alert)
    expect(alert).toHaveTextContent('Rate limit reached')
    expect(toastError).not.toHaveBeenCalled()
  })

  it('AE2 — an accepted submission closes the sheet', async () => {
    setViewport(true)
    ;(globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ images: [{ id: 'generated-1', status: 'completed', image_url: 'https://example.test/generated-1.png' }] }),
    })

    render(<AiImageStudio initialImages={[]} maxConcurrent={4} />)

    await userEvent.click(screen.getByRole('button', { name: 'Create images' }))
    await userEvent.click(screen.getByRole('button', { name: 'Choose image model' }))
    await userEvent.click(screen.getByRole('option', { name: 'Seedream 5.0' }))
    await userEvent.type(await screen.findByPlaceholderText(/describe/i), 'a newsroom')
    await userEvent.click(screen.getByRole('button', { name: /^generate 1 image/i }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('the empty state names no form position that no longer exists', () => {
    setViewport(true)
    render(<AiImageStudio initialImages={[]} maxConcurrent={4} />)

    const copy = screen.getByText(/generate AI images/i)
    expect(copy.textContent).not.toMatch(/\bbelow\b/i)
  })
})
