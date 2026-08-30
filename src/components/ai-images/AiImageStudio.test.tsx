import { render, screen, waitFor } from '@testing-library/react'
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

afterEach(() => vi.unstubAllGlobals())

describe('AiImageStudio desktop generation', () => {
  it('sends the selected capped batch request and removes optimistic rows after a refusal', async () => {
    const user = userEvent.setup()
    let resolvePost: ((value: { ok: boolean; status: number; json: () => Promise<{ error: string }> }) => void) | undefined
    const fetch = vi.fn().mockImplementation(() => new Promise(resolve => { resolvePost = resolve }))
    vi.stubGlobal('fetch', fetch)

    render(<AiImageStudio initialImages={[]} />)
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), 'An editorial cover image')
    await user.click(screen.getByRole('button', { name: '4' }))
    await user.click(screen.getByRole('button', { name: 'Generate images' }))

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

  it('prefills prompt and references when retrying a persisted failure', async () => {
    const user = userEvent.setup()
    render(<AiImageStudio initialImages={[failedImage]} />)

    await user.click(screen.getByRole('button', { name: 'Retry' }))

    expect(screen.getByRole('textbox', { name: 'Describe your image' })).toHaveValue('A reconstructed newsroom desk')
    expect(screen.getByAltText('Reference 1')).toHaveAttribute('src', 'https://example.test/reference.png')
  })

  it('derives one submitted GPT image after switching from a four-image Seedream batch', async () => {
    const user = userEvent.setup()
    let resolvePost: ((value: { ok: boolean; status: number; json: () => Promise<{ error: string }> }) => void) | undefined
    const fetch = vi.fn().mockImplementation(() => new Promise(resolve => { resolvePost = resolve }))
    vi.stubGlobal('fetch', fetch)

    render(<AiImageStudio initialImages={[]} />)
    await user.type(screen.getByRole('textbox', { name: 'Describe your image' }), 'A single portrait')
    await user.click(screen.getByRole('button', { name: '4' }))
    await user.click(screen.getByRole('button', { name: /Seedream 5.0/ }))
    await user.click(screen.getByRole('button', { name: /GPT Image 2/ }))
    await user.click(screen.getByRole('button', { name: 'Generate images' }))

    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({
      model: 'gpt-image-2',
      count: 1,
    })
    expect(document.querySelectorAll('[data-processing]')).toHaveLength(1)

    resolvePost?.({ ok: false, status: 402, json: async () => ({ error: 'Not enough credits' }) })
    await waitFor(() => expect(document.querySelectorAll('[data-processing]')).toHaveLength(0))
  })
})
