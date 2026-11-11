/**
 * ENG-1666 — a piece Today still has booked is asked about before it posts by hand: "Post now anyway"
 * sends it once confirmed, and a story with a video carousel chosen offers no way past.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { UnifiedPostModal } from '../UnifiedPostModal'

vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }))

const BOOKED = 'This is booked to post from Today at 1:45 pm. Post it now instead? The slot will then not post it again.'
const fetchMock = vi.fn()

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

function renderModal() {
  return render(
    <UnifiedPostModal
      open
      onOpenChange={() => undefined}
      contentOutputId="reel-1"
      platform="instagram"
      postType="reel"
      defaultText="Lost in Dubai Mall."
      photoCredits={[]}
      workspaceId="ws-1"
    />,
  )
}

function sentBody(call: number): Record<string, unknown> {
  const args = fetchMock.mock.calls[call] as unknown as [string, RequestInit]
  return JSON.parse(String(args[1].body))
}

describe('UnifiedPostModal — booked on Today (ENG-1666)', () => {
  it('asks first, and "Post now anyway" sends it with the confirmation', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: BOOKED, code: 'scheduled_in_plan', canPostNow: true }), { status: 409 }))
      .mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }))
    renderModal()

    fireEvent.click(screen.getByRole('button', { name: 'Post to Instagram' }))
    await screen.findByText(BOOKED)
    expect(screen.getByText('Booked on Today')).toBeTruthy()
    expect(sentBody(0).postNow).toBeUndefined()

    fireEvent.click(screen.getByRole('button', { name: 'Post now anyway' }))
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2))
    expect(sentBody(1).postNow).toBe(true)
  })

  it('shows Posted and the link once the server has the webhook result', async () => {
    const link = 'https://www.instagram.com/p/Dfl5xQxkXX_/'
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        socialPosts: [{ platform: 'instagram', status: 'completed', url: link }],
      }), { status: 200 }))
    renderModal()

    fireEvent.click(screen.getByRole('button', { name: 'Post to Instagram' }))

    expect(await screen.findByText('Posted to Instagram!')).toBeTruthy()
    const view = screen.getByRole('link', { name: 'View on Instagram →' })
    expect(view.getAttribute('href')).toBe(link)
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe('/api/content-feed/reel-1/detail')
  })

  it('offers no way past when the story has a video carousel chosen', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'never both', code: 'scheduled_in_plan', canPostNow: false }), { status: 409 }))
    renderModal()

    fireEvent.click(screen.getByRole('button', { name: 'Post to Instagram' }))
    await screen.findByText('never both')
    expect(screen.queryByRole('button', { name: 'Post now anyway' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })
})
