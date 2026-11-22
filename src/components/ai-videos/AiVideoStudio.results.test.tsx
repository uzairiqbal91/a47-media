vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import type { SubmitFormData } from './AiVideoStudio'

vi.mock('./VideoGeneratorForm', () => ({
  VideoGeneratorForm: ({ onSubmit }: { onSubmit: (data: SubmitFormData) => Promise<unknown> }) => (
    <button
      type="button"
      onClick={async () => {
        try {
          await onSubmit({ prompt: 'A newsroom at night', model: 'seedance-2-0', options: {} })
        } catch { /* The studio owns submission feedback. */ }
      }}
    >
      Submit test video
    </button>
  ),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

import { AiVideoStudio } from './AiVideoStudio'
import { toast } from 'sonner'

beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  Object.defineProperty(Element.prototype, 'hasPointerCapture', { configurable: true, value: vi.fn(() => false) })
  Object.defineProperty(Element.prototype, 'setPointerCapture', { configurable: true, value: vi.fn() })
  Object.defineProperty(Element.prototype, 'releasePointerCapture', { configurable: true, value: vi.fn() })
})

const video = (id: string, prompt: string, createdAt: string): AiVideoGeneration => ({
  id,
  publisher_id: 'publisher-1',
  prompt,
  model: 'seedance-2-0',
  status: 'completed',
  video_url: `https://media.example/${id}.mp4`,
  options: { duration: 5, resolution: '720p', ratio: '16:9' },
  credit_cost: 5,
  credits_refunded: false,
  storage_provider: 'tos',
  created_at: createdAt,
  updated_at: createdAt,
})

afterEach(() => vi.unstubAllGlobals())

describe('AiVideoStudio results controls', () => {
  it.each([
    [402, { error: 'Insufficient credits', required: 40 }, 'Not enough usage left', 'This generation needs $0.40 of usage.'],
    [413, {}, 'Upload too large', 'One of your files exceeds the size limit. Compress or resize it and try again.'],
    [429, { error: 'Too many requests' }, 'Too many requests', 'Check your active videos in the gallery above.'],
  ])('preserves Manual request serialization and removes optimistic rows on %s', async (status, body, reason, description) => {
    const fetch = vi.fn().mockResolvedValue({ ok: false, status, json: async () => body })
    vi.stubGlobal('fetch', fetch)
    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} />)
    await userEvent.click(screen.getByRole('button', { name: 'Submit test video' }))
    // ENG-1781 — every submit carries its own idempotency key.
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ prompt: 'A newsroom at night', model: 'seedance-2-0', options: {}, idempotencyKey: expect.any(String) })
    // ENG-2251: a 402 toast also carries the more-usage action.
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(reason, status === 402
      ? { description, action: expect.objectContaining({ label: 'Add extra usage' }) }
      : { description }))
    await waitFor(() => expect(screen.queryAllByLabelText(/^Generating /)).toHaveLength(0))
  })

  it('removes a failed generation and explains an audio copyright refund', async () => {
    const processing = {
      ...video('video-1', 'A cat crosses the room', '2026-09-07T03:15:08.000Z'),
      status: 'processing' as const,
      video_url: null,
    }
    const failed = {
      ...processing,
      status: 'failed' as const,
      error_message: 'The request failed because the output audio may be related to copyright restrictions. Request id: secret-provider-id',
      credits_refunded: true,
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => failed }))

    render(<AiVideoStudio initialVideos={[processing]} initialTotalCount={1} maxConcurrent={2} />)

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Preview A cat crosses the room' })).not.toBeInTheDocument())
    expect(toast.error).toHaveBeenCalledWith('The video\'s sound was blocked for copyright', {
      description: 'The provider thought the generated sound might copy existing music. Turn sound off and try again. Your $0.05 of usage was returned.',
    })
  })

  it('shows the animated processing card before the server acknowledges a submission', async () => {
    const user = userEvent.setup()
    let acknowledge: ((value: { ok: boolean; json: () => Promise<{ ids: string[] }> }) => void) | undefined
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { acknowledge = resolve })))

    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} />)
    await user.click(screen.getByRole('button', { name: 'Submit test video' }))

    expect(await screen.findByLabelText('Generating A newsroom at night')).toBeInTheDocument()

    acknowledge?.({ ok: true, json: async () => ({ ids: ['server-video'] }) })
  })

  it('requests and renders the server-sorted oldest page', async () => {
    const user = userEvent.setup()
    const newest = video('newest', 'Newest video', '2026-08-30T10:00:00.000Z')
    const oldest = video('oldest', 'Oldest video', '2026-08-01T10:00:00.000Z')
    const fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ videos: [oldest], total: 1, hasMore: false }),
    })
    vi.stubGlobal('fetch', fetch)

    render(<AiVideoStudio initialVideos={[newest]} initialTotalCount={1} maxConcurrent={2} />)
    await user.click(screen.getByRole('combobox', { name: 'Sort videos' }))
    await user.click(screen.getByRole('option', { name: 'Oldest' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'Preview Oldest video' })).toBeInTheDocument())
    expect(fetch).toHaveBeenCalledWith('/api/v1/ai-videos?offset=0&sort=oldest')
    expect(screen.queryByRole('button', { name: 'Preview Newest video' })).not.toBeInTheDocument()
  })

  it('switches the results to the compact list', async () => {
    const user = userEvent.setup()
    render(<AiVideoStudio initialVideos={[video('one', 'One video', '2026-08-30T10:00:00.000Z')]} maxConcurrent={2} />)

    await user.click(screen.getByRole('radio', { name: 'List view' }))

    expect(screen.getByRole('radio', { name: 'List view' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('list', { name: 'Creations' }).querySelector('.creation-row')).not.toBeNull()
  })

  it('shows actionable feedback when the video submission cannot reach the server', async () => {
    const user = userEvent.setup()
    const fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetch)

    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} />)
    await user.click(screen.getByRole('button', { name: 'Submit test video' }))

    // ENG-1781 — a dropped connection is retried twice with the same key before it is reported.
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      'Could not reach the video service.',
      { description: 'Check your connection and try again.' },
    ), { timeout: 4_000 })
    const keys = fetch.mock.calls.map(call => JSON.parse(call[1].body).idempotencyKey)
    expect(keys).toHaveLength(3)
    expect(new Set(keys).size).toBe(1)
  })
})
