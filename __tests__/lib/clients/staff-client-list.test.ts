/**
 * `listStaffClientWorkspaces` — the cross-staff sidebar list, and the staff flag it returns.
 *
 * ─── The gate is GO-LIVE, not the Definitive lens (ENG-477) ───
 *
 * Those were the same fact until the voice guide started being settled on onboarding screen 4,
 * three screens before the client goes live. The sidebar then listed clients nobody had launched —
 * Andre, fifth run-through: *"it should not feature on the sidebar until the go-live button on the
 * last screen has been clicked."*
 *
 * So the fixtures below carry `onboarding_status`, and a workspace with a Definitive lens that has
 * NOT gone live is the case that would have passed under the old gate and must fail under this one.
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

/** A workspace row as the query returns it. `onboarding_status` is what the gate reads. */
function ws(overrides: Record<string, unknown> = {}) {
  return {
    id: 'w-1',
    name: 'Live',
    slug: 'live',
    lens_id: LENS_DEFINITIVE,
    onboarding_status: 'onboarded',
    workspace_kind: 'standard',
    ...overrides,
  }
}

interface Fixture {
  isStaff?: boolean | null
  staffError?: { message: string }
  workspaces?: Array<Record<string, unknown>>
  workspacesError?: { message: string }
  definitiveLensIds?: string[]
  email?: string | null
  /** Defaults to confirmed. `null` = the address was never confirmed. */
  emailConfirmedAt?: string | null
  allowlisted?: Array<{ workspace_id: string }>
  allowlistError?: { message: string }
  /** Simulates a query builder that ignored `.in('id', …)`. */
  skipIdFilter?: boolean
}

