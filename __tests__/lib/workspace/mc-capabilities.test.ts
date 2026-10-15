import { describe, it, expect, vi } from 'vitest'
import {
  canReviewWorkspace,
  canUserGenerate,
  getMcCapabilities,
  type McCapabilities,
} from '@/lib/workspace/mc-capabilities'
import {
  assertCanGenerate,
  assertCanReview,
  forbidIfExternal,
  forbidIfLimited,
} from '@/lib/workspace/mc-capability-gates'

const USER = 'user-1'
const OWN = 'workspace-own'
const OTHER = 'workspace-other'

function makeClient(opts: {
  isStaff?: boolean
  email?: string | null
  /** Defaults to confirmed. `null` = the address was never confirmed. */
  emailConfirmedAt?: string | null
  allowlisted?: Array<{ workspace_id: string }>
  /** Rows returned from `external_workspace_allowlist` (ENG-954 domain share). */
  domainAllowlisted?: Array<{ workspace_id: string; email: string }>
  /** `client_workspaces.created_by` by workspace id (ENG-925 owner review). */
  owners?: Record<string, string>
  ownerLookupError?: boolean
  /** Which lookup fails (ENG-925 fail-closed tests). */
  failing?: 'is_staff' | 'get_allowlisted_workspaces' | 'getUserById'
  /** ENG-956 */
  blocked?: boolean
}) {
  return {
    from: vi.fn((table: string) => {
      let id = ''
      const q = {
        select: () => q,
        is: () => q,
        eq: (_column: string, value: string) => {
          id = value
          return q
        },
        like: async () => {
          if (table === 'external_workspace_allowlist') {
            return { data: opts.domainAllowlisted ?? [], error: null }
          }
          return { data: [], error: null }
        },
        maybeSingle: async () => {
          if (table === 'external_workspace_allowlist_block') {
            return { data: opts.blocked ? { email: opts.email } : null, error: null }
          }
          if (opts.ownerLookupError) return { data: null, error: { message: 'connection reset' } }
          const owner = table === 'client_workspaces' ? opts.owners?.[id] : undefined
          return { data: owner ? { created_by: owner } : null, error: null }
        },
      }
      return q
    }),
    rpc: vi.fn().mockImplementation((name: string) => {
      if (opts.failing === name) return Promise.resolve({ data: null, error: { message: 'connection reset' } })
      if (name === 'is_staff') return Promise.resolve({ data: opts.isStaff === true, error: null })
      if (name === 'get_allowlisted_workspaces') {
        return Promise.resolve({ data: opts.allowlisted ?? [], error: null })
      }
      return Promise.resolve({ data: null, error: null })
    }),
    auth: {
      admin: {
        getUserById: opts.failing === 'getUserById'
          ? vi.fn().mockResolvedValue({ data: { user: null }, error: { message: 'auth down' } })
          : vi.fn().mockResolvedValue({
          data: {
            user: opts.email
              ? {
                  email: opts.email,
                  email_confirmed_at:
                    opts.emailConfirmedAt === undefined ? '2026-09-01T00:00:00Z' : opts.emailConfirmedAt,
                }
              : null,
          },
          error: null,
        }),
      },
    },
  }
}

describe('canReviewWorkspace', () => {
  it('lets staff review any workspace', () => {
    const staff: McCapabilities = { kind: 'staff', workspaceIds: [] }
    expect(canReviewWorkspace(staff, OWN)).toBe(true)
    expect(canReviewWorkspace(staff, OTHER)).toBe(true)
  })

  it('lets an external review only allowlisted workspaces', () => {
    const external: McCapabilities = { kind: 'external', workspaceIds: [OWN] }
    expect(canReviewWorkspace(external, OWN)).toBe(true)
    expect(canReviewWorkspace(external, OTHER)).toBe(false)
  })

  it('lets nobody with no Mission Control access review', () => {
    const none: McCapabilities = { kind: 'none', workspaceIds: [] }
    expect(canReviewWorkspace(none, OWN)).toBe(false)
  })
})

