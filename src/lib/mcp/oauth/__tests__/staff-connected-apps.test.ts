/**
 * @vitest-environment node
 *
 * ENG-2103 — Mission Control › Connected apps: staff can list and disconnect ANOTHER person's MCP
 * apps; signed-out and non-staff callers are refused before any service read; after a staff
 * disconnect that app's refresh token is refused by the token endpoint, and the person's other apps
 * keep working.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
  createClient: vi.fn(),
}))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { sha256Hex } from '@/lib/mcp/oauth/crypto'
import { mcpResourceUrl } from '@/lib/mcp/oauth/metadata'
import { POST as tokenPost } from '@/app/oauth/mcp/token/route'
import { GET as staffListGet } from '@/app/api/mission-control/connected-apps/route'
import { DELETE as staffDisconnect } from '@/app/api/mission-control/connected-apps/[publisherId]/[clientId]/route'

const STAFF_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_PERSON = '22222222-2222-4222-8222-222222222222'
const PERSON_ID = '33333333-3333-4333-8333-333333333333'
const PERSON_EMAIL = 'person@example.com'
const CLAUDE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CURSOR = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const ORIGIN = 'https://stg.a47media.com'
const SECRET = 'mcp-oauth-test-secret-mcp-oauth-test-secret'

type Row = Record<string, unknown>
type Filter = (row: Row) => boolean

/** A small in-memory Supabase: `eq`/`is`/`gt`/`in`/`or` filter real rows, `update` changes them. */
function memoryDb(tables: Record<string, Row[]>) {
  const serviceReads: string[] = []
  const from = (table: string) => {
    serviceReads.push(table)
    const rows = (tables[table] ??= [])
    const filters: Filter[] = []
    let op: { kind: 'select' } | { kind: 'update'; patch: Row } | { kind: 'insert'; row: Row } = { kind: 'select' }
    const run = () => {
      if (op.kind === 'insert') {
        rows.push({ ...op.row })
        return [op.row]
      }
      const hits = rows.filter((row) => filters.every((keep) => keep(row)))
      if (op.kind === 'update') for (const row of hits) Object.assign(row, op.patch)
      return hits.map((row) => ({ ...row }))
    }
    const chain: Record<string, unknown> = {
      select: () => chain,
      update: (patch: Row) => { op = { kind: 'update', patch }; return chain },
      insert: (row: Row) => { op = { kind: 'insert', row }; return chain },
      eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return chain },
      is: (column: string, value: unknown) => { filters.push((row) => (row[column] ?? null) === value); return chain },
      gt: (column: string, value: string) => { filters.push((row) => String(row[column]) > value); return chain },
      in: (column: string, values: unknown[]) => { filters.push((row) => values.includes(row[column])); return chain },
      or: (expression: string) => {
        const parts = expression.split(',').map((part) => part.split('.eq.'))
        filters.push((row) => parts.some(([column, value]) => row[column] === value))
        return chain
      },
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve({ data: run(), error: null }).then(resolve, reject),
    }
    return chain
  }
  const rpc = async (name: string, args: { p_emails?: string[] }) => {
    serviceReads.push(`rpc:${name}`)
    if (name !== 'ops_alert_recipient_ids') return { data: null, error: { message: 'unexpected rpc' } }
    const wanted = (args.p_emails ?? []).map((email) => email.toLowerCase())
    return { data: wanted.includes(PERSON_EMAIL) ? [{ id: PERSON_ID, email: PERSON_EMAIL }] : [], error: null }
  }
  vi.mocked(createServiceClient).mockImplementation(async () => ({ from, rpc }) as never)
  return { tables, serviceReads }
}

function seed() {
  const future = '2099-01-01T00:00:00Z'
  return memoryDb({
    mcp_oauth_clients: [
      { client_id: CLAUDE, client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'none', client_secret_hash: null, revoked_at: null },
      { client_id: CURSOR, client_name: 'Cursor', redirect_uris: ['cursor://anysphere.cursor-mcp/oauth/callback'], token_endpoint_auth_method: 'none', client_secret_hash: null, revoked_at: null },
    ],
    mcp_oauth_refresh_tokens: [
      { id: 'tok-claude', token_hash: sha256Hex('claude-refresh'), client_id: CLAUDE, publisher_id: PERSON_ID, scopes: ['media:read'], resource: mcpResourceUrl(ORIGIN), created_at: '2026-11-20T00:00:00Z', expires_at: future, revoked_at: null, family_id: 'fam-claude' },
      { id: 'tok-cursor', token_hash: sha256Hex('cursor-refresh'), client_id: CURSOR, publisher_id: PERSON_ID, scopes: ['media:read'], resource: mcpResourceUrl(ORIGIN), created_at: '2026-11-21T00:00:00Z', expires_at: future, revoked_at: null, family_id: 'fam-cursor' },
      // Somebody else on the same app: a staff disconnect for PERSON_ID must never touch it.
      { id: 'tok-other', token_hash: sha256Hex('other-refresh'), client_id: CLAUDE, publisher_id: OTHER_PERSON, scopes: ['media:read'], resource: mcpResourceUrl(ORIGIN), created_at: '2026-11-22T00:00:00Z', expires_at: future, revoked_at: null, family_id: 'fam-other' },
    ],
  })
}

