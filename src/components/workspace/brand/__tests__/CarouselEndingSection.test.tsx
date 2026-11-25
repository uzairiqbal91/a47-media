/** ENG-2330 — one choice of three for how a product brand's carousels end; another brand's Identity shows nothing. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { CarouselEndingSection } from '@/components/workspace/brand/CarouselEndingSection'

let posts: Array<Record<string, unknown>> = []
let view: { ending: string; line: string | null } | null
beforeEach(() => {
  posts = []
  view = { ending: 'product', line: null }
  global.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body))
      posts.push(body)
      return new Response(JSON.stringify({ carouselEnding: { ending: body.carousel_ending ?? view!.ending, line: body.carousel_ending_line ?? view!.line } }), { status: 200 })
    }
    return new Response(JSON.stringify({ brandKit: {}, carouselEnding: view }), { status: 200 })
  }) as unknown as typeof fetch
})

describe('CarouselEndingSection', () => {
  it('shows the brand\'s choice and saves another', async () => {
    render(<CarouselEndingSection workspaceId="ws-1" />)
    expect(await screen.findByRole('radio', { name: /On the product/ })).toBeChecked()
    fireEvent.click(screen.getByRole('radio', { name: /On the last point/ }))
    await waitFor(() => expect(posts).toEqual([{ carousel_ending: 'last_point' }]))
    await waitFor(() => expect(screen.getByRole('radio', { name: /On the last point/ })).toBeChecked())
    expect(screen.queryByLabelText(/short line/)).toBeNull()
  })

  it('saves the line under the name', async () => {
    render(<CarouselEndingSection workspaceId="ws-1" />)
    fireEvent.change(await screen.findByLabelText(/short line/), { target: { value: ' Baked fresh ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }))
    await waitFor(() => expect(posts).toEqual([{ carousel_ending_line: 'Baked fresh' }]))
  })

  it('a client reads it and cannot change it', async () => {
    render(<CarouselEndingSection workspaceId="ws-1" canEdit={false} />)
    expect(await screen.findByRole('radio', { name: /On the product/ })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Save line' })).toBeNull()
  })

  it('every choice is saved at once, in order, and the choices stay usable', async () => {
    render(<CarouselEndingSection workspaceId="ws-1" />)
    fireEvent.click(await screen.findByRole('radio', { name: /On the last point/ }))
    const follow = screen.getByRole('radio', { name: /On a follow card/ })
    expect(follow).toBeEnabled()
    fireEvent.click(follow)
    await waitFor(() => expect(posts).toEqual([{ carousel_ending: 'last_point' }, { carousel_ending: 'follow' }]))
    await waitFor(() => expect(follow).toBeChecked())
  })

  it('a failed load says so', async () => {
    global.fetch = vi.fn(async () => new Response('{}', { status: 500 })) as unknown as typeof fetch
    render(<CarouselEndingSection workspaceId="ws-1" />)
    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument()
  })

  it('a brand that is no product brand sees nothing', async () => {
    view = null
    const { container } = render(<CarouselEndingSection workspaceId="ws-1" />)
    await waitFor(() => expect(global.fetch).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })
})
