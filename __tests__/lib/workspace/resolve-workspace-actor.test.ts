/**
 * U3 — the one predicate every workspace surface gates on.
 *
 * Authorization is `created_by = actor OR is_staff(actor)`. The workspace *layout* was
 * already cross-staff, but three places still gated on `created_by = user.id`, so eight of
 * ten staff could open a colleague's workspace and 404 the moment they used its chat: the
 * list surface and the detail surface disagreed about who was allowed in.
 *
 * Both pre-existing wrappers end in a service-role client after a pre-flight predicate, so
 * accepting either arm widens power by exactly zero — the workspace filter and the
 * publisher filter remain the only real boundaries.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(),
}))

import { createServiceClient } from '@/lib/supabase/service'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
  requireOnboarded,
} from '@/lib/workspace/resolve-workspace-actor'

const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const CREATOR_ID = '22222222-2222-2222-2222-222222222222'
const OTHER_STAFF_ID = '33333333-3333-3333-3333-333333333333'
const OUTSIDER_ID = '44444444-4444-4444-4444-444444444444'

type MockOpts = {
  workspace?: Record<string, unknown> | null
  workspaceError?: { code?: string; message?: string } | null
  isStaff?: boolean | null
  isStaffError?: { message: string } | null
  email?: string | null
  /** Defaults to confirmed. `null` = the address was never confirmed. */
  emailConfirmedAt?: string | null
  allowlisted?: boolean
  allowlistedWorkspaces?: Array<{ workspace_id: string }>
  domainAllowlisted?: Array<{ workspace_id: string; email: string }>
  blocked?: boolean
  blockedEmails?: string[]
}

/** Mirrors the helper's call chain: from().select().eq().is().single() and rpc('is_staff'). */
function makeMockClient(opts: MockOpts) {
  const workspace =
    opts.workspace === undefined
      ? { id: WORKSPACE_ID, name: 'Acme', slug: 'acme', created_by: CREATOR_ID, archived_at: null }
      : opts.workspace

  const single = vi.fn().mockResolvedValue({
    data: workspace ? { workspace_kind: 'standard', ...workspace } : workspace,
    error: opts.workspaceError ?? (workspace ? null : { code: 'PGRST116', message: 'no rows' }),
  })
  const like = vi.fn().mockResolvedValue({
    data: opts.domainAllowlisted ?? [],
    error: null,
  })
  const is = vi.fn().mockReturnValue({ single, like })
  const eq = vi.fn().mockReturnValue({ is, like })
  const select = vi.fn().mockReturnValue({ eq, like })
  const from = vi.fn((table: string) => {
    if (table === 'external_workspace_allowlist_block') {
      return {
        select: () => ({
          eq: (_column: string, value: string) => ({
            maybeSingle: async () => {
              const email = String(value).trim().toLowerCase()
              const blocked =
                opts.blocked === true || (opts.blockedEmails ?? []).includes(email)
              return { data: blocked ? { email } : null, error: null }
            },
          }),
        }),
      }
    }
    return { select }
  })
  const rpc = vi.fn().mockImplementation((fn: string) => {
    if (fn === 'is_staff') {
      return Promise.resolve({ data: opts.isStaff ?? false, error: opts.isStaffError ?? null })
    }
    if (fn === 'is_workspace_allowlisted') {
      return Promise.resolve({ data: opts.allowlisted ?? false, error: null })
    }
    if (fn === 'get_allowlisted_workspaces') {
      return Promise.resolve({ data: opts.allowlistedWorkspaces ?? [], error: null })
    }
    return Promise.resolve({ data: null, error: null })
  })
  const getUserById = vi.fn().mockResolvedValue({
    data: {
      user:
        opts.email === null
          ? null
          : {
              email: opts.email ?? 'outsider@example.com',
              email_confirmed_at:
                opts.emailConfirmedAt === undefined ? '2026-09-01T00:00:00Z' : opts.emailConfirmedAt,
            },
    },
    error: null,
  })
  return {
    from,
    rpc,
    auth: { admin: { getUserById } },
    _spies: { rpc, single, getUserById },
  }
}

beforeEach(() => vi.clearAllMocks())

