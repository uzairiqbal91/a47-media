import { beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-925: the external (review-only) gate is tested in __tests__/security/external-review-only.test.ts.
// Here the caller is a regular creator, so the gate lets them through without touching the stubs.
vi.mock('@/lib/workspace/mc-capability-gates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/mc-capability-gates')>()),
  forbidIfExternal: vi.fn(async () => null),
  forbidExternalUser: vi.fn(async () => null),
}))
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
  getAccount: vi.fn(),
  clearWorkspaceConnectContext: vi.fn(),
  readWorkspaceConnectContext: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: mocks.createClient,
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('@/lib/social/postforme-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/social/postforme-client')>()),
  getAccount: mocks.getAccount,
}))
vi.mock('@/lib/social/workspace-connect-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/social/workspace-connect-context')>()),
  clearWorkspaceConnectContext: mocks.clearWorkspaceConnectContext,
  readWorkspaceConnectContext: mocks.readWorkspaceConnectContext,
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
  workspaceActorErrorResponse: vi.fn(),
}))

import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { readConnectChoice } from '@/lib/social/workspace-connect-context'
import { GET } from './route'

const USER_ID = 'user-1'

function request(query: string) {
  return new NextRequest(`https://example.com/api/social/callback?${query}`)
}

function facebookAccount(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    platform: 'facebook',
    user_id: `page-${id}`,
    username: `Page ${id}`,
    status: 'connected',
    external_id: USER_ID,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-cookie-secret'
  mocks.readWorkspaceConnectContext.mockReturnValue(null)
  mocks.createClient.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: USER_ID } } }) },
  })
})

