import { describe, expect, it, vi } from 'vitest'
import {
  isAllowlistEmailBlocked,
  isEmailAllowlistedForWorkspace,
  lookupAllowlistedWorkspaceIds,
} from '@/lib/workspace/allowlist-lookup'

const WS = 'workspace-nike'

function makeClient(opts: {
  exactIds?: Array<{ workspace_id: string }>
  exactAllowed?: boolean
  domainRows?: Array<{ workspace_id: string; email: string }>
  blocked?: boolean
  /** Exact emails on the block list (ENG-956). Used to prove a blocked source still shares. */
  blockedEmails?: string[]
  blockError?: { message: string; code?: string }
  exactError?: { message: string }
  domainError?: { message: string }
}) {
  const blockedEmails = new Set((opts.blockedEmails ?? []).map((email) => email.trim().toLowerCase()))
  const like = vi.fn().mockResolvedValue({ data: opts.domainRows ?? [], error: opts.domainError ?? null })
  const allowlistEq = vi.fn().mockReturnValue({ like })
  const allowlistSelect = vi.fn().mockReturnValue({ eq: allowlistEq, like })
  const blockEq = vi.fn((_column: string, value: string) => {
    const email = String(value).trim().toLowerCase()
    const blocked = opts.blocked === true || blockedEmails.has(email)
    return {
      maybeSingle: vi.fn().mockResolvedValue({
        data: opts.blockError ? null : blocked ? { email } : null,
        error: opts.blockError ?? null,
      }),
    }
  })
  const blockSelect = vi.fn().mockReturnValue({ eq: blockEq })
  return {
    rpc: vi.fn(async (name: string) => {
      if (name === 'get_allowlisted_workspaces') {
        return { data: opts.exactIds ?? [], error: opts.exactError ?? null }
      }
      if (name === 'is_workspace_allowlisted') {
        return { data: opts.exactAllowed === true, error: null }
      }
      return { data: null, error: null }
    }),
    from: vi.fn((table: string) => {
      if (table === 'external_workspace_allowlist_block') return { select: blockSelect }
      return { select: allowlistSelect }
    }),
  }
}

describe('lookupAllowlistedWorkspaceIds (ENG-954)', () => {
  it('starts the company lookup while the exact-email lookup is still pending', async () => {
    const client = makeClient({ domainRows: [{ workspace_id: WS, email: 'jane@nike.com' }] })
    let finishExact!: (value: { data: Array<{ workspace_id: string }>; error: null }) => void
    client.rpc.mockImplementationOnce(() => new Promise(resolve => { finishExact = resolve }))

    const lookup = lookupAllowlistedWorkspaceIds(client as never, 'xyz@nike.com')
    try {
      await vi.waitFor(() => expect(client.from).toHaveBeenCalledWith('external_workspace_allowlist'))
    } finally {
      finishExact({ data: [{ workspace_id: 'own' }], error: null })
      await expect(lookup).resolves.toEqual({
        ok: true,
        workspaceIds: ['own', WS],
        exactIds: ['own'],
        inheritedIds: [WS],
      })
    }
  })

  it('refuses access when the exact-email lookup fails even if company rows exist', async () => {
    const client = makeClient({
      domainRows: [{ workspace_id: WS, email: 'jane@nike.com' }],
      exactError: { message: 'exact lookup failed' },
    })
    await expect(lookupAllowlistedWorkspaceIds(client as never, 'xyz@nike.com'))
      .resolves.toEqual({ ok: false, error: 'exact lookup failed' })
  })

  it('refuses access when the company lookup fails even if exact-email rows exist', async () => {
    const client = makeClient({
      exactIds: [{ workspace_id: WS }],
      domainError: { message: 'company lookup failed' },
    })
    await expect(lookupAllowlistedWorkspaceIds(client as never, 'xyz@nike.com'))
      .resolves.toEqual({ ok: false, error: 'company lookup failed' })
  })

  it('returns the exact mapped workspaces', async () => {
    const client = makeClient({ exactIds: [{ workspace_id: WS }] })
    await expect(lookupAllowlistedWorkspaceIds(client as never, 'xyz@nike.com')).resolves.toEqual({
      ok: true,
      workspaceIds: [WS],
      exactIds: [WS],
      inheritedIds: [],
    })
  })

  it('adds workspaces mapped to another address on the same business domain', async () => {
    const client = makeClient({
      exactIds: [{ workspace_id: 'own' }],
      domainRows: [
        { workspace_id: 'own', email: 'xyz@nike.com' },
        { workspace_id: WS, email: 'jane@nike.com' },
      ],
    })
    await expect(lookupAllowlistedWorkspaceIds(client as never, 'xyz@nike.com')).resolves.toEqual({
      ok: true,
      workspaceIds: ['own', WS],
      exactIds: ['own'],
      inheritedIds: [WS],
    })
    expect(client.from).toHaveBeenCalledWith('external_workspace_allowlist')
  })

  it('treats a domain-table row for this same email as Yours even if the RPC returned nothing', async () => {
    const client = makeClient({
      exactIds: [],
      domainRows: [
        { workspace_id: 'own', email: 'anna@acme-review.test' },
        { workspace_id: WS, email: 'ben@acme-review.test' },
      ],
    })
    await expect(
      lookupAllowlistedWorkspaceIds(client as never, 'anna@acme-review.test'),
    ).resolves.toEqual({
      ok: true,
      workspaceIds: ['own', WS],
      exactIds: ['own'],
      inheritedIds: [WS],
    })
  })

  it('inherits a mapped client when this address has no exact row', async () => {
    const client = makeClient({
      exactIds: [],
      domainRows: [{ workspace_id: WS, email: 'xyz@nike.com' }],
    })
    await expect(lookupAllowlistedWorkspaceIds(client as never, 'jane@nike.com')).resolves.toEqual({
      ok: true,
      workspaceIds: [WS],
      exactIds: [],
      inheritedIds: [WS],
    })
  })

  it('does not query the allowlist table for a public inbox', async () => {
    const client = makeClient({
      exactIds: [],
      domainRows: [{ workspace_id: WS, email: 'taza@gmail.com' }],
    })
    await expect(lookupAllowlistedWorkspaceIds(client as never, 'other@gmail.com')).resolves.toEqual({
      ok: true,
      workspaceIds: [],
      exactIds: [],
      inheritedIds: [],
    })
    expect(client.from).not.toHaveBeenCalledWith('external_workspace_allowlist')
  })
})