describe('getMcCapabilities', () => {
  it('reuses a verified request user without repeating the admin identity lookup', async () => {
    const client = makeClient({
      isStaff: false,
      failing: 'getUserById',
      allowlisted: [{ workspace_id: OWN }],
    })
    await expect(getMcCapabilities(client as never, USER, {
      id: USER,
      email: 'client@example.com',
      email_confirmed_at: '2026-09-01T00:00:00Z',
    })).resolves.toEqual({ kind: 'external', workspaceIds: [OWN] })
    expect(client.auth.admin.getUserById).not.toHaveBeenCalled()
    expect(client.rpc).toHaveBeenCalledWith('is_staff', { uid: USER })
  })

  it('refuses a verified user whose id does not match the requested actor', async () => {
    const client = makeClient({ isStaff: true })
    await expect(getMcCapabilities(client as never, USER, {
      id: 'other-user',
      email: 'staff@example.com',
      email_confirmed_at: '2026-09-01T00:00:00Z',
    })).resolves.toEqual({ kind: 'unknown', workspaceIds: [] })
    expect(client.rpc).not.toHaveBeenCalled()
  })

  it('does not allowlist an unconfirmed verified user', async () => {
    const client = makeClient({ isStaff: false, allowlisted: [{ workspace_id: OWN }] })
    await expect(getMcCapabilities(client as never, USER, {
      id: USER,
      email: 'client@example.com',
      email_confirmed_at: undefined,
    })).resolves.toEqual({ kind: 'none', workspaceIds: [] })
    expect(client.auth.admin.getUserById).not.toHaveBeenCalled()
    expect(client.from).not.toHaveBeenCalled()
    expect(client.rpc).not.toHaveBeenCalledWith('get_allowlisted_workspaces', expect.anything())
  })

  it.each(['is_staff', 'get_allowlisted_workspaces'] as const)(
    'still refuses a failed %s check when the request identity is already verified',
    async (failing) => {
      const client = makeClient({ failing })
      await expect(getMcCapabilities(client as never, USER, {
        id: USER,
        email: 'client@example.com',
        email_confirmed_at: '2026-09-01T00:00:00Z',
      })).resolves.toEqual({ kind: 'unknown', workspaceIds: [] })
    },
  )

  it('returns staff without looking up the allowlist', async () => {
    const client = makeClient({ isStaff: true, email: 'staff@a47.ae' })
    await expect(getMcCapabilities(client as never, USER)).resolves.toEqual({
      kind: 'staff',
      workspaceIds: [],
    })
    expect(client.auth.admin.getUserById).not.toHaveBeenCalled()
  })

  it('returns external with allowlisted workspace ids', async () => {
    const client = makeClient({
      isStaff: false,
      email: ' Client@Example.com ',
      allowlisted: [{ workspace_id: OWN }],
    })
    await expect(getMcCapabilities(client as never, USER)).resolves.toEqual({
      kind: 'external',
      workspaceIds: [OWN],
    })
    expect(client.rpc).toHaveBeenCalledWith('get_allowlisted_workspaces', {
      p_email: 'client@example.com',
    })
  })

  it('lets a confirmed coworker on the same business domain inherit the mapped client (ENG-954)', async () => {
    const client = makeClient({
      isStaff: false,
      email: 'jane@nike.com',
      allowlisted: [],
      domainAllowlisted: [{ workspace_id: OWN, email: 'xyz@nike.com' }],
    })
    await expect(getMcCapabilities(client as never, USER)).resolves.toEqual({
      kind: 'external',
      workspaceIds: [OWN],
    })
  })

  it('does not let a second Gmail account inherit a Gmail allowlist row (ENG-954)', async () => {
    const client = makeClient({
      isStaff: false,
      email: 'other@gmail.com',
      allowlisted: [],
      domainAllowlisted: [{ workspace_id: OWN, email: 'taza@gmail.com' }],
    })
    await expect(getMcCapabilities(client as never, USER)).resolves.toEqual({
      kind: 'none',
      workspaceIds: [],
    })
  })

  it('treats a blocked coworker as none even when a peer is mapped (ENG-956)', async () => {
    const client = makeClient({
      isStaff: false,
      email: 'cara@acme-review.test',
      blocked: true,
      allowlisted: [],
      domainAllowlisted: [{ workspace_id: OWN, email: 'anna@acme-review.test' }],
    })
    await expect(getMcCapabilities(client as never, USER)).resolves.toEqual({
      kind: 'none',
      workspaceIds: [],
    })
  })
})