describe('resolveWorkspaceActor', () => {
  it.each([CREATOR_ID, OTHER_STAFF_ID])('rejects preview anchors for actor %s before owner/staff authorization', async (actor) => {
    const mock = makeMockClient({ isStaff: true, workspace: {
      id: WORKSPACE_ID, created_by: CREATOR_ID, workspace_kind: 'mission_control_preview',
    } })
    const result = await resolveWorkspaceActor(WORKSPACE_ID, actor, mock as never)
    expect(result).toEqual({ ok: false, reason: 'workspace_not_found' })
    expect(mock.rpc).not.toHaveBeenCalled()
  })

  it.each([null, undefined, 'unknown'])('fails closed for an unrecognized workspace kind %s', async (workspace_kind) => {
    const mock = makeMockClient({ workspace: { id: WORKSPACE_ID, created_by: CREATOR_ID, workspace_kind } })
    expect(await resolveWorkspaceActor(WORKSPACE_ID, CREATOR_ID, mock as never))
      .toEqual({ ok: false, reason: 'workspace_not_found' })
  })

  it('authorizes the creator without needing an is_staff round-trip', async () => {
    const mock = makeMockClient({ isStaff: false })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const result = await resolveWorkspaceActor(WORKSPACE_ID, CREATOR_ID)

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.via).toBe('owner')
      expect(result.actorUserId).toBe(CREATOR_ID)
    }
    expect(mock._spies.rpc).not.toHaveBeenCalled()
  })

  it('authorizes a non-creator staff member — this is the bug', async () => {
    const mock = makeMockClient({ isStaff: true })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const result = await resolveWorkspaceActor(WORKSPACE_ID, OTHER_STAFF_ID)

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.via).toBe('staff')
      // The actor is the human who sent the message, never the workspace creator.
      expect(result.actorUserId).toBe(OTHER_STAFF_ID)
      expect(result.workspace.created_by).toBe(CREATOR_ID)
    }
  })

  it('rejects a non-staff non-creator who is not on the allowlist', async () => {
    const mock = makeMockClient({ isStaff: false, allowlistedWorkspaces: [] })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const result = await resolveWorkspaceActor(WORKSPACE_ID, OUTSIDER_ID)

    expect(result).toEqual({ ok: false, reason: 'not_authorized' })
  })

  it('authorizes an allowlisted external as allowlist on their own workspace', async () => {
    const mock = makeMockClient({
      isStaff: false,
      allowlisted: true,
      email: 'client@example.com',
      allowlistedWorkspaces: [{ workspace_id: WORKSPACE_ID }],
    })
    const result = await resolveWorkspaceActor(WORKSPACE_ID, OUTSIDER_ID, mock as never)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.via).toBe('allowlist')
    expect(mock.rpc).toHaveBeenCalledWith('is_workspace_allowlisted', {
      p_email: 'client@example.com',
      p_workspace_id: WORKSPACE_ID,
    })
  })

  it('authorizes a confirmed coworker on the same business domain (ENG-954)', async () => {
    const mock = makeMockClient({
      isStaff: false,
      allowlisted: false,
      email: 'jane@nike.com',
      domainAllowlisted: [{ workspace_id: WORKSPACE_ID, email: 'xyz@nike.com' }],
    })
    const result = await resolveWorkspaceActor(WORKSPACE_ID, OUTSIDER_ID, mock as never)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.via).toBe('allowlist')
  })

  it('does not authorize a second Gmail account from a Gmail allowlist row (ENG-954)', async () => {
    const mock = makeMockClient({
      isStaff: false,
      allowlisted: false,
      email: 'other@gmail.com',
      domainAllowlisted: [{ workspace_id: WORKSPACE_ID, email: 'taza@gmail.com' }],
    })
    const result = await resolveWorkspaceActor(WORKSPACE_ID, OUTSIDER_ID, mock as never)
    expect(result).toEqual({ ok: false, reason: 'not_authorized' })
  })

  it('does not authorize a blocked coworker even when a peer is mapped (ENG-956)', async () => {
    const mock = makeMockClient({
      isStaff: false,
      allowlisted: false,
      email: 'cara@acme-review.test',
      blocked: true,
      domainAllowlisted: [{ workspace_id: WORKSPACE_ID, email: 'anna@acme-review.test' }],
    })
    const result = await resolveWorkspaceActor(WORKSPACE_ID, OUTSIDER_ID, mock as never)
    expect(result).toEqual({ ok: false, reason: 'not_authorized' })
  })

  it('still admits a coworker to a workspace mapped to a blocked address (ENG-956)', async () => {
    const mock = makeMockClient({
      isStaff: false,
      allowlisted: false,
      email: 'ben@acme-review.test',
      blockedEmails: ['anna@acme-review.test'],
      domainAllowlisted: [{ workspace_id: WORKSPACE_ID, email: 'anna@acme-review.test' }],
    })
    const result = await resolveWorkspaceActor(WORKSPACE_ID, OUTSIDER_ID, mock as never)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.via).toBe('allowlist')
  })

  // ENG-925 — anyone can sign up with a client's address. Until they confirm it, the allowlist
  // grants nothing: the allowlist arm refuses before it even asks the database.
  it('refuses an allowlisted email that was never confirmed', async () => {
    const mock = makeMockClient({
      isStaff: false,
      allowlisted: true,
      email: 'client@example.com',
      emailConfirmedAt: null,
      allowlistedWorkspaces: [{ workspace_id: WORKSPACE_ID }],
    })
    const result = await resolveWorkspaceActor(WORKSPACE_ID, OUTSIDER_ID, mock as never)
    expect(result).toEqual({ ok: false, reason: 'not_authorized' })
    expect(mock.rpc).not.toHaveBeenCalledWith('is_workspace_allowlisted', expect.anything())
  })

  it('still admits the owner and staff whatever their email confirmation', async () => {
    const owner = makeMockClient({ emailConfirmedAt: null })
    const ownerResult = await resolveWorkspaceActor(WORKSPACE_ID, CREATOR_ID, owner as never)
    expect(ownerResult.ok && ownerResult.via).toBe('owner')

    const staff = makeMockClient({ isStaff: true, emailConfirmedAt: null })
    const staffResult = await resolveWorkspaceActor(WORKSPACE_ID, OTHER_STAFF_ID, staff as never)
    expect(staffResult.ok && staffResult.via).toBe('staff')
  })

  // ENG-930 — an allowlisted external cannot open a workspace that is not on their allowlist.
  describe('external user on a workspace they are not allowlisted for', () => {
    it('is refused', async () => {
      const mock = makeMockClient({
        isStaff: false,
        allowlisted: false,
        email: 'client@example.com',
        allowlistedWorkspaces: [{ workspace_id: '99999999-9999-9999-9999-999999999999' }],
      })
      const result = await resolveWorkspaceActor(WORKSPACE_ID, OUTSIDER_ID, mock as never)
      expect(result).toEqual({ ok: false, reason: 'not_authorized' })
      expect(mock.rpc).toHaveBeenCalledWith('is_workspace_allowlisted', {
        p_email: 'client@example.com',
        p_workspace_id: WORKSPACE_ID,
      })
    })

    it('stays refused with requireOnboarded on a live workspace', async () => {
      const result = await resolveWorkspaceActor(WORKSPACE_ID, OUTSIDER_ID, makeMockClient({
        isStaff: false,
        allowlisted: false,
        email: 'client@example.com',
        allowlistedWorkspaces: [{ workspace_id: '99999999-9999-9999-9999-999999999999' }],
        workspace: { id: WORKSPACE_ID, created_by: CREATOR_ID, archived_at: null, onboarding_status: 'onboarded' },
      }) as never, { requireOnboarded: true })
      expect(result).toEqual({ ok: false, reason: 'not_authorized' })
    })
  })

  it.each([
    ['owner', CREATOR_ID, { isStaff: false }],
    ['staff', OTHER_STAFF_ID, { isStaff: true }],
    ['allowlist', OUTSIDER_ID, { isStaff: false, allowlisted: true, email: 'client@example.com', allowlistedWorkspaces: [{ workspace_id: WORKSPACE_ID }] }],
  ] as Array<[string, string, MockOpts]>)('admits the %s arm, with and without requireOnboarded', async (via, actor, opts) => {
    const live = { ...opts, workspace: { id: WORKSPACE_ID, created_by: CREATOR_ID, archived_at: null, onboarding_status: 'onboarded' } }
    const plain = await resolveWorkspaceActor(WORKSPACE_ID, actor, makeMockClient(live) as never)
    const gated = await resolveWorkspaceActor(WORKSPACE_ID, actor, makeMockClient(live) as never, { requireOnboarded: true })
    expect(plain.ok && plain.via).toBe(via)
    expect(gated.ok && gated.via).toBe(via)
  })

  it('rejects an archived workspace for creator and staff alike', async () => {
    // The helper filters `.is('archived_at', null)`, so an archived row comes back as
    // PGRST116 — the same shape as "does not exist".
    for (const actor of [CREATOR_ID, OTHER_STAFF_ID]) {
      const mock = makeMockClient({ workspace: null, isStaff: true })
      vi.mocked(createServiceClient).mockResolvedValue(mock as never)

      const result = await resolveWorkspaceActor(WORKSPACE_ID, actor)

      expect(result).toEqual({ ok: false, reason: 'workspace_not_found' })
    }
  })

  it('surfaces a failing is_staff RPC as infra, not as a permission denial', async () => {
    const mock = makeMockClient({ isStaffError: { message: 'connection reset' } })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const result = await resolveWorkspaceActor(WORKSPACE_ID, OTHER_STAFF_ID)

    expect(result).toMatchObject({ ok: false, reason: 'infra_error' })
  })

  it('surfaces a failing workspace lookup as infra, not as a permission denial', async () => {
    const mock = makeMockClient({
      workspace: null,
      workspaceError: { code: '57014', message: 'statement timeout' },
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const result = await resolveWorkspaceActor(WORKSPACE_ID, CREATOR_ID)

    expect(result).toMatchObject({ ok: false, reason: 'infra_error' })
  })

  it('accepts an injected client, so a tool executor can re-verify without a new connection', async () => {
    const mock = makeMockClient({ isStaff: true })

    const result = await resolveWorkspaceActor(
      WORKSPACE_ID,
      OTHER_STAFF_ID,
      mock as never,
    )

    expect(result.ok).toBe(true)
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('carries onboarding_status + content_language on the resolved row, so the O6 gate reads them from the same lookup', async () => {
    const mock = makeMockClient({
      workspace: {
        id: WORKSPACE_ID,
        name: 'Acme',
        slug: 'acme',
        created_by: CREATOR_ID,
        archived_at: null,
        onboarding_status: 'onboarding',
        content_language: 'ms',
      },
      isStaff: false,
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const result = await resolveWorkspaceActor(WORKSPACE_ID, CREATOR_ID)

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.workspace.onboarding_status).toBe('onboarding')
      expect(result.workspace.content_language).toBe('ms')
    }
  })
})

describe('workspaceActorErrorResponse', () => {
  it('collapses "not authorized" and "not found" to one 403 body, so ids stay un-enumerable', async () => {
    const denied = workspaceActorErrorResponse({ ok: false, reason: 'not_authorized' })
    const missing = workspaceActorErrorResponse({ ok: false, reason: 'workspace_not_found' })

    expect(denied.status).toBe(403)
    expect(missing.status).toBe(403)
    expect(await denied.json()).toEqual(await missing.json())
  })

  it('maps an infra error to 500 — a transient DB failure is not a permission problem', async () => {
    const res = workspaceActorErrorResponse({
      ok: false,
      reason: 'infra_error',
      error: 'connection reset',
    })
    expect(res.status).toBe(500)
  })
})

describe('requireOnboarded (O6 hard gate)', () => {
  it('returns null for an onboarded workspace — the caller proceeds', () => {
    expect(requireOnboarded({ onboarding_status: 'onboarded' })).toBeNull()
  })

  it('returns a 403 workspace_not_onboarded for a workspace still onboarding', async () => {
    const res = requireOnboarded({ onboarding_status: 'onboarding' })
    expect(res).not.toBeNull()
    expect(res!.status).toBe(403)
    const body = await res!.json()
    // `code` is the machine token; `error` must stay the human sentence, because every caller
    // renders `.error` straight to the operator.
    expect(body.code).toBe('workspace_not_onboarded')
    expect(body.error).toContain('still onboarding')
    expect(body.error).not.toBe('workspace_not_onboarded')
  })
})
