/**
 * ENG-803 — the Look screen's "Where the logo goes" control: it reads the stored setting, saves on
 * click, and "Follow the style" clears it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { LogoPlacementControl } from '../LogoPlacementControl'
import { toast } from 'sonner'

const WS = 'ws-803'

function mockFetch(stored: unknown) {
  const posts: unknown[] = []
  let current = stored
  global.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { logo_placement: unknown }
      posts.push(body)
      current = body.logo_placement
      return new Response(JSON.stringify({ success: true, brandKit: { logo_placement: current } }), { status: 200 })
    }
    return new Response(JSON.stringify({ success: true, brandKit: { logo_placement: current } }), { status: 200 })
  }) as unknown as typeof fetch
  return { posts }
}

beforeEach(() => vi.clearAllMocks())

describe('LogoPlacementControl', () => {
  it('with nothing stored, "Follow the style" is on and size is locked', async () => {
    mockFetch(null)
    render(<LogoPlacementControl workspaceId={WS} hasLogo />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Follow the style' })).toHaveAttribute('aria-pressed', 'true'))
    expect(screen.getByRole('button', { name: 'Small' })).toBeDisabled()
    expect(screen.getByText(/goes wherever the chosen style had its own logo/)).toBeInTheDocument()
  })

  it('picking a spot saves it at medium, then a size saves beside it, and the screen says what will happen', async () => {
    const { posts } = mockFetch(null)
    render(<LogoPlacementControl workspaceId={WS} hasLogo />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Bottom left' })).not.toBeDisabled())
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Bottom left' })) })
    expect(posts.at(-1)).toEqual({ logo_placement: { position: 'bottom-left', size: 'medium' } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Bottom left' })).toHaveAttribute('aria-pressed', 'true'))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Small' })) })
    expect(posts.at(-1)).toEqual({ logo_placement: { position: 'bottom-left', size: 'small' } })
    await waitFor(() => expect(screen.getByText(/puts the logo in the bottom-left corner, small/)).toBeInTheDocument())
    expect(vi.mocked(toast.success)).toHaveBeenCalledWith(expect.stringMatching(/put the logo in the bottom-left corner, small/))
  })

  it('"Follow the style" clears a stored setting', async () => {
    const { posts } = mockFetch({ position: 'top-center', size: 'large' })
    render(<LogoPlacementControl workspaceId={WS} hasLogo />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Top centre' })).toHaveAttribute('aria-pressed', 'true'))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Follow the style' })) })
    expect(posts.at(-1)).toEqual({ logo_placement: null })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Follow the style' })).toHaveAttribute('aria-pressed', 'true'))
  })

  it('says to upload a logo first when there is none', async () => {
    mockFetch(null)
    render(<LogoPlacementControl workspaceId={WS} hasLogo={false} />)
    await waitFor(() => expect(screen.getByText(/Upload a logo above first/)).toBeInTheDocument())
  })
})