/** The session client: who is signed in, and what `is_staff` answers for them. */
function signedIn(userId: string | null, isStaff: boolean | 'error' = false) {
  const staffRpc = vi.fn(async () => (isStaff === 'error' ? { data: null, error: { message: 'down' } } : { data: isStaff, error: null }))
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null } }) },
    rpc: staffRpc,
  } as never)
  return staffRpc
}

const listRequest = (email = PERSON_EMAIL) => new Request(`${ORIGIN}/api/mission-control/connected-apps?email=${encodeURIComponent(email)}`)
const disconnect = (publisherId: string, clientId: string) =>
  staffDisconnect(new Request(`${ORIGIN}/x`, { method: 'DELETE' }), { params: Promise.resolve({ publisherId, clientId }) })

function refresh(clientId: string, refreshToken: string) {
  return tokenPost(new Request(`${ORIGIN}/oauth/mcp/token`, {
    method: 'POST',
    headers: { host: 'stg.a47media.com', 'x-forwarded-proto': 'https', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId }),
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.MCP_OAUTH_SIGNING_SECRET = SECRET
})
afterEach(() => {
  delete process.env.MCP_OAUTH_SIGNING_SECRET
})

describe('Mission Control › Connected apps (staff)', () => {
  it('staff see another person\'s apps by email, named by return address like their own Settings list', async () => {
    const staffRpc = signedIn(STAFF_ID, true)
    seed()
    const res = await staffListGet(listRequest('  Person@Example.com '))
    expect(res.status).toBe(200)
    expect(staffRpc).toHaveBeenCalledWith('is_staff', { uid: STAFF_ID })
    const body = await res.json()
    expect(body.person).toEqual({ id: PERSON_ID, email: PERSON_EMAIL })
    expect(body.apps.map((app: { clientId: string; label: string }) => [app.clientId, app.label])).toEqual([
      [CURSOR, 'Cursor'],
      [CLAUDE, 'Claude'],
    ])
  })

  it('answers 404 for an email nobody uses and 400 for one that is not an email', async () => {
    signedIn(STAFF_ID, true)
    seed()
    expect((await staffListGet(listRequest('nobody@example.com'))).status).toBe(404)
    expect((await staffListGet(listRequest('not-an-email'))).status).toBe(400)
  })

  it('staff disconnect ends that app\'s refresh, and leaves the person\'s other apps and other people alone', async () => {
    signedIn(STAFF_ID, true)
    const { tables } = seed()

    const res = await disconnect(PERSON_ID, CLAUDE)
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ disconnected: true, revoked: 1 })

    const byId = (id: string) => tables.mcp_oauth_refresh_tokens.find((row) => row.id === id)!
    expect(byId('tok-claude').revoked_at).toEqual(expect.any(String))
    expect(byId('tok-cursor').revoked_at).toBeNull()
    expect(byId('tok-other').revoked_at).toBeNull()

    // The disconnected app's next refresh is refused.
    const refused = await refresh(CLAUDE, 'claude-refresh')
    expect(refused.status).toBe(400)
    await expect(refused.json()).resolves.toMatchObject({ error: 'invalid_grant' })

    // The person's other app still refreshes.
    const stillWorks = await refresh(CURSOR, 'cursor-refresh')
    expect(stillWorks.status).toBe(200)

    // A second press finds nothing live: 404, which the page treats as already gone.
    expect((await disconnect(PERSON_ID, CLAUDE)).status).toBe(404)
  })

  it('rejects ids that are not UUIDs without touching the database', async () => {
    signedIn(STAFF_ID, true)
    const { serviceReads } = seed()
    expect((await disconnect('not-an-id', CLAUDE)).status).toBe(404)
    expect((await disconnect(PERSON_ID, 'not-an-id')).status).toBe(404)
    expect(serviceReads).toEqual([])
  })

  it.each([
    ['signed out', null, false, 401],
    ['not staff', OTHER_PERSON, false, 403],
    ['staff check failed', OTHER_PERSON, 'error', 403],
  ] as const)('%s: refused before any service read, and nothing is revoked', async (_case, userId, isStaff, status) => {
    signedIn(userId, isStaff)
    const { tables, serviceReads } = seed()
    expect((await staffListGet(listRequest())).status).toBe(status)
    expect((await disconnect(PERSON_ID, CLAUDE)).status).toBe(status)
    expect(serviceReads).toEqual([])
    expect(tables.mcp_oauth_refresh_tokens.every((row) => row.revoked_at === null)).toBe(true)
  })
})
