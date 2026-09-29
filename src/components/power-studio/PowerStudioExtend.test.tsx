import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

const push = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
}))

import { PowerStudioExtend } from './PowerStudioExtend'

const READY = '11111111-1111-4111-8111-111111111111'
const LONG = '22222222-2222-4222-8222-222222222222'

describe('PowerStudioExtend', () => {
  it('opens a 2–15s clip on the canvas with the chosen length', async () => {
    push.mockReset()
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/v1/ai-videos')) {
        return {
          ok: true,
          json: async () => ({
            videos: [
              {
                id: READY,
                status: 'completed',
                prompt: 'A bottle turns',
                duration_sec: 6,
                video_url: 'https://proj.supabase.co/clip.mp4',
              },
              {
                id: LONG,
                status: 'completed',
                prompt: 'A long take',
                duration_sec: 20,
                video_url: 'https://proj.supabase.co/long.mp4',
              },
              {
                id: '33333333-3333-4333-8333-333333333333',
                status: 'processing',
                prompt: 'Still running',
                duration_sec: 5,
                video_url: null,
              },
            ],
          }),
        }
      }
      return {
        ok: true,
        json: async () => ({ project: { id: '44444444-4444-4444-8444-444444444444' } }),
      }
    }))

    render(<PowerStudioExtend />)

    expect(await screen.findByRole('button', { name: /A bottle turns/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Still running/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /A long take/ })).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: '+10' }))
    await userEvent.click(screen.getByRole('button', { name: /A bottle turns/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Open on canvas' }))

    const fetchMock = vi.mocked(fetch)
    const post = fetchMock.mock.calls.find(call => call[0] === '/api/power-studio/extend-canvas')
    expect(post?.[1]).toMatchObject({ method: 'POST' })
    expect(JSON.parse(String((post?.[1] as RequestInit).body))).toEqual({
      generationId: READY,
      addedSeconds: 10,
      prompt: 'What happens next',
    })
    expect(screen.getByRole('heading', { name: 'Add the next seconds in one step' })).toBeInTheDocument()
    expect(push).toHaveBeenCalledWith('/dashboard/power-studio/44444444-4444-4444-8444-444444444444')
  })
})