describe('allowlist block list (ENG-956)', () => {
  it('treats a missing block table as not blocked', async () => {
    const client = makeClient({
      blockError: { message: 'Could not find the table', code: 'PGRST205' },
    })
    await expect(isAllowlistEmailBlocked(client as never, 'cara@acme-review.test')).resolves.toEqual({
      ok: true,
      blocked: false,
    })
  })

  it('hides inherited company clients from a blocked coworker', async () => {
    const client = makeClient({
      blocked: true,
      exactIds: [],
      domainRows: [{ workspace_id: WS, email: 'xyz@nike.com' }],
    })
    await expect(lookupAllowlistedWorkspaceIds(client as never, 'cara@acme-review.test')).resolves.toEqual({
      ok: true,
      workspaceIds: [],
      exactIds: [],
      inheritedIds: [],
    })
    expect(client.from).not.toHaveBeenCalledWith('external_workspace_allowlist')
    await expect(
      isEmailAllowlistedForWorkspace(client as never, 'cara@acme-review.test', WS),
    ).resolves.toEqual({ ok: true, allowed: false })
  })

  it('block wins over an exact allowlist row', async () => {
    const client = makeClient({
      blocked: true,
      exactAllowed: true,
      exactIds: [{ workspace_id: WS }],
    })
    await expect(lookupAllowlistedWorkspaceIds(client as never, 'anna@acme-review.test')).resolves.toEqual({
      ok: true,
      workspaceIds: [],
      exactIds: [],
      inheritedIds: [],
    })
    await expect(
      isEmailAllowlistedForWorkspace(client as never, 'anna@acme-review.test', WS),
    ).resolves.toEqual({ ok: true, allowed: false })
  })

  it("still shares a blocked person's mapped client with coworkers (ENG-956)", async () => {
    const client = makeClient({
      blockedEmails: ['anna@acme-review.test'],
      exactIds: [{ workspace_id: 'torchlight' }],
      exactAllowed: false,
      domainRows: [
        { workspace_id: 'preview-smoke', email: 'anna@acme-review.test' },
        { workspace_id: 'torchlight', email: 'ben@acme-review.test' },
      ],
    })
    await expect(
      lookupAllowlistedWorkspaceIds(client as never, 'ben@acme-review.test'),
    ).resolves.toEqual({
      ok: true,
      workspaceIds: ['torchlight', 'preview-smoke'],
      exactIds: ['torchlight'],
      inheritedIds: ['preview-smoke'],
    })
    await expect(
      isEmailAllowlistedForWorkspace(client as never, 'ben@acme-review.test', 'preview-smoke'),
    ).resolves.toEqual({ ok: true, allowed: true })
  })
})

describe('isEmailAllowlistedForWorkspace (ENG-954)', () => {
  it('allows a coworker when a peer on that domain is mapped to the workspace', async () => {
    const client = makeClient({
      exactAllowed: false,
      domainRows: [{ workspace_id: WS, email: 'xyz@nike.com' }],
    })
    await expect(
      isEmailAllowlistedForWorkspace(client as never, 'jane@nike.com', WS),
    ).resolves.toEqual({ ok: true, allowed: true })
  })

  it('refuses a second Gmail account even if the table would have returned a peer', async () => {
    const client = makeClient({
      exactAllowed: false,
      domainRows: [{ workspace_id: WS, email: 'taza@gmail.com' }],
    })
    await expect(
      isEmailAllowlistedForWorkspace(client as never, 'other@gmail.com', WS),
    ).resolves.toEqual({ ok: true, allowed: false })
    expect(client.from).not.toHaveBeenCalledWith('external_workspace_allowlist')
  })
})
