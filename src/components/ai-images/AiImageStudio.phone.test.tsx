import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { saveCreationPrefill } from '@/lib/dashboard/creation-prefill'

vi.mock('@/hooks/useIsPhoneViewport', () => ({ useIsPhoneViewport: () => true }))

const toastError = vi.fn()
vi.mock('sonner', () => ({ toast: { error: (...args: unknown[]) => toastError(...args) } }))

import { AiImageStudio } from './AiImageStudio'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

afterEach(() => {
  vi.unstubAllGlobals()
  toastError.mockReset()
})

describe('AiImageStudio phone generation', () => {
  it('opens the image form when a home composer draft arrives', async () => {
    render(<AiImageStudio
      initialImages={[]}
      maxConcurrent={4}
      initialDraft={{ mode: 'image', prompt: 'A lunar greenhouse at dusk' }}
    />)

    expect(await screen.findByRole('dialog', { name: 'New image' })).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Describe your image' })).toHaveValue('A lunar greenhouse at dusk')
  })

  it('opens the image form for an inspiration-gallery prefill', async () => {
    saveCreationPrefill({
      mode: 'image',
      prompt: 'A moonlit botanical conservatory',
      referenceUrl: '/inspiration/images/monumental-gateway.webp',
    })

    render(<AiImageStudio initialImages={[]} maxConcurrent={4} />)

    expect(await screen.findByRole('dialog', { name: 'New image' })).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Describe your image' })).toHaveValue('A moonlit botanical conservatory')
  })

  it('aligns the model picker with the image form controls', async () => {
    const user = userEvent.setup()
    render(<AiImageStudio initialImages={[]} maxConcurrent={4} />)

    await user.click(screen.getByRole('button', { name: 'Create images' }))

    expect(screen.getByRole('button', { name: 'Choose image model' }).parentElement?.parentElement).toHaveClass('px-6')
  })

  it('keeps a refusal visible inside the creation sheet', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({ error: 'Rate limit reached' }),
    }))

    render(<AiImageStudio initialImages={[]} maxConcurrent={4} />)
    await user.click(screen.getByRole('button', { name: 'Create images' }))
    await user.click(screen.getByRole('button', { name: 'Choose image model' }))
    await user.click(screen.getByRole('option', { name: 'Seedream 5.0' }))
    await user.type(await screen.findByRole('textbox', { name: 'Describe your image' }), 'A newspaper illustration')
    await user.click(screen.getByRole('button', { name: /^Generate 1 image/ }))

    const dialog = screen.getByRole('dialog', { name: 'New image' })
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Rate limit reached'))
    expect(dialog).toContainElement(screen.getByRole('alert'))
  })

  it('toasts an overlapping refusal so it is not lost if the first request still owns the sheet', async () => {
    const user = userEvent.setup()
    const resolvers: Array<(value: { ok: boolean; status: number; json: () => Promise<{ error: string }> }) => void> = []
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise(resolve => { resolvers.push(resolve) })))

    render(<AiImageStudio initialImages={[]} maxConcurrent={4} />)
    await user.click(screen.getByRole('button', { name: 'Create images' }))
    await user.click(screen.getByRole('button', { name: 'Choose image model' }))
    await user.click(screen.getByRole('option', { name: 'Seedream 5.0' }))
    await user.type(await screen.findByRole('textbox', { name: 'Describe your image' }), 'A newspaper illustration')
    const generate = screen.getByRole('button', { name: /^Generate 1 image/ })
    await user.click(generate)
    await user.click(generate)

    resolvers[1]({ ok: false, status: 429, json: async () => ({ error: 'Second request limited' }) })
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Second request limited', { description: undefined }))

    resolvers[0]({ ok: false, status: 429, json: async () => ({ error: 'Rate limit reached' }) })
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Rate limit reached'))
  })
})
