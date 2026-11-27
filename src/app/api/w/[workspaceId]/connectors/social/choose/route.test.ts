import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  getAccount: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  checkGuestConnector: vi.fn(),
  upsert: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
vi.mock('@/lib/social/postforme-client', () => ({ getAccount: mocks.getAccount }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
  workspaceActorErrorResponse: vi.fn(() => NextResponse.json({ error: 'Forbidden' }, { status: 403 })),
}))
vi.mock('@/lib/workspace/guest-own-account', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/guest-own-account')>()),
  checkGuestConnector: mocks.checkGuestConnector,
}))

import { setConnectChoice } from '@/lib/social/workspace-connect-context'
import { GET, POST } from './route'

const WS = '2526fc16-6d08-487a-80ec-805b88d9845f'
const USER_ID = 'user-1'

function choiceCookie(overrides: Partial<{ userId: string; workspaceId: string; accountIds: string[] }> = {}) {
  const response = NextResponse.json({})
  setConnectChoice(response, {
    userId: USER_ID,
    workspaceId: WS,
    platform: 'linkedin',
    accountIds: ['spc_one', 'spc_two'],
    ...overrides,
  })
  return response.cookies.get('pfm_connect_choice')!.value
}

function req(method: 'GET' | 'POST', cookie: string | null, body?: unknown) {
  return new NextRequest(`https://example.com/api/w/${WS}/connectors/social/choose`, {
    method,
    headers: {
      ...(cookie ? { cookie: `pfm_connect_choice=${cookie}` } : {}),
      'content-type': 'application/json',
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
}

const params = { params: Promise.resolve({ workspaceId: WS }) }

const linkedin = (id: string, externalId = `workspace:${WS}`) => ({
  id,
  platform: 'linkedin',
  status: 'connected',
  external_id: externalId,
  username: `Page ${id}`,
  user_id: `li-${id}`,
})

beforeEach(() => {
  vi.clearAllMocks()
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-cookie-secret'
  mocks.createClient.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: USER_ID } } }) },
  })
  mocks.upsert.mockResolvedValue({ error: null })
  mocks.resolveWorkspaceActor.mockResolvedValue({
    ok: true,
    workspace: { id: WS, created_by: 'owner-1' },
    workspaceId: WS,
    actorUserId: USER_ID,
    via: 'staff',
    client: { from: vi.fn(() => ({ upsert: mocks.upsert })) },
  })
  mocks.checkGuestConnector.mockResolvedValue('clear')
  mocks.getAccount.mockImplementation(async (id: string) => linkedin(id))
})

describe('ENG-2436 choose one account after a brand connect', () => {
  it('lists the offered accounts by name, re-read from Post for Me', async () => {
    const response = await GET(req('GET', choiceCookie()), params)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      platform: 'linkedin',
      options: [
        { id: 'spc_one', name: 'Page spc_one' },
        { id: 'spc_two', name: 'Page spc_two' },
      ],
    })
    expect(mocks.resolveWorkspaceActor).toHaveBeenCalledWith(WS, USER_ID)
  })

  it('connects the picked account under the brand owner', async () => {
    const response = await POST(req('POST', choiceCookie(), { accountId: 'spc_two' }), params)

    expect(response.status).toBe(200)
    expect(mocks.getAccount).toHaveBeenCalledWith('spc_two')
    expect(mocks.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        publisher_id: 'owner-1',
        client_workspace_id: WS,
        platform: 'linkedin',
        postforme_account_id: 'spc_two',
        connected: true,
      }),
      expect.any(Object),
    )
    expect((response as NextResponse).cookies.get('pfm_connect_choice')?.value).toBe('')
  })

  it('refuses an id the callback did not offer', async () => {
    const response = await POST(req('POST', choiceCookie(), { accountId: 'spc_a47' }), params)

    expect(response.status).toBe(400)
    expect(mocks.getAccount).not.toHaveBeenCalled()
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it('refuses an offered id that now belongs to another external id', async () => {
    mocks.getAccount.mockResolvedValue(linkedin('spc_one', 'workspace:b583593f-0000-4000-8000-000000000001'))
    const response = await POST(req('POST', choiceCookie(), { accountId: 'spc_one' }), params)

    expect(response.status).toBe(409)
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it('refuses an offered id that is now another platform or disconnected', async () => {
    mocks.getAccount.mockResolvedValue({ ...linkedin('spc_one'), status: 'disconnected' })
    expect((await POST(req('POST', choiceCookie(), { accountId: 'spc_one' }), params)).status).toBe(409)
    mocks.getAccount.mockResolvedValue({ ...linkedin('spc_one'), platform: 'facebook' })
    expect((await POST(req('POST', choiceCookie(), { accountId: 'spc_one' }), params)).status).toBe(409)
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it('refuses an edited cookie, another person\'s choice, or another brand\'s', async () => {
    const forged = Buffer.from(JSON.stringify({
      ...JSON.parse(Buffer.from(choiceCookie(), 'base64url').toString('utf8')),
      accountIds: ['spc_one', 'spc_a47'],
    })).toString('base64url')
    expect((await POST(req('POST', forged, { accountId: 'spc_a47' }), params)).status).toBe(409)
    expect((await POST(req('POST', choiceCookie({ userId: 'someone-else' }), { accountId: 'spc_one' }), params)).status).toBe(409)
    expect((await POST(req('POST', choiceCookie({ workspaceId: 'b583593f-0000-4000-8000-000000000001' }), { accountId: 'spc_one' }), params)).status).toBe(409)
    expect((await POST(req('POST', null, { accountId: 'spc_one' }), params)).status).toBe(409)
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it('re-authorizes the actor and the guest check before writing', async () => {
    mocks.resolveWorkspaceActor.mockResolvedValueOnce({ ok: false, reason: 'not_authorized' })
    expect((await POST(req('POST', choiceCookie(), { accountId: 'spc_one' }), params)).status).toBe(403)
    mocks.checkGuestConnector.mockResolvedValueOnce('refused')
    expect((await POST(req('POST', choiceCookie(), { accountId: 'spc_one' }), params)).status).toBe(403)
    mocks.checkGuestConnector.mockResolvedValueOnce('unknown')
    expect((await POST(req('POST', choiceCookie(), { accountId: 'spc_one' }), params)).status).toBe(503)
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it('writes nothing when Post for Me cannot be read', async () => {
    mocks.getAccount.mockRejectedValue(new Error('timeout'))
    expect((await POST(req('POST', choiceCookie(), { accountId: 'spc_one' }), params)).status).toBe(503)
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
})
