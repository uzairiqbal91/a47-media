import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { VideoConfigSection } from '../VideoConfigSection'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const WS = 'ws-1'

function mockFetch(handlers: {
  brandKit?: unknown
  voices?: unknown
  postResult?: { ok?: boolean; body?: unknown }
}) {
  const post = vi.fn()
  global.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url)
    if (init?.method === 'POST') {
      post(JSON.parse(String(init.body)))
      const ok = handlers.postResult?.ok ?? true
      return new Response(JSON.stringify(handlers.postResult?.body ?? { brandKit: { video_config: {} } }), {
        status: ok ? 200 : 500,
      })
    }
    if (u.includes('/brand-kit')) {
      return new Response(JSON.stringify({ brandKit: { video_config: handlers.brandKit ?? {} } }), { status: 200 })
    }
    if (u.includes('/video-voices')) {
      return new Response(JSON.stringify({ voices: handlers.voices ?? [] }), { status: 200 })
    }
    return new Response('{}', { status: 200 })
  }) as unknown as typeof fetch
  return { post }
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.restoreAllMocks())

describe('VideoConfigSection', () => {
  it('reads the brand kit and no longer asks for the voice catalogue', async () => {
    // ENG-481 PR 2 moved the narration voice to the brand-voice section. Two controls writing one
    // `video_config.voiceSlug` on one screen is how a client ends up with a voice nobody chose.
    mockFetch({})
    render(<VideoConfigSection workspaceId={WS} />)

    await waitFor(() => expect(screen.getByLabelText('Video config')).toBeInTheDocument())
    const calls = (global.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]))
    expect(calls.some((c) => c.includes(`/api/w/${WS}/brand-kit`))).toBe(true)
    expect(calls.some((c) => c.includes('/api/video-voices'))).toBe(false)
    expect(screen.queryByLabelText('Narration voice')).toBeNull()
  })

  it('renders saved scene-video values in the pickers', async () => {
    mockFetch({ brandKit: { voiceSlug: 'ali', aspectRatio: '16:9' } })
    render(<VideoConfigSection workspaceId={WS} />)

    // The non-default aspect ratio's label is surfaced (Radix trigger reflects the value).
    await waitFor(() => expect(screen.getByText('Horizontal (16:9)')).toBeInTheDocument())
  })

  it('Save is disabled until a field changes, and no POST fires on a clean load', async () => {
    const { post } = mockFetch({})
    render(<VideoConfigSection workspaceId={WS} />)
    const btn = await screen.findByRole('button', { name: /save video defaults/i })
    expect(btn).toBeDisabled()
    // Clicking a disabled button must not write.
    fireEvent.click(btn)
    expect(post).not.toHaveBeenCalled()
  })
})
