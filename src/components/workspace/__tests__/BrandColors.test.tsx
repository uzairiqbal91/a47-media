import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BrandColors } from '../BrandColors'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const WS = 'workspace-1'

describe('BrandColors', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('shows detected evidence separately and persists only explicit manual roles', async () => {
    const calls: Array<{ method: string; body?: unknown }> = []
    global.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      calls.push({ method, body })
      if (method === 'POST') {
        return new Response(JSON.stringify({ brandKit: { color_overrides: body.color_overrides } }), { status: 200 })
      }
      return new Response(JSON.stringify({ brandKit: { color_overrides: { accent: '#ff00aa' } } }), { status: 200 })
    }) as unknown as typeof fetch

    render(<BrandColors workspaceId={WS} detectedPalette={['#050505', '#ffffff', '#00aa77']} />)
    await waitFor(() => expect(screen.getByLabelText('Accent')).toHaveValue('#ff00aa'))
    expect(screen.getAllByText('Detected').length).toBeGreaterThan(0)

    fireEvent.change(screen.getByLabelText('Background'), { target: { value: '#121212' } })
    fireEvent.click(screen.getByRole('button', { name: /save colours/i }))

    await waitFor(() => expect(calls.some((call) => call.method === 'POST')).toBe(true))
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
      color_overrides: { accent: '#ff00aa', background: '#121212' },
    })
  })

  it('reset sends null so detected values become authoritative again', async () => {
    const calls: Array<{ method: string; body?: unknown }> = []
    global.fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      calls.push({ method, body })
      if (method === 'POST') {
        return new Response(JSON.stringify({ brandKit: { color_overrides: {} } }), { status: 200 })
      }
      return new Response(JSON.stringify({ brandKit: { color_overrides: { text: '#eeeeee' } } }), { status: 200 })
    }) as unknown as typeof fetch

    render(<BrandColors workspaceId={WS} detectedPalette={['#050505', '#ffffff', '#00aa77']} />)
    await waitFor(() => expect(screen.getByRole('button', { name: /reset to detected/i })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: /reset to detected/i }))

    await waitFor(() => expect(calls.some((call) => call.method === 'POST')).toBe(true))
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({ color_overrides: null })
  })
})