describe('Post for Me social callback account selection', () => {
  it('binds the exact single Facebook Page returned by this OAuth attempt', async () => {
    const upsert = vi.fn(async () => ({ error: null }))
    mocks.createServiceClient.mockResolvedValue({
      from: vi.fn(() => ({ upsert })),
    })
    mocks.getAccount.mockResolvedValue(facebookAccount('spc_page_1'))

    const response = await GET(request(
      'isSuccess=true&provider=facebook&accountIds=spc_page_1',
    ))

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toContain('facebook=connected')
    expect(mocks.getAccount).toHaveBeenCalledWith('spc_page_1')
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        platform: 'facebook',
        platform_user_id: 'page-spc_page_1',
        platform_username: 'Page spc_page_1',
        postforme_account_id: 'spc_page_1',
      }),
      expect.any(Object),
    )
  })

  it('returns a personal connection to the page that started the OAuth flow', async () => {
    mocks.readWorkspaceConnectContext.mockReturnValue({
      workspaceId: null,
      platform: 'facebook',
      returnTo: '/dashboard/library?piece=output-1',
      createdAt: Date.now(),
    })
    const upsert = vi.fn(async () => ({ error: null }))
    mocks.createServiceClient.mockResolvedValue({
      from: vi.fn(() => ({ upsert })),
    })
    mocks.getAccount.mockResolvedValue(facebookAccount('spc_page_1'))

    const response = await GET(request(
      'isSuccess=true&provider=facebook&accountIds=spc_page_1',
    ))
    const location = new URL(response.headers.get('location') ?? '')

    expect(location.pathname).toBe('/dashboard/library')
    expect(location.searchParams.get('piece')).toBe('output-1')
    expect(location.searchParams.get('facebook')).toBe('connected')
  })

  it('rejects Select All without writing an arbitrary Facebook Page', async () => {
    mocks.getAccount.mockImplementation(async (id: string) => facebookAccount(id))

    const response = await GET(request(
      'isSuccess=true&provider=facebook&accountIds=spc_page_1,spc_page_1&accountIds=spc_page_2',
    ))

    expect(response.headers.get('location')).toContain('error=facebook_choose_one_page')
    expect(mocks.getAccount).toHaveBeenCalledTimes(2)
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('fails closed when the callback does not identify the connected account', async () => {
    const response = await GET(request('isSuccess=true&provider=facebook'))

    expect(response.headers.get('location')).toContain('error=no_account_found')
    expect(mocks.getAccount).not.toHaveBeenCalled()
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('does not bind an account owned by another external_id', async () => {
    mocks.getAccount.mockResolvedValue(facebookAccount('spc_foreign', {
      external_id: 'other-user',
    }))

    const response = await GET(request(
      'isSuccess=true&provider=facebook&accountIds=spc_foreign',
    ))

    expect(response.headers.get('location')).toContain('error=already_on_postforme_facebook')
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('keeps a missing account as not found when Post for Me says it is disconnected', async () => {
    mocks.getAccount.mockResolvedValue(facebookAccount('spc_gone', {
      external_id: 'other-user',
      status: 'disconnected',
    }))

    const response = await GET(request(
      'isSuccess=true&provider=facebook&accountIds=spc_gone',
    ))

    expect(response.headers.get('location')).toContain('error=no_account_found')
  })

  it('does not report connected when the database write fails', async () => {
    const upsert = vi.fn(async () => ({ error: new Error('write failed') }))
    mocks.createServiceClient.mockResolvedValue({
      from: vi.fn(() => ({ upsert })),
    })
    mocks.getAccount.mockResolvedValue(facebookAccount('spc_page_1'))

    const response = await GET(request(
      'isSuccess=true&provider=facebook&accountIds=spc_page_1',
    ))

    expect(response.headers.get('location')).toContain('error=callback_failed')
    expect(response.headers.get('location')).not.toContain('facebook=connected')
  })

  it('rejects Select All on LinkedIn, whose consent screen has the same multi-select default', async () => {
    // Same one-row-per-platform constraint, same silent-arbitrary-binding failure. The refusal
    // carries the platform so Settings can render LinkedIn's own wording, not Facebook's.
    mocks.getAccount.mockImplementation(async (id: string) =>
      facebookAccount(id, { platform: 'linkedin' }),
    )

    const response = await GET(request(
      'isSuccess=true&provider=linkedin&accountIds=spc_org_1&accountIds=spc_org_2',
    ))

    expect(response.headers.get('location')).toContain('error=choose_one_destination_linkedin')
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('does NOT tell an X user to pick one destination — X never offered a choice', async () => {
    // A platform with no multi-select consent screen keeps the generic incomplete path. Telling an
    // operator to "select one Page" on a provider that has no Pages sends them looking for a
    // control that does not exist. The failed id is still looked up, so an account Post for Me
    // already saved for someone else can say so instead of "connection failed".
    mocks.getAccount.mockImplementation(async (id: string) =>
      facebookAccount(id, { platform: 'x' }),
    )
    const response = await GET(request(
      'isSuccess=true&provider=x&accountIds=spc_x_1&failedAccountIds=spc_x_2',
    ))

    expect(response.headers.get('location')).toContain('error=connection_incomplete')
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('reports a partial Facebook connection as incomplete without writing', async () => {
    mocks.getAccount.mockImplementation(async (id: string) => facebookAccount(id))
    const response = await GET(request(
      'isSuccess=true&provider=facebook&accountIds=spc_page_1&failedAccountIds=spc_page_2',
    ))

    expect(response.headers.get('location')).toContain('error=facebook_choose_one_page')
    expect(mocks.getAccount).toHaveBeenCalled()
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('says the page is already in Post for Me when that page comes back as a failed account', async () => {
    mocks.readWorkspaceConnectContext.mockReturnValue({
      workspaceId: 'ws-torchlight',
      platform: 'facebook',
      returnTo: '/w/ws-torchlight/connectors',
      createdAt: Date.now(),
    })
    mocks.resolveWorkspaceActor.mockResolvedValue({
      ok: true,
      workspace: { created_by: 'owner-1' },
      actorUserId: USER_ID,
    })
    mocks.getAccount.mockResolvedValue(facebookAccount('spc_tiny', {
      external_id: 'workspace:ws-other',
      username: 'Tiny Crew World',
    }))

    const response = await GET(request(
      'isSuccess=true&provider=facebook&failedAccountIds=spc_tiny',
    ))

    expect(response.headers.get('location')).toContain('error=already_on_postforme_facebook')
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('turns Post for Me\'s "External Id already exists" into the already-connected sentence', async () => {
    mocks.readWorkspaceConnectContext.mockReturnValue({
      workspaceId: 'ws-torchlight',
      platform: 'facebook',
      returnTo: '/w/ws-torchlight/connectors',
      createdAt: Date.now(),
    })
    mocks.resolveWorkspaceActor.mockResolvedValue({
      ok: true,
      workspace: { created_by: 'owner-1' },
      actorUserId: USER_ID,
    })

    const response = await GET(request(
      'isSuccess=false&error=External+Id+already+exists+for+account+spc_oniErfhV5KlLjaPoQvogR%7CNo+valid+accounts+found',
    ))

    expect(response.headers.get('location')).toContain('error=already_on_postforme_facebook')
    expect(mocks.getAccount).not.toHaveBeenCalled()
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('says the page is already in Post for Me when Post for Me marks the attempt unsuccessful', async () => {
    mocks.getAccount.mockResolvedValue(facebookAccount('spc_foreign', {
      external_id: 'other-user',
    }))

    const response = await GET(request(
      'isSuccess=false&provider=facebook&accountIds=spc_foreign',
    ))

    expect(response.headers.get('location')).toContain('error=already_on_postforme_facebook')
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })
})

describe('social callback — allowlist user (ENG-1017)', () => {
  it('still binds a Mission Control connect after OAuth', async () => {
    vi.mocked(forbidExternalUser).mockResolvedValue(
      new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) as never,
    )
    mocks.readWorkspaceConnectContext.mockReturnValue({
      workspaceId: 'ws-1',
      platform: 'linkedin',
      returnTo: '/w/ws-1/connectors',
      createdAt: Date.now(),
    })
    mocks.resolveWorkspaceActor.mockResolvedValue({
      ok: true,
      workspace: { created_by: 'owner-1' },
      actorUserId: 'external-1',
    })
    mocks.getAccount.mockResolvedValue(
      facebookAccount('spc_li', { platform: 'linkedin', external_id: 'workspace:ws-1' }),
    )
    const upsert = vi.fn(async () => ({ error: null }))
    mocks.createServiceClient.mockResolvedValue({ from: vi.fn(() => ({ upsert })) })

    const response = await GET(request('isSuccess=true&provider=linkedin&accountIds=spc_li'))
    const location = new URL(response.headers.get('location') ?? '')

    expect(location.pathname).toBe('/w/ws-1/connectors')
    expect(location.searchParams.get('linkedin')).toBe('connected')
    expect(upsert).toHaveBeenCalled()
  })

  it('still refuses a personal dashboard connect', async () => {
    vi.mocked(forbidExternalUser).mockResolvedValue(
      new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) as never,
    )
    mocks.readWorkspaceConnectContext.mockReturnValue(null)

    const response = await GET(request('isSuccess=true&provider=facebook&accountIds=spc_page_1'))

    expect(response.headers.get('location')).toContain('error=limited_access')
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
    expect(mocks.getAccount).not.toHaveBeenCalled()
  })
})

// ENG-2436: production connects LinkedIn in Page mode, which returns every Page the person admins.
describe('social callback — Pages another brand already uses (ENG-2436)', () => {
  const XYZ = '2526fc16-6d08-487a-80ec-805b88d9845f'
  const NEWS = 'b583593f-0000-4000-8000-000000000001'

  function brandConnect() {
    mocks.readWorkspaceConnectContext.mockReturnValue({
      workspaceId: XYZ,
      platform: 'linkedin',
      returnTo: `/w/${XYZ}/connectors`,
      createdAt: Date.now(),
    })
    mocks.resolveWorkspaceActor.mockImplementation(async (workspaceId: string) => (
      workspaceId === XYZ
        ? { ok: true, workspace: { id: XYZ, name: 'xyz-2', created_by: 'owner-1' }, actorUserId: USER_ID, via: 'staff' }
        : { ok: true, workspace: { id: NEWS, name: 'A47 News', created_by: 'owner-2' }, actorUserId: USER_ID, via: 'staff' }
    ))
  }

  const linkedin = (id: string, externalId: string, username: string) =>
    facebookAccount(id, { platform: 'linkedin', external_id: externalId, username })

  function pages(map: Record<string, ReturnType<typeof linkedin>>) {
    mocks.getAccount.mockImplementation(async (id: string) => {
      const account = map[id]
      if (!account) throw new Error('not found')
      return account
    })
  }

  it('skips the Page another brand uses and connects the one left', async () => {
    brandConnect()
    pages({
      spc_mine: linkedin('spc_mine', `workspace:${XYZ}`, 'xyz Page'),
      spc_a47: linkedin('spc_a47', `workspace:${NEWS}`, 'A47 Media'),
    })
    const upsert = vi.fn(async () => ({ error: null }))
    mocks.createServiceClient.mockResolvedValue({ from: vi.fn(() => ({ upsert })) })
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})

    const response = await GET(request(
      'isSuccess=true&provider=linkedin&accountIds=spc_mine&failedAccountIds=spc_a47&error=External+Id+already+exists+for+account+spc_a47',
    ))
    const location = new URL(response.headers.get('location') ?? '')

    expect(location.pathname).toBe(`/w/${XYZ}/connectors`)
    expect(location.searchParams.get('linkedin')).toBe('connected')
    expect(upsert).toHaveBeenCalledTimes(1)
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ postforme_account_id: 'spc_mine', client_workspace_id: XYZ, publisher_id: 'owner-1' }),
      expect.any(Object),
    )
    const outcome = info.mock.calls.find(([line]) => line === '[social-callback] outcome')?.[1]
    expect(outcome).toMatchObject({ outcome: 'connected', skippedTaken: 1 })
    // No other brand's or person's ids in the log line.
    expect(JSON.stringify(info.mock.calls)).not.toContain(NEWS)
    expect(JSON.stringify(info.mock.calls)).not.toContain('spc_a47')
    info.mockRestore()
  })

  it('asks the person to pick when several usable Pages are left, and writes nothing yet', async () => {
    brandConnect()
    pages({
      spc_one: linkedin('spc_one', `workspace:${XYZ}`, 'Page One'),
      spc_two: linkedin('spc_two', `workspace:${XYZ}`, 'Page Two'),
      spc_a47: linkedin('spc_a47', `workspace:${NEWS}`, 'A47 Media'),
    })

    const response = await GET(request(
      'isSuccess=true&provider=linkedin&accountIds=spc_one,spc_two&failedAccountIds=spc_a47',
    ))
    const location = new URL(response.headers.get('location') ?? '')

    expect(location.searchParams.get('choose')).toBe('linkedin')
    expect(location.searchParams.get('error')).toBeNull()
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
    const cookie = response.cookies.get('pfm_connect_choice')?.value
    expect(cookie).toBeTruthy()
    const choice = readConnectChoice(new NextRequest('https://example.com/', {
      headers: { cookie: `pfm_connect_choice=${cookie}` },
    }))
    expect(choice).toMatchObject({ userId: USER_ID, workspaceId: XYZ, platform: 'linkedin', accountIds: ['spc_one', 'spc_two'] })
  })

  /** A service client whose `social_connections` read answers `rows`; any write is recorded. */
  function serviceWithRows(rows: unknown[]) {
    const upsert = vi.fn(async () => ({ error: null }))
    const eqs: unknown[][] = []
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn((...args: unknown[]) => { eqs.push(args); return query }),
      limit: vi.fn(async () => ({ data: rows, error: null })),
      upsert,
    }
    mocks.createServiceClient.mockResolvedValue({ from: vi.fn(() => query) })
    return { upsert, eqs }
  }

  it('names the Page and the brand that posts with it when nothing usable is left, and never says disconnect', async () => {
    brandConnect()
    const service = serviceWithRows([{ id: 'row-news' }])
    pages({ spc_a47: linkedin('spc_a47', `workspace:${NEWS}`, 'A47 Media') })

    const response = await GET(request(
      'isSuccess=true&provider=linkedin&failedAccountIds=spc_a47&error=External+Id+already+exists+for+account+spc_a47',
    ))
    const location = new URL(response.headers.get('location') ?? '')

    expect(location.searchParams.get('error')).toBe('already_on_postforme_linkedin')
    expect(location.searchParams.getAll('taken')).toEqual(['A47 Media'])
    expect(location.searchParams.get('taken_brand')).toBe('A47 News')
    expect(service.eqs).toEqual(expect.arrayContaining([
      ['postforme_account_id', 'spc_a47'],
      ['client_workspace_id', NEWS],
      ['connected', true],
    ]))
    expect(service.upsert).not.toHaveBeenCalled()
  })

  it('does not name a brand that no longer posts with the Page', async () => {
    brandConnect()
    const service = serviceWithRows([])
    pages({ spc_a47: linkedin('spc_a47', `workspace:${NEWS}`, 'A47 Media') })

    const response = await GET(request('isSuccess=true&provider=linkedin&failedAccountIds=spc_a47'))
    const location = new URL(response.headers.get('location') ?? '')

    expect(location.searchParams.get('error')).toBe('already_on_postforme_linkedin')
    expect(location.searchParams.get('taken_brand')).toBeNull()
    expect(service.upsert).not.toHaveBeenCalled()
  })

  it('still refuses when Post for Me reports another error beside the accounts', async () => {
    brandConnect()
    pages({ spc_mine: linkedin('spc_mine', `workspace:${XYZ}`, 'xyz Page') })

    const response = await GET(request(
      'isSuccess=true&provider=linkedin&accountIds=spc_mine&error=insufficient_permissions',
    ))

    expect(new URL(response.headers.get('location') ?? '').searchParams.get('error')).toBe('insufficient_permissions')
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('does not blame another brand when a failed account is unexplained', async () => {
    brandConnect()
    pages({ spc_a47: linkedin('spc_a47', `workspace:${NEWS}`, 'A47 Media') }) // spc_broken cannot be read

    const response = await GET(request('isSuccess=true&provider=linkedin&failedAccountIds=spc_a47,spc_broken'))

    expect(new URL(response.headers.get('location') ?? '').searchParams.get('error')).toBe('no_account_found')
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
  })

  it('says "another brand" without its name when the person may not open that brand', async () => {
    brandConnect()
    mocks.resolveWorkspaceActor.mockImplementation(async (workspaceId: string) => (
      workspaceId === XYZ
        ? { ok: true, workspace: { id: XYZ, name: 'xyz-2', created_by: 'owner-1' }, actorUserId: USER_ID, via: 'owner' }
        : { ok: false, reason: 'not_authorized' }
    ))
    serviceWithRows([{ id: 'row-news' }])
    pages({ spc_a47: linkedin('spc_a47', `workspace:${NEWS}`, 'A47 Media') })

    const response = await GET(request('isSuccess=true&provider=linkedin&accountIds=spc_a47'))
    const location = new URL(response.headers.get('location') ?? '')

    expect(location.searchParams.get('error')).toBe('already_on_postforme_linkedin')
    expect(location.searchParams.getAll('taken')).toEqual(['A47 Media'])
    expect(location.searchParams.get('taken_brand')).toBeNull()
  })
})
