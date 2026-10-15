/**
 * ENG-1332 — the watermark is one switch. A brand's saved text and colours still apply, so a toggle
 * must send them back unchanged (a jsonb write replaces the whole object).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { WatermarkSection } from '@/components/workspace/brand/WatermarkSection'

const STORED = { enabled: true, text: 'torchlight.news', barColor: '#112233', textColor: '#ffffff', barOpacity: 0.6 }

let posts: Array<Record<string, unknown>> = []

beforeEach(() => {
  posts = []
  global.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body))
      posts.push(body)
      return new Response(JSON.stringify({ brandKit: { watermark: body.watermark } }), { status: 200 })
    }
    return new Response(JSON.stringify({ brandKit: { watermark: STORED } }), { status: 200 })
  }) as unknown as typeof fetch
})

describe('WatermarkSection', () => {
  it('turns the bar off and keeps the saved text and colours', async () => {
    render(<WatermarkSection workspaceId="ws-1" />)
    const toggle = await screen.findByRole('switch')
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'))
    expect(screen.getByText(/Reads "torchlight.news"/)).toBeInTheDocument()
    fireEvent.click(toggle)
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({ watermark: { ...STORED, enabled: false } })
    await waitFor(() => expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false'))
  })

  it('a failed read disables the switch, so the defaults never overwrite the saved setting', async () => {
    global.fetch = vi.fn(async () => new Response('{}', { status: 500 })) as unknown as typeof fetch
    render(<WatermarkSection workspaceId="ws-1" />)
    expect(await screen.findByText(/could not be read/)).toBeInTheDocument()
    expect(screen.getByRole('switch')).toBeDisabled()
  })

  it('ENG-1332 — tells a client On or Off instead of showing a switch', async () => {
    render(<WatermarkSection workspaceId="ws-1" canEdit={false} />)
    expect(await screen.findByText('On')).toBeInTheDocument()
    expect(screen.queryByRole('switch')).toBeNull()
  })
})
