import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addWorkspaceAllowlistEmails,
  listWorkspaceAllowlist,
  removeWorkspaceAllowlistEmail,
} from './allowlist-admin'

const WS = 'ws-1'
const STAFF = 'staff-1'

type Row = { email: string; created_at: string }

function makeClient(opts: {
  rows?: Row[]
  blocked?: string[]
  insertError?: { code?: string; message?: string } | null
  deleteError?: { message?: string } | null
}) {
  const rows = [...(opts.rows ?? [])]
  const blocked = new Set((opts.blocked ?? []).map((e) => e.trim().toLowerCase()))
  const inserts: Array<Record<string, unknown>> = []
  const deletes: Array<{ workspace_id?: string; email?: string }> = []

  const client = {
    inserts,
    deletes,
    from: vi.fn((table: string) => {
      if (table === 'external_workspace_allowlist_block') {
        return {
          select: () => ({
            eq: (_column: string, value: string) => ({
              maybeSingle: async () => ({
                data: blocked.has(String(value).trim().toLowerCase()) ? { email: value } : null,
                error: null,
              }),
            }),
          }),
        }
      }
      if (table !== 'external_workspace_allowlist') {
        throw new Error(`unexpected table ${table}`)
      }
      return {
        select: () => ({
          eq: () => ({
            order: async () => ({ data: rows, error: null }),
          }),
        }),
        insert: async (row: Record<string, unknown>) => {
          inserts.push(row)
          if (opts.insertError) return { error: opts.insertError }
          const email = String(row.email)
          if (!rows.some((existing) => existing.email === email)) {
            rows.push({ email, created_at: '2026-10-13T00:00:00Z' })
          }
          return { error: null }
        },
        delete: () => ({
          eq: (column: string, value: string) => {
            const filter: { workspace_id?: string; email?: string } = { [column]: value }
            return {
              eq: async (column2: string, value2: string) => {
                filter[column2 as 'workspace_id' | 'email'] = value2
                deletes.push(filter)
                if (opts.deleteError) return { error: opts.deleteError }
                const idx = rows.findIndex((r) => r.email === filter.email)
                if (idx >= 0) rows.splice(idx, 1)
                return { error: null }
              },
            }
          },
        }),
      }
    }),
  }
  return client
}

describe('allowlist-admin (ENG-1255)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('lists emails for this workspace', async () => {
    const client = makeClient({
      rows: [
        { email: 'b@client.com', created_at: '2026-10-01T00:00:00Z' },
        { email: 'a@client.com', created_at: '2026-10-02T00:00:00Z' },
      ],
    })
    await expect(listWorkspaceAllowlist(client as never, WS)).resolves.toEqual({
      ok: true,
      emails: [
        { email: 'b@client.com', createdAt: '2026-10-01T00:00:00Z' },
        { email: 'a@client.com', createdAt: '2026-10-02T00:00:00Z' },
      ],
    })
    expect(client.from).toHaveBeenCalledWith('external_workspace_allowlist')
  })

  it('adds one email, normalized lowercase trim', async () => {
    const client = makeClient({ rows: [] })
    const result = await addWorkspaceAllowlistEmails(client as never, WS, [' Jane@Client.COM '], STAFF)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.emails.map((e) => e.email)).toEqual(['jane@client.com'])
    expect(client.inserts).toEqual([
      { email: 'jane@client.com', workspace_id: WS, created_by: STAFF },
    ])
  })

  it('adds many emails in one call', async () => {
    const client = makeClient({ rows: [] })
    const result = await addWorkspaceAllowlistEmails(
      client as never,
      WS,
      ['one@client.com', 'two@client.com', 'one@client.com'],
      STAFF,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.emails.map((e) => e.email)).toEqual(['one@client.com', 'two@client.com'])
    expect(client.inserts).toHaveLength(2)
  })

  it('refuses a blocked email (ENG-956) and writes nothing', async () => {
    const client = makeClient({ rows: [], blocked: ['blocked@client.com'] })
    const result = await addWorkspaceAllowlistEmails(client as never, WS, ['blocked@client.com'], STAFF)
    expect(result).toEqual({
      ok: false,
      status: 400,
      error: 'blocked@client.com is blocked from Mission Control and cannot be allowlisted.',
    })
    expect(client.inserts).toHaveLength(0)
  })

  it('refuses an invalid address', async () => {
    const client = makeClient({ rows: [] })
    const result = await addWorkspaceAllowlistEmails(client as never, WS, ['not-an-email'], STAFF)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.status).toBe(400)
    expect(client.inserts).toHaveLength(0)
  })

  it('treats an already-allowlisted email as success', async () => {
    const client = makeClient({
      rows: [{ email: 'jane@client.com', created_at: '2026-10-01T00:00:00Z' }],
      insertError: { code: '23505', message: 'duplicate' },
    })
    const result = await addWorkspaceAllowlistEmails(client as never, WS, ['jane@client.com'], STAFF)
    expect(result.ok).toBe(true)
  })

  it('removes an email from this workspace', async () => {
    const client = makeClient({
      rows: [{ email: 'jane@client.com', created_at: '2026-10-01T00:00:00Z' }],
    })
    const result = await removeWorkspaceAllowlistEmail(client as never, WS, ' Jane@Client.COM ')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.emails).toEqual([])
    expect(client.deletes).toEqual([{ workspace_id: WS, email: 'jane@client.com' }])
  })
})
