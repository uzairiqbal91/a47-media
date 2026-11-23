import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { cursorInstallHref, claudeConnectorHref, grokBotAuthorizationHeader } from '@/lib/mcp/connect'
import { a47SkillFile, MCP_PUBLIC_TOOLS } from '@/lib/mcp/public-tools'
// ENG-1986: Connected apps has its own fetch and its own tests (ConnectedApps.test.tsx).
vi.mock('../ConnectedApps', () => ({ ConnectedApps: () => null }))
import { ApiKeysTab } from '../ApiKeysTab'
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
    // ENG-2304: the same key works on the A47 Media API.
    expect(screen.getByRole('link', { name: 'A47 Media API' })).toHaveAttribute('href', '/developers#api')
    expect(screen.getByRole('button', { name: 'Claude' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Cursor' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Codex' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Grok Bot' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Cursor' }))
    expect(screen.getByRole('button', { name: 'Add to Cursor' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Copy mcp.json' })).toBeInTheDocument()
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
    for (const label of ['Claude', 'Cursor', 'Codex', 'Grok Bot']) {
      expect(screen.getByRole('button', { name: `Set up ${label}` })).toBeInTheDocument()
    }
    expect(screen.queryByRole('link', { name: 'Add to Cursor' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Set up Cursor' }))
    expect(screen.getByRole('button', { name: 'Cursor' })).toHaveAttribute('aria-pressed', 'true')
    const expectedHref = cursorInstallHref(`${window.location.origin}/api/mcp`, 'a47_live_secret-value')
    expect(screen.getByRole('link', { name: 'Add to Cursor' })).toHaveAttribute('href', expectedHref)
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
    expect(await screen.findByText(/No active keys/)).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'API keys' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Revoke Cursor on my laptop' })).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Cursor on my laptop revoked.')

    await userEvent.click(screen.getByRole('button', { name: /Revoked keys \(1\)/ }))
    const revokedList = screen.getByRole('list', { name: 'Revoked API keys' })
    expect(within(revokedList).getByText('Revoked')).toBeInTheDocument()
    expect(within(revokedList).getByText(/Revoked Sep 30, 2026/)).toBeInTheDocument()
  })

  it('keeps revoked keys collapsed until opened', async () => {
    const revoked = key({ id: 'key-old', name: 'Old laptop', revoked_at: '2026-09-30T09:00:00.000Z' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response({ keys: [key(), revoked] })))
    render(<ApiKeysTab />)

    const active = await screen.findByRole('list', { name: 'API keys' })
    expect(within(active).getByText('Cursor on my laptop')).toBeInTheDocument()
    expect(screen.queryByText('Old laptop')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /Revoked keys \(1\)/ }))
    expect(within(screen.getByRole('list', { name: 'Revoked API keys' })).getByText('Old laptop')).toBeInTheDocument()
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

  it('switches the setup between Claude, Cursor and Codex', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ keys: [] })))
    render(<ApiKeysTab />)
    await screen.findByText(/No keys yet/)
    const serverUrl = `${window.location.origin}/api/mcp`

    await userEvent.click(screen.getByRole('button', { name: 'Codex' }))
    expect(screen.getByText(/codex mcp add a47 --url/)).toBeInTheDocument()
    expect(screen.getByText(/bearer_token_env_var = "A47_API_KEY"/)).toBeInTheDocument()
    expect(screen.getByText(/ChatGPT desktop/)).toBeInTheDocument()
    expect(screen.getByText('~/.codex/skills/a47-generate/SKILL.md')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Claude' }))
    expect(screen.getByRole('link', { name: 'Open in Claude' })).toHaveAttribute('href', claudeConnectorHref(serverUrl))
    expect(screen.getByText(/will open A47 and ask you to sign in/)).toBeInTheDocument()
    expect(screen.getByText(/Anthropic’s cloud/)).toBeInTheDocument()
    expect(screen.getByText(/claude mcp add --transport http a47/)).toBeInTheDocument()
    expect(screen.getByText('~/.claude/skills/a47-generate/SKILL.md')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Cursor' }))
    expect(screen.getByText(/Paste this into ~\/.cursor\/mcp.json/)).toBeInTheDocument()
    expect(screen.getByText('~/.cursor/skills/a47-generate/SKILL.md')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download a47-generate skill' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy mcp.json' })).toBeInTheDocument()
    expect(screen.getByText(`${window.location.origin}/llms.txt`)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Grok Bot' }))
    expect(screen.getByRole('button', { name: 'Grok Bot' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/add a custom connector/)).toBeInTheDocument()
    expect(screen.getByText(/Production is https:\/\/a47media\.com\/api\/mcp/)).toBeInTheDocument()
    expect(screen.getByText(/Staging is https:\/\/stg\.a47media\.com\/api\/mcp/)).toBeInTheDocument()
    expect(screen.getByText(grokBotAuthorizationHeader(null))).toBeInTheDocument()
    expect(screen.getAllByText(serverUrl).length).toBeGreaterThan(0)
    expect(screen.queryByRole('link', { name: /Grok Bot/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Download a47-generate skill' })).not.toBeInTheDocument()
    expect(screen.queryByText('a47_live_secret-value')).not.toBeInTheDocument()
  })

  it('puts the minted key in the Grok Bot header only while that key is on screen', async () => {
    const created = key({ id: 'key-2', name: 'Grok Bot laptop' })
    const secret = 'a47_live_secret-value'
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(response({ keys: [] }))
      .mockResolvedValueOnce(response({ key: created, secret })))
    render(<ApiKeysTab />)
    await screen.findByText(/No keys yet/)

    await userEvent.click(screen.getByRole('button', { name: 'Grok Bot' }))
    expect(screen.getByText(grokBotAuthorizationHeader(null))).toBeInTheDocument()
    expect(screen.queryByText(grokBotAuthorizationHeader(secret))).not.toBeInTheDocument()

    await userEvent.type(screen.getByLabelText('Key name'), 'Grok Bot laptop')
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
    expect(await screen.findByTestId('api-key-secret')).toHaveTextContent(secret)
    expect(screen.getByText(grokBotAuthorizationHeader(secret))).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'I’ve saved it' }))
    expect(screen.queryByTestId('api-key-secret')).not.toBeInTheDocument()
    expect(screen.queryByText(grokBotAuthorizationHeader(secret))).not.toBeInTheDocument()
    expect(screen.getByText(grokBotAuthorizationHeader(null))).toBeInTheDocument()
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
    expect(cursor.body).toContain('Leave `workspace_id` out when this account has one brand.')
    expect(cursor.body).toContain('A plain request just starts')
    expect(claude.body).toContain('pick_reference')
    expect(codex.body).toContain('call `save_chat_photo` on that same turn')
    expect(cursor.body).toContain('Start every requested job in the same turn')
    expect(cursor.body).toContain('Show each finished file as soon as that one is ready')
    expect(cursor.body).toContain('Check link')
  })
})
