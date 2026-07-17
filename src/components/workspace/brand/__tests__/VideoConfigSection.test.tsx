import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { VideoConfigSection } from '../VideoConfigSection'

// The AI-avatar preset registry is a client-safe const; assert against its first entry's name.
import { PRESET_AVATARS } from '@/lib/ai/ai-avatar-models'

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
  it('loads both endpoints on mount and renders the section once loaded', async () => {
    mockFetch({ voices: [{ slug: 'ali', name: 'Ali' }] })
    render(<VideoConfigSection workspaceId={WS} />)

    await waitFor(() => expect(screen.getByLabelText('Video config')).toBeInTheDocument())
    // fetched the brand kit AND the voices
    const calls = (global.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]))
    expect(calls.some((c) => c.includes(`/api/w/${WS}/brand-kit`))).toBe(true)
    expect(calls.some((c) => c.includes('/api/video-voices'))).toBe(true)
  })

  it('renders saved values in the pickers (presenter name shows in its trigger)', async () => {
    const preset = PRESET_AVATARS[0]
    mockFetch({
      brandKit: { presenterAvatarId: preset.id, aspectRatio: '16:9' },
      voices: [{ slug: 'ali', name: 'Ali' }],
    })
    render(<VideoConfigSection workspaceId={WS} />)

    await waitFor(() => expect(screen.getByText(preset.name)).toBeInTheDocument())
    // The non-default aspect ratio's label is surfaced too (Radix trigger reflects the value).
    expect(screen.getByText('Horizontal (16:9)')).toBeInTheDocument()
  })

  it('Save is disabled until a field changes, and no POST fires on a clean load', async () => {
    const { post } = mockFetch({ voices: [{ slug: 'ali', name: 'Ali' }] })
    render(<VideoConfigSection workspaceId={WS} />)
    const btn = await screen.findByRole('button', { name: /save video defaults/i })
    expect(btn).toBeDisabled()
    // Clicking a disabled button must not write.
    fireEvent.click(btn)
    expect(post).not.toHaveBeenCalled()
  })
})
