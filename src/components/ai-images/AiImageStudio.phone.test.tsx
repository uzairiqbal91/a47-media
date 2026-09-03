import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi, afterEach } from 'vitest'

vi.mock('@/hooks/useIsPhoneViewport', () => ({ useIsPhoneViewport: () => true }))

import { AiImageStudio } from './AiImageStudio'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

afterEach(() => vi.unstubAllGlobals())

describe('AiImageStudio phone generation', () => {
  it('aligns the model picker with the image form controls', async () => {
    const user = userEvent.setup()
    render(<AiImageStudio initialImages={[]} />)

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

    render(<AiImageStudio initialImages={[]} />)
    await user.click(screen.getByRole('button', { name: 'Create images' }))
    await user.type(await screen.findByRole('textbox', { name: 'Describe your image' }), 'A newspaper illustration')
    await user.click(screen.getByRole('button', { name: /^Generate 1 image/ }))

    const dialog = screen.getByRole('dialog', { name: 'New image' })
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Rate limit reached'))
    expect(dialog).toContainElement(screen.getByRole('alert'))
  })
})
