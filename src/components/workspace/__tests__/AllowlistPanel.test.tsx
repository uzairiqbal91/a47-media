import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AllowlistPanel } from '@/components/workspace/AllowlistPanel'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

const WS = 'ws-1'
const ENDPOINT = `/api/clients/${WS}/allowlist`

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('AllowlistPanel (ENG-1255)', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    toast.success.mockReset()
    toast.error.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows the empty state, then adds a typed email that is not in the database yet', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url === ENDPOINT && method === 'GET') {
        return jsonResponse({ emails: [] })
      }
      if (url.includes('?q=') && method === 'GET') {
        return jsonResponse({ accounts: [] })
      }
      if (method === 'POST') {
        const body = JSON.parse(String(init?.body)) as { email?: string }
        expect(body.email).toBe('new.reviewer@client.com')
        return jsonResponse({
          emails: [{ email: 'new.reviewer@client.com', createdAt: '2026-10-13T00:00:00Z' }],
        })
      }
      throw new Error(`unexpected ${method} ${url}`)
    })

    render(<AllowlistPanel workspaceId={WS} />)

    expect(await screen.findByText('No one allowlisted except staff (who always bypass).')).toBeInTheDocument()
    expect(screen.getByText('Who can review')).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText('Find an account, or type a full email'), 'new.reviewer@client.com')
    const add = await screen.findByRole('button', { name: 'Allow this email' })
    await userEvent.click(add)

    await waitFor(() => {
      expect(
        screen.getByRole('list', { name: 'Allowlisted emails' }),
      ).toHaveTextContent('new.reviewer@client.com')
    })
    expect(screen.queryByText('No one allowlisted except staff (who always bypass).')).toBeNull()
  })

  it('adds a matching database account and can add a second email', async () => {
    let emails: Array<{ email: string; createdAt: string | null }> = []
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url === ENDPOINT && method === 'GET') return jsonResponse({ emails })
      if (url.includes('?q=jane') && method === 'GET') {
        return jsonResponse({
          accounts: [
            { publisherId: 'p-1', email: 'jane@client.com', displayName: 'Jane', isStaff: false },
            { publisherId: 'p-2', email: 'janet@client.com', displayName: 'Janet', isStaff: false },
          ],
        })
      }
      if (method === 'POST') {
        const body = JSON.parse(String(init?.body)) as { email?: string; emails?: string[] }
        const added = body.emails ?? (body.email ? [body.email] : [])
        for (const email of added) {
          if (!emails.some((row) => row.email === email)) {
            emails = [...emails, { email, createdAt: '2026-10-13T00:00:00Z' }]
          }
        }
        return jsonResponse({ emails })
      }
      throw new Error(`unexpected ${method} ${url}`)
    })

    render(<AllowlistPanel workspaceId={WS} />)
    await screen.findByText('No one allowlisted except staff (who always bypass).')

    await userEvent.type(screen.getByLabelText('Find an account, or type a full email'), 'jane')
    const buttons = await screen.findAllByRole('button', { name: 'Allow this email' })
    expect(buttons).toHaveLength(2)
    await userEvent.click(buttons[0])
    const selected = await screen.findByRole('list', { name: 'Allowlisted emails' })
    expect(selected).toHaveTextContent('jane@client.com')
    await userEvent.click(screen.getByRole('button', { name: 'Allow this email' }))
    await waitFor(() => {
      expect(screen.getByRole('list', { name: 'Allowlisted emails' })).toHaveTextContent(
        'janet@client.com',
      )
    })
  })

  it('removes an allowlisted email', async () => {
    let emails = [{ email: 'jane@client.com', createdAt: '2026-10-01T00:00:00Z' }]
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url === ENDPOINT && method === 'GET') return jsonResponse({ emails })
      if (method === 'DELETE') {
        expect(url).toContain('email=jane%40client.com')
        emails = []
        return jsonResponse({ emails })
      }
      throw new Error(`unexpected ${method} ${url}`)
    })

    render(<AllowlistPanel workspaceId={WS} />)
    expect(
      await screen.findByRole('list', { name: 'Allowlisted emails' }),
    ).toHaveTextContent('jane@client.com')
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText('No one allowlisted except staff (who always bypass).')).toBeInTheDocument()
  })

  it('shows a blocked-email error from the server', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url === ENDPOINT && method === 'GET') return jsonResponse({ emails: [] })
      if (url.includes('?q=') && method === 'GET') return jsonResponse({ accounts: [] })
      if (method === 'POST') {
        return jsonResponse(
          { error: 'blocked@client.com is blocked from Mission Control and cannot be allowlisted.' },
          400,
        )
      }
      throw new Error(`unexpected ${method} ${url}`)
    })

    render(<AllowlistPanel workspaceId={WS} />)
    await screen.findByText('No one allowlisted except staff (who always bypass).')
    await userEvent.type(screen.getByLabelText('Find an account, or type a full email'), 'blocked@client.com')
    await userEvent.click(await screen.findByRole('button', { name: 'Allow this email' }))
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        'blocked@client.com is blocked from Mission Control and cannot be allowlisted.',
      )
    })
  })
})