function makeService(fx: Fixture) {
  const build = (table: string) => {
    let rows = fx.workspaces ?? []
    const b: Record<string, unknown> = {}
    const chain = () => b
    b.select = chain
    b.is = chain
    b.order = chain
    b.in = (column: string, values: unknown[]) => {
      if (!fx.skipIdFilter) rows = rows.filter((row) => values.includes(row[column]))
      return b
    }
    b.eq = (column: string, value: unknown) => { rows = rows.filter((row) => row[column] === value); return b }
    b.then = (resolve: (v: unknown) => unknown) => {
      if (table === 'client_workspaces') {
        return Promise.resolve({
          data: fx.workspacesError ? null : rows,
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
    rpc: vi.fn().mockImplementation((name: string) => {
      if (name === 'is_staff') {
        return Promise.resolve({
          data: fx.isStaff === undefined ? true : fx.isStaff,
          error: fx.staffError ?? null,
        })
      }
      if (name === 'get_allowlisted_workspaces') {
        return Promise.resolve({ data: fx.allowlisted ?? [], error: fx.allowlistError ?? null })
      }
      return Promise.resolve({ data: null, error: null })
    }),
    auth: {
      admin: {
        getUserById: vi.fn().mockResolvedValue({
          data: { user: fx.email === null ? null : { email: fx.email ?? 'client@example.com', email_confirmed_at: fx.emailConfirmedAt === undefined ? '2026-09-01T00:00:00Z' : fx.emailConfirmedAt } },
          error: null,
        }),
      },
    },
  }
}

beforeEach(() => vi.clearAllMocks())

describe('listStaffClientWorkspaces', () => {
  it('excludes a preview even when it looks like a live client', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(makeService({ workspaces: [
      ws({ id: 'standard' }), ws({ id: 'preview', workspace_kind: 'mission_control_preview' }),
    ] }) as never)
    expect((await listStaffClientWorkspaces(USER)).workspaces.map((row) => row.id)).toEqual(['standard'])
  })
  it('returns isStaff true with the clients that have gone live', async () => {
    const service = makeService({
      workspaces: [
        ws({ id: 'w-1' }),
        ws({ id: 'w-2', name: 'Draft', slug: 'draft', lens_id: LENS_DRAFT, onboarding_status: 'onboarding' }),
        ws({ id: 'w-3', name: 'No lens', slug: 'none', lens_id: null, onboarding_status: 'onboarding' }),
      ],
      definitiveLensIds: [LENS_DEFINITIVE],
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const result = await listStaffClientWorkspaces(USER)

    expect(result.isStaff).toBe(true)
    expect(result.workspaces.map((w) => w.id)).toEqual(['w-1'])
  })

  it('HIDES a client whose voice guide is settled but who has not gone live', async () => {
    // The ENG-477 regression, exactly: onboarding screen 4 promotes the lens, so this workspace has
    // a Definitive one while sitting three screens from go-live. Under the old Definitive gate it
    // appeared in every staff member's sidebar mid-onboarding.
    const service = makeService({
      workspaces: [ws({ id: 'w-mid', name: 'Torchlight 7', onboarding_status: 'onboarding' })],
      definitiveLensIds: [LENS_DEFINITIVE],
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    expect((await listStaffClientWorkspaces(USER)).workspaces).toEqual([])
  })

  it('hides an onboarded test client from the sidebar — same live rule as the grid', async () => {
    const service = makeService({
      workspaces: [ws({ id: 'w-test', name: 'Sandbox', is_test: true })],
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    expect((await listStaffClientWorkspaces(USER)).workspaces).toEqual([])
  })

  it('hides a personal scratch workspace from the sidebar', async () => {
    const service = makeService({
      workspaces: [ws({ id: 'w-me', name: 'My scratch', is_personal: true })],
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    expect((await listStaffClientWorkspaces(USER)).workspaces).toEqual([])
  })

  it('fails CLOSED on an unrecognised status', async () => {
    // `isWorkspaceUnlocked` is an equality on 'onboarded'. A null, a typo or a future third value
    // must keep the client out of the sidebar rather than into it.
    for (const onboarding_status of [null, undefined, '', 'ONBOARDED', 'live']) {
      const service = makeService({ workspaces: [ws({ onboarding_status })] })
      vi.mocked(createServiceClient).mockResolvedValue(service as never)

      expect((await listStaffClientWorkspaces(USER)).workspaces, String(onboarding_status)).toEqual([])
    }
  })

  it('returns isStaff TRUE with an empty list for a staff member with no live clients', async () => {
    // The case the flag exists for. `workspaces.length === 0` is not "not staff", and a shell that
    // read it that way would hide Mission Control from the staff member who has onboarded nobody.
    const service = makeService({ workspaces: [], definitiveLensIds: [] })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const result = await listStaffClientWorkspaces(USER)

    expect(result).toEqual({ isStaff: true, isExternal: false, isMcPlaceholder: false, workspaces: [], allowlistedIds: [] })
  })

  it('returns isStaff true when no client has gone live yet', async () => {
    const service = makeService({
      workspaces: [
        ws({ id: 'w-2', name: 'Draft', slug: 'draft', lens_id: LENS_DRAFT, onboarding_status: 'onboarding' }),
      ],
      definitiveLensIds: [],
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    expect(await listStaffClientWorkspaces(USER)).toEqual({
      isStaff: true,
      isExternal: false,
      isMcPlaceholder: false,
      workspaces: [],
      allowlistedIds: [],
    })
  })

  it('returns isStaff false for a non-staff caller without a confirmed email', async () => {
    const service = makeService({ isStaff: false, email: 'guest@example.com', emailConfirmedAt: null })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    expect(await listStaffClientWorkspaces(USER)).toEqual({
      isStaff: false,
      isExternal: false,
      isMcPlaceholder: false,
      workspaces: [],
      allowlistedIds: [],
    })
  })

  // ENG-930 — an external user sees only allowlisted live workspaces.
  it('still hides other live clients if the database id filter is dropped (ENG-914)', async () => {
    const service = makeService({
      isStaff: false,
      email: 'client@example.com',
      allowlisted: [{ workspace_id: 'w-mine' }],
      workspaces: [
        ws({ id: 'w-mine', name: 'Mine', slug: 'mine' }),
        ws({ id: 'w-other', name: 'Other', slug: 'other' }),
      ],
      skipIdFilter: true,
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const result = await listStaffClientWorkspaces(USER)

    expect(result.allowlistedIds).toEqual(['w-mine'])
    expect(result.workspaces.map((row) => row.id)).toEqual(['w-mine'])
  })

  it('hides live clients an external user is not allowlisted for', async () => {
    const service = makeService({
      isStaff: false,
      email: 'client@example.com',
      allowlisted: [{ workspace_id: 'w-mine' }],
      workspaces: [
        ws({ id: 'w-mine', name: 'Mine', slug: 'mine' }),
        ws({ id: 'w-other', name: 'Other', slug: 'other' }),
        ws({ id: 'w-draft', name: 'Draft', slug: 'draft', onboarding_status: 'onboarding' }),
      ],
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const result = await listStaffClientWorkspaces(USER)

    expect(result.isStaff).toBe(false)
    expect(result.isExternal).toBe(true)
    expect(result.allowlistedIds).toEqual(['w-mine'])
    expect(result.workspaces.map((row) => row.id)).toEqual(['w-mine'])
  })

  it('marks a confirmed non-staff user with no allowlist as placeholder (ENG-930)', async () => {
    const service = makeService({ isStaff: false, email: 'guest@example.com', allowlisted: [] })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    expect(await listStaffClientWorkspaces(USER)).toEqual({
      isStaff: false,
      isExternal: false,
      isMcPlaceholder: true,
      workspaces: [],
      allowlistedIds: [],
    })
  })

  it('keeps the live rule for an external user: an allowlisted client still onboarding is not listed', async () => {
    const service = makeService({
      isStaff: false,
      allowlisted: [{ workspace_id: 'w-mine' }, { workspace_id: 'w-draft' }],
      workspaces: [
        ws({ id: 'w-mine', name: 'Mine', slug: 'mine' }),
        ws({ id: 'w-draft', name: 'Draft', slug: 'draft', onboarding_status: 'onboarding' }),
        ws({ id: 'w-other', name: 'Other', slug: 'other' }),
      ],
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const result = await listStaffClientWorkspaces(USER)

    expect(result.workspaces.map((row) => row.id)).toEqual(['w-mine'])
    expect(result.allowlistedIds).toEqual(['w-mine', 'w-draft'])
  })

  it('shows an allowlisted email that was never confirmed nothing (ENG-925)', async () => {
    const service = makeService({
      isStaff: false,
      email: 'client@example.com',
      emailConfirmedAt: null,
      allowlisted: [{ workspace_id: 'w-mine' }],
      workspaces: [ws({ id: 'w-mine', name: 'Mine', slug: 'mine' })],
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const result = await listStaffClientWorkspaces(USER)

    expect(result).toEqual({ isStaff: false, isExternal: false, isMcPlaceholder: false, workspaces: [], allowlistedIds: [] })
    expect(service.rpc).not.toHaveBeenCalledWith('get_allowlisted_workspaces', expect.anything())
  })

  it('still shows staff every live client', async () => {
    const service = makeService({
      isStaff: true,
      workspaces: [ws({ id: 'w-a' }), ws({ id: 'w-b', name: 'B', slug: 'b' })],
    })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    expect((await listStaffClientWorkspaces(USER)).workspaces.map((row) => row.id)).toEqual(['w-a', 'w-b'])
  })

  it('fails CLOSED when the is_staff RPC errors', async () => {
    // An infra blip must not pin a staff-only tab for a stranger, and must not leak the client list.
    const service = makeService({ isStaff: null, staffError: { message: 'connection reset' } })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    expect(await listStaffClientWorkspaces(USER)).toEqual({
      isStaff: false,
      isExternal: false,
      isMcPlaceholder: false,
      workspaces: [],
      allowlistedIds: [],
    })
  })

  it('keeps isStaff true when the client query fails — staffness was already established', async () => {
    // Losing the list is not losing the answer to "are you staff". Downgrading the flag here would
    // strip the Mission Control tab off the shell because a sidebar query blipped.
    const service = makeService({ workspacesError: { message: 'timeout' } })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    expect(await listStaffClientWorkspaces(USER)).toEqual({
      isStaff: true,
      isExternal: false,
      isMcPlaceholder: false,
      workspaces: [],
      allowlistedIds: [],
    })
  })

  it('asks the is_staff question exactly once', async () => {
    const service = makeService({ workspaces: [], definitiveLensIds: [] })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    await listStaffClientWorkspaces(USER)

    expect(service.rpc).toHaveBeenCalledTimes(1)
    expect(service.rpc).toHaveBeenCalledWith('is_staff', { uid: USER })
  })
})