describe('getMcCapabilities — unconfirmed email (ENG-925)', () => {
  it('treats an allowlisted but unconfirmed email as a regular creator, not an external', async () => {
    const client = makeClient({
      isStaff: false,
      email: 'client@example.com',
      emailConfirmedAt: null,
      allowlisted: [{ workspace_id: OWN }],
    })
    await expect(getMcCapabilities(client as never, USER)).resolves.toEqual({ kind: 'none', workspaceIds: [] })
    expect(client.rpc).not.toHaveBeenCalledWith('get_allowlisted_workspaces', expect.anything())
    // …so it cannot review the client's workspace.
    const denied = await assertCanReview(client as never, USER, OWN)
    expect(denied?.status).toBe(403)
  })
})

describe('assertCanReview', () => {
  it('allows an external on their own workspace and forbids the rest', async () => {
    const client = makeClient({
      isStaff: false,
      email: 'client@example.com',
      allowlisted: [{ workspace_id: OWN }],
    })
    await expect(assertCanReview(client as never, USER, OWN)).resolves.toBeNull()
    const denied = await assertCanReview(client as never, USER, OTHER)
    expect(denied).toBeInstanceOf(Response)
    expect(denied?.status).toBe(403)
  })
})

describe('assertCanReview — who may approve or reject (ENG-925)', () => {
  it('lets a non-staff OWNER review their own workspace (read from the row)', async () => {
    const owner = makeClient({ isStaff: false, email: 'owner@example.com', owners: { [OWN]: USER } })
    await expect(assertCanReview(owner as never, USER, OWN)).resolves.toBeNull()
    expect(owner.from).toHaveBeenCalledWith('client_workspaces')
  })

  it('refuses a non-owner, non-allowlisted, non-staff user', async () => {
    const stranger = makeClient({ isStaff: false, email: 'someone@example.com', owners: { [OWN]: 'somebody-else' } })
    const denied = await assertCanReview(stranger as never, USER, OWN)
    expect(denied?.status).toBe(403)
  })

  it('refuses an external allowlisted for a DIFFERENT workspace', async () => {
    const external = makeClient({
      isStaff: false,
      email: 'client@example.com',
      allowlisted: [{ workspace_id: OTHER }],
      owners: { [OWN]: 'somebody-else' },
    })
    const denied = await assertCanReview(external as never, USER, OWN)
    expect(denied?.status).toBe(403)
  })

  it('lets a same-domain coworker review the inherited client (ENG-954)', async () => {
    const coworker = makeClient({
      isStaff: false,
      email: 'jane@nike.com',
      allowlisted: [],
      domainAllowlisted: [{ workspace_id: OWN, email: 'xyz@nike.com' }],
      owners: { [OWN]: 'somebody-else' },
    })
    await expect(assertCanReview(coworker as never, USER, OWN)).resolves.toBeNull()
    const denied = await assertCanReview(coworker as never, USER, OTHER)
    expect(denied?.status).toBe(403)
  })

  it('lets staff review a workspace they do not own', async () => {
    const staff = makeClient({ isStaff: true, email: 'staff@a47.ae', owners: { [OWN]: 'somebody-else' } })
    await expect(assertCanReview(staff as never, USER, OWN)).resolves.toBeNull()
  })

  it('answers 503 (never a pass) when the owner lookup fails', async () => {
    const client = makeClient({ isStaff: true, email: 'staff@a47.ae', ownerLookupError: true })
    const denied = await assertCanReview(client as never, USER, OWN)
    expect(denied?.status).toBe(503)
  })
})

