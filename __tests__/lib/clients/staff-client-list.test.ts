/**
 * `listStaffClientWorkspaces` — the cross-staff sidebar list, and the staff flag it returns.
 *
 * The flag exists because it CANNOT be inferred from the list. A staff member with no
 * Definitive-lens clients gets an empty list, and so does a non-staff user; a caller that read
 * "empty means not staff" would hide the Mission Control tab from exactly the staff member who has
 * not onboarded anyone yet. Before ENG-436 the shells asked the database that question a second time
 * rather than reading the answer this function already had.
 *
 * The `isStaff: true, workspaces: []` combination is therefore the load-bearing case here, not an
 * edge one.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn() }))

import { createServiceClient } from '@/lib/supabase/server'
import { listStaffClientWorkspaces } from '@/lib/clients/staff-client-list'

const USER = 'user-1'
const LENS_DEFINITIVE = 'lens-definitive'
const LENS_DRAFT = 'lens-draft'

interface Fixture {
  isStaff?: boolean | null
  staffError?: { message: string }
  workspaces?: Array<Record<string, unknown>>
  workspacesError?: { message: string }
  definitiveLensIds?: string[]
}

function makeService(fx: Fixture) {
  const build = (table: string) => {
    const b: Record<string, unknown> = {}
    const chain = () => b
    b.select = chain
    b.is = chain
    b.order = chain
    b.in = chain
    b.eq = chain
    b.then = (resolve: (v: unknown) => unknown) => {
      if (table === 'client_workspaces') {
        return Promise.resolve({
          data: fx.workspacesError ? null : fx.workspaces ?? [],
          error: fx.workspacesError ?? null,
        }).then(resolve)
      }
      // lens_versions — the Definitive gate.
      return Promise.resolve({
        data: (fx.definitiveLensIds ?? []).map((lens_id) => ({ lens_id })),
        error: null,
      }).then(resolve)
    }
    return b
  }

  return {
    from: (table: string) => build(table),
    rpc: vi.fn().mockResolvedValue({
      data: fx.isStaff === undefined ? true : fx.isStaff,
      error: fx.staffError ?? null,
    }),
  }
}

beforeEach(() => vi.clearAllMocks())

describe('listStaffClientWorkspaces', () => {
  it('returns isStaff true with the Definitive-lens clients', async () => {
    const service = makeService({
      workspaces: [
        { id: 'w-1', name: 'Live', slug: 'live', lens_id: LENS_DEFINITIVE },
        { id: 'w-2', name: 'Draft', slug: 'draft', lens_id: LENS_DRAFT },
        { id: 'w-3', name: 'No lens', slug: 'none', lens_id: null },
      ],
      definitiveLensIds: [LENS_DEFINITIVE],
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const result = await listStaffClientWorkspaces(USER)

    expect(result.isStaff).toBe(true)
    expect(result.workspaces.map((w) => w.id)).toEqual(['w-1'])
  })

  it('returns isStaff TRUE with an empty list for a staff member with no live clients', async () => {
    // The case the flag exists for. `workspaces.length === 0` is not "not staff", and a shell that
    // read it that way would hide Mission Control from the staff member who has onboarded nobody.
    const service = makeService({ workspaces: [], definitiveLensIds: [] })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const result = await listStaffClientWorkspaces(USER)

    expect(result).toEqual({ isStaff: true, workspaces: [] })
  })

  it('returns isStaff true when every client is still pre-Definitive', async () => {
    const service = makeService({
      workspaces: [{ id: 'w-2', name: 'Draft', slug: 'draft', lens_id: LENS_DRAFT }],
      definitiveLensIds: [],
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    expect(await listStaffClientWorkspaces(USER)).toEqual({ isStaff: true, workspaces: [] })
  })

  it('returns isStaff false for a non-staff caller, and no workspaces', async () => {
    const service = makeService({ isStaff: false })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    expect(await listStaffClientWorkspaces(USER)).toEqual({ isStaff: false, workspaces: [] })
  })

  it('fails CLOSED when the is_staff RPC errors', async () => {
    // An infra blip must not pin a staff-only tab for a stranger, and must not leak the client list.
    const service = makeService({ isStaff: null, staffError: { message: 'connection reset' } })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    expect(await listStaffClientWorkspaces(USER)).toEqual({ isStaff: false, workspaces: [] })
  })

  it('keeps isStaff true when the client query fails — staffness was already established', async () => {
    // Losing the list is not losing the answer to "are you staff". Downgrading the flag here would
    // strip the Mission Control tab off the shell because a sidebar query blipped.
    const service = makeService({ workspacesError: { message: 'timeout' } })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    expect(await listStaffClientWorkspaces(USER)).toEqual({ isStaff: true, workspaces: [] })
  })

  it('asks the is_staff question exactly once', async () => {
    const service = makeService({ workspaces: [], definitiveLensIds: [] })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    await listStaffClientWorkspaces(USER)

    expect(service.rpc).toHaveBeenCalledTimes(1)
    expect(service.rpc).toHaveBeenCalledWith('is_staff', { uid: USER })
  })
})
