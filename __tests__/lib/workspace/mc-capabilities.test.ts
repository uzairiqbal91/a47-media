import { describe, it, expect, vi } from 'vitest'
import {
  assertCanReview,
  canReviewWorkspace,
  getMcCapabilities,
  type McCapabilities,
} from '@/lib/workspace/mc-capabilities'

const USER = 'user-1'
const OWN = 'workspace-own'
const OTHER = 'workspace-other'

function makeClient(opts: {
  isStaff?: boolean
  email?: string | null
  allowlisted?: Array<{ workspace_id: string }>
}) {
  return {
    rpc: vi.fn().mockImplementation((name: string) => {
      if (name === 'is_staff') return Promise.resolve({ data: opts.isStaff === true, error: null })
      if (name === 'get_allowlisted_workspaces') {
        return Promise.resolve({ data: opts.allowlisted ?? [], error: null })
      }
      return Promise.resolve({ data: null, error: null })
    }),
    auth: {
      admin: {
        getUserById: vi.fn().mockResolvedValue({
          data: { user: opts.email ? { email: opts.email } : null },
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
})

describe('assertCanReview', () => {
  it('allows an external on their own workspace and forbids the rest', async () => {
    const client = makeClient({
      isStaff: false,
      email: 'client@example.com',
      allowlisted: [{ workspace_id: OWN }],
    })
    await expect(assertCanReview(client as never, USER, OWN)).resolves.toBeUndefined()
    await expect(assertCanReview(client as never, USER, OTHER)).rejects.toBeInstanceOf(Response)
  })
})