describe('generation and setup gates', () => {
  const gates = [assertCanGenerate, forbidIfExternal, forbidIfLimited] as const

  it('blocks an allowlisted non-staff user and allows staff and regular creators', async () => {
    const external = makeClient({
      isStaff: false,
      email: 'client@example.com',
      allowlisted: [{ workspace_id: OWN }],
    })
    const regular = makeClient({
      isStaff: false,
      email: 'creator@example.com',
      allowlisted: [],
    })
    const staff = makeClient({ isStaff: true, email: 'staff@a47.ae' })

    await expect(canUserGenerate(external as never, USER)).resolves.toBe(false)
    await expect(canUserGenerate(regular as never, USER)).resolves.toBe(true)
    await expect(canUserGenerate(staff as never, USER)).resolves.toBe(true)

    for (const gate of gates) {
      const denied = await gate(external as never, USER)
      expect(denied).toBeInstanceOf(Response)
      expect(denied?.status).toBe(403)
      await expect(gate(regular as never, USER)).resolves.toBeNull()
      await expect(gate(staff as never, USER)).resolves.toBeNull()
    }
  })

  it('blocks a company-email coworker the same way as an exact allowlist user (ENG-954)', async () => {
    const coworker = makeClient({
      isStaff: false,
      email: 'jane@nike.com',
      allowlisted: [],
      domainAllowlisted: [{ workspace_id: OWN, email: 'xyz@nike.com' }],
      owners: { [OWN]: 'somebody-else' },
    })

    await expect(canUserGenerate(coworker as never, USER)).resolves.toBe(false)
    await expect(assertCanReview(coworker as never, USER, OWN)).resolves.toBeNull()
    for (const gate of gates) {
      const denied = await gate(coworker as never, USER)
      expect(denied).toBeInstanceOf(Response)
      expect(denied?.status).toBe(403)
    }
  })
})

describe('fail closed when the lookup errors (ENG-925)', () => {
  const failures = ['is_staff', 'getUserById', 'get_allowlisted_workspaces'] as const

  it.each(failures)('reports kind unknown (never none) when %s fails', async (failing) => {
    const client = makeClient({ isStaff: false, email: 'client@example.com', allowlisted: [{ workspace_id: OWN }], failing })
    await expect(getMcCapabilities(client as never, USER)).resolves.toEqual({ kind: 'unknown', workspaceIds: [] })
  })

  it.each(failures)('every mutation gate answers 503 (never a pass) when %s fails', async (failing) => {
    for (const gate of [assertCanGenerate, forbidIfExternal, forbidIfLimited]) {
      const client = makeClient({ isStaff: false, email: 'client@example.com', allowlisted: [{ workspace_id: OWN }], failing })
      const denied = await gate(client as never, USER)
      expect(denied?.status, gate.name).toBe(503)
      await expect(denied!.json()).resolves.toMatchObject({ error: 'access_check_unavailable' })
    }
    const client = makeClient({ isStaff: false, email: 'client@example.com', allowlisted: [{ workspace_id: OWN }], failing })
    await expect(canUserGenerate(client as never, USER)).resolves.toBe(false)
  })

  it('assertCanReview answers 503 when the role lookup fails for a non-owner', async () => {
    const client = makeClient({ isStaff: true, email: 'staff@a47.ae', failing: 'is_staff', owners: { [OWN]: 'somebody-else' } })
    const denied = await assertCanReview(client as never, USER, OWN)
    expect(denied?.status).toBe(503)
  })
})
