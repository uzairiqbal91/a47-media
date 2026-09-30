import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { a47SkillFile, MCP_PUBLIC_TOOLS } from '@/lib/mcp/public-tools'
import { ApiKeysTab, mcpSetup } from '../ApiKeysTab'
import type { StudioApiKeyPublic } from '@/lib/api-keys/types'

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const key = (overrides: Partial<StudioApiKeyPublic> = {}): StudioApiKeyPublic => ({
  id: 'key-1',
  name: 'Cursor on my laptop',
  prefix: 'a47_live_Xk2',
  scopes: ['images:*', 'videos:*', 'credits:read'],
  last_used_at: null,
  created_at: '2026-09-29T08:00:00.000Z',
  revoked_at: null,
  ...overrides,
})

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('ApiKeysTab', () => {
  it('shows the empty state and the MCP setup for the current host', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ keys: [] }))
    vi.stubGlobal('fetch', fetchMock)
    render(<ApiKeysTab />)

    expect(await screen.findByText(/No keys yet/)).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/api-keys')
    expect(screen.getByText(`${window.location.origin}/api/mcp`)).toBeInTheDocument()
    expect(screen.getByText(/claude mcp add --transport http a47/)).toBeInTheDocument()
  })

  it('creates a key, shows the secret once, and lists it', async () => {
    const created = key({ id: 'key-2', name: 'Studio' })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ keys: [] }))
      .mockResolvedValueOnce(response({ key: created, secret: 'a47_live_secret-value' }))
    vi.stubGlobal('fetch', fetchMock)
    render(<ApiKeysTab />)
    await screen.findByText(/No keys yet/)

    await userEvent.type(screen.getByLabelText('Key name'), '  Studio ')
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))

    expect(fetchMock).toHaveBeenLastCalledWith('/api/api-keys', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ name: 'Studio' }),
    }))
    expect(await screen.findByTestId('api-key-secret')).toHaveTextContent('a47_live_secret-value')
    expect(screen.getByRole('heading', { name: 'Copy your new key' })).toHaveFocus()
    expect(within(screen.getByRole('list', { name: 'API keys' })).getByText('Studio')).toBeInTheDocument()
    expect(screen.getByLabelText('Key name')).toHaveValue('')

    await userEvent.click(screen.getByRole('button', { name: 'I’ve saved it' }))
    expect(screen.queryByTestId('api-key-secret')).not.toBeInTheDocument()
  })

  it('asks before revoking, and Keep key cancels', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(response({ keys: [key()] }))
    vi.stubGlobal('fetch', fetchMock)
    render(<ApiKeysTab />)

    await userEvent.click(await screen.findByRole('button', { name: 'Revoke Cursor on my laptop' }))
    expect(screen.getByText(/stop working right away/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Keep key' })).toHaveFocus()

    await userEvent.click(screen.getByRole('button', { name: 'Keep key' }))
    expect(screen.queryByText(/stop working right away/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Revoke Cursor on my laptop' })).toHaveFocus()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('revokes a key and marks it revoked', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ keys: [key()] }))
      .mockResolvedValueOnce(response({ key: key({ revoked_at: '2026-09-30T09:00:00.000Z' }) }))
    vi.stubGlobal('fetch', fetchMock)
    render(<ApiKeysTab />)

    await userEvent.click(await screen.findByRole('button', { name: 'Revoke Cursor on my laptop' }))
    await userEvent.click(screen.getByRole('button', { name: 'Revoke key' }))

    expect(fetchMock).toHaveBeenLastCalledWith('/api/api-keys/key-1/revoke', { method: 'POST' })
    const list = screen.getByRole('list', { name: 'API keys' })
    expect(await within(list).findByText('Revoked')).toBeInTheDocument()
    expect(within(list).getByText(/Revoked Sep 30, 2026/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Revoke Cursor on my laptop' })).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Cursor on my laptop revoked.')
  })

  it('retries after the keys fail to load', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: 'Failed' }, 500))
      .mockResolvedValueOnce(response({ keys: [key()] }))
    vi.stubGlobal('fetch', fetchMock)
    render(<ApiKeysTab />)

    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t load your keys.')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Cursor on my laptop')).toBeInTheDocument()
  })

  it('switches the setup between Claude Code, Cursor and Codex', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ keys: [] })))
    render(<ApiKeysTab />)
    await screen.findByText(/No keys yet/)

    await userEvent.click(screen.getByRole('radio', { name: 'Codex' }))
    expect(screen.getByText(/bearer_token_env_var = "A47_API_KEY"/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: 'Cursor' }))
    expect(screen.getByText('Add this to ~/.cursor/mcp.json, then restart Cursor.')).toBeInTheDocument()
    expect(screen.getByText('~/.cursor/skills/a47-generate/SKILL.md')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download a47-generate skill' })).toBeInTheDocument()
    expect(screen.getByText('Download the A47 Generate skill')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy the Cursor setup' })).toBeInTheDocument()
  })
})

describe('mcpSetup', () => {
  const url = 'https://stg.a47media.com/api/mcp'

  it('reads the key from A47_API_KEY in every tool', () => {
    expect(mcpSetup('claude', url).code).toContain('--header "Authorization: Bearer $A47_API_KEY"')
    expect(JSON.parse(mcpSetup('cursor', url).code)).toEqual({
      mcpServers: { a47: { url, headers: { Authorization: 'Bearer ${env:A47_API_KEY}' } } },
    })
    expect(mcpSetup('codex', url).code).toBe(`[mcp_servers.a47]\nurl = "${url}"\nbearer_token_env_var = "A47_API_KEY"`)
  })
})

describe('a47 skill download', () => {
  it('names every live tool and a different folder per app', () => {
    const cursor = a47SkillFile('cursor')
    const claude = a47SkillFile('claude')
    const codex = a47SkillFile('codex')
    for (const tool of MCP_PUBLIC_TOOLS) {
      expect(cursor.body).toContain(tool.name)
    }
    expect(cursor.path).toBe('~/.cursor/skills/a47-generate/SKILL.md')
    expect(claude.path).toBe('~/.claude/skills/a47-generate/SKILL.md')
    expect(codex.path).toBe('~/.codex/skills/a47-generate/SKILL.md')
    expect(cursor.filename).toBe('SKILL.md')
    expect(cursor.body).toContain('name: a47-generate')
    expect(cursor.body).toContain('AskQuestion')
    expect(claude.body).toContain('AskUserQuestion')
    expect(codex.body).toContain('Codex has no choice card')
    expect(cursor.body).toContain('Start every requested job in the same turn')
    expect(cursor.body).toContain('Show each finished file as soon as that one is ready')
    expect(cursor.body).toContain('Check link')
  })
})
