import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  client: {} as Record<string, unknown>,
  credits: vi.fn(async () => 10),
  sidebar: vi.fn(async () => ({ workspaces: [] })),
  createTurn: vi.fn(),
  dispatch: vi.fn(),
  archiveConversation: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => mocks.client),
  createServiceClient: vi.fn(async () => mocks.client),
}))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn(async () => mocks.client) }))
vi.mock('@/lib/agent/durable/task-store', () => ({ createAgentTurn: mocks.createTurn }))
vi.mock('@/lib/agent/durable/dispatcher', () => ({ dispatchAgentTask: mocks.dispatch }))
vi.mock('@/lib/agent/archive-conversation', () => ({ archiveConversation: mocks.archiveConversation }))
vi.mock('workflow/api', () => ({ getRun: vi.fn() }))
vi.mock('@ai-sdk/workflow', () => ({ createModelCallToUIChunkTransform: vi.fn() }))
vi.mock('ai', () => ({ createUIMessageStreamResponse: vi.fn() }))
vi.mock('@/lib/workspace/init-credits', () => ({ getCreditsWithAutoInit: mocks.credits }))
vi.mock('@/lib/clients/staff-client-list', () => ({ listStaffClientWorkspaces: mocks.sidebar }))
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NOT_FOUND') },
  redirect: (url: string) => { throw new Error(`REDIRECT:${url}`) },
}))
vi.mock('@/components/shell/AppToaster', () => ({ AppToaster: () => null }))
vi.mock('@/components/analytics/AnalyticsIdentity', () => ({ AnalyticsIdentity: () => null }))
vi.mock('@/components/workspace/WorkspaceSidebar', () => ({ WorkspaceSidebar: () => null }))
vi.mock('@/components/mission-control/MissionControlHeader', () => ({ MissionControlHeader: () => null }))
vi.mock('@/components/workspace/WorkspaceProvider', () => ({ WorkspaceProvider: () => null }))
vi.mock('@/components/workspace/WorkspaceTabs', () => ({ WorkspaceTabs: () => null }))
vi.mock('@/components/workspace/ChatPanelWrapper', () => ({ ChatPanelWrapper: () => null }))
// The workspace layout loads Fraunces (ENG-1486); next/font has no test runtime.
vi.mock('@/app/fonts', () => ({ fraunces: { variable: 'font-fraunces-var' } }))
vi.mock('@/components/dashboard/MobileTabBar', () => ({ MobileTabBar: () => null }))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({ CreditBalanceProvider: () => null }))
vi.mock('@/components/credits/CreditBalanceErrorBoundary', () => ({ CreditBalanceErrorBoundary: () => null }))
vi.mock('@/components/workspace/client-view/ClientWorkspaceShell', () => ({ ClientWorkspaceShell: () => null }))

import { GET, PATCH, DELETE } from './route'
import { GET as listWorkspaces } from '../route'
import WorkspaceLayout from '@/app/w/[workspaceId]/layout'
import { listClientWorkspaces } from '@/lib/clients/client-crud'
import { archiveWorkspace, listArchivedWorkspaces, unarchiveWorkspace } from '@/lib/clients/archive-workspace'
import { loadUnarchivedWorkspaceOwners } from '@/lib/chat-preferences/store'
import { verifyCutoverReadiness } from '@/lib/workspace/cutover-verification'
import { findPersonalWorkspaceId } from '@/lib/workspace/provision-personal-workspace'
import { POST as chat } from '@/app/api/agent/[workspaceId]/chat/route'
import { GET as conversations } from '@/app/api/agent/[workspaceId]/conversations/route'
import { POST as archiveChat } from '@/app/api/agent/[workspaceId]/conversations/[conversationId]/archive/route'
import { GET as clientDetail, PATCH as clientPatch } from '@/app/api/clients/[workspaceId]/route'

const workspaceId = '11111111-1111-4111-8111-111111111111'
const ownerId = '22222222-2222-4222-8222-222222222222'

function arrange(kind: string, actor: 'owner' | 'staff', archived = false) {
  const row = { id: workspaceId, name: 'Client', slug: 'client', created_by: ownerId,
    workspace_kind: kind, archived_at: archived ? '2026-09-01' : null, onboarding_status: 'onboarded',
    is_personal: false, is_test: false, lens_id: null, workspace_content_stats: null }
  const contentReads = vi.fn()
  const mutations = vi.fn()
  const client = {
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: actor === 'owner' ? ownerId : 'other-staff' } } })) },
    rpc: vi.fn(async () => ({ data: true, error: null })),
    from: vi.fn((table: string) => {
      let rows: Record<string, unknown>[] = table === 'client_workspaces' ? [row] : []
      let updating = false
      const result = () => {
        if (updating && rows.length) mutations()
        return { data: rows, count: rows.length, error: null }
      }
      const query = {
        select: vi.fn((columns?: string) => {
          if (columns?.includes('workspace_content_stats')) contentReads()
          return query
        }),
        eq: vi.fn((key: string, value: unknown) => { rows = rows.filter((r) => r[key] === value); return query }),
        is: vi.fn((key: string, value: unknown) => { rows = rows.filter((r) => r[key] === value); return query }),
        not: vi.fn((key: string, _op: string, value: unknown) => { rows = rows.filter((r) => r[key] !== value); return query }),
        update: vi.fn(() => { updating = true; return query }),
        order: vi.fn(() => query),
        range: vi.fn(() => query),
        single: vi.fn(async () => { const r = result(); return { data: r.data[0] ?? null, error: r.data.length ? null : { code: 'PGRST116' } } }),
        maybeSingle: vi.fn(async () => ({ data: result().data[0] ?? null, error: null })),
        then: (resolve: (value: ReturnType<typeof result>) => unknown) => Promise.resolve(result()).then(resolve),
      }
      return query
    }),
  }
  mocks.client = client
  return { client, contentReads, mutations }
}

beforeEach(() => vi.clearAllMocks())

describe('production workspace isolation with real actor resolvers', () => {
  it.each(['owner', 'staff'] as const)('denies forged preview chat, reads and mutations from %s through both real resolvers', async (actor) => {
    const { client, mutations } = arrange('mission_control_preview', actor)
    for (const handler of [chat, conversations, archiveChat, clientDetail, clientPatch]) {
      const request = new Request('http://localhost/api', { method: 'POST', body: '{invalid attachments' }) as NextRequest
      const json = vi.spyOn(request, 'json')
      const response = await handler(request, { params: Promise.resolve({ workspaceId, conversationId: 'conversation' }) })
      expect(response.status).toBe(403)
      expect(json).not.toHaveBeenCalled()
    }
    expect(client.from.mock.calls.every(([table]) => table === 'client_workspaces')).toBe(true)
    expect(mutations).not.toHaveBeenCalled()
    expect(mocks.createTurn).not.toHaveBeenCalled()
    expect(mocks.dispatch).not.toHaveBeenCalled()
    expect(mocks.archiveConversation).not.toHaveBeenCalled()
  })

  it.each(['owner', 'staff'] as const)('denies /w preview access to %s before credits, sidebar or content', async (actor) => {
    const { contentReads } = arrange('mission_control_preview', actor)
    await expect(WorkspaceLayout({ children: null, params: Promise.resolve({ workspaceId }) })).rejects.toThrow('NOT_FOUND')
    expect(mocks.credits).not.toHaveBeenCalled()
    expect(mocks.sidebar).not.toHaveBeenCalled()
    expect(contentReads).not.toHaveBeenCalled()
  })

  it.each(['owner', 'staff'] as const)('denies GET/PATCH/DELETE preview access to %s before content or writes', async (actor) => {
    const { contentReads, mutations } = arrange('mission_control_preview', actor)
    for (const handler of [GET, PATCH, DELETE]) {
      const request = new Request('http://localhost/api/workspaces/' + workspaceId, { method: 'POST', body: '{invalid' })
      const json = vi.spyOn(request, 'json')
      const response = await handler(request as NextRequest, { params: Promise.resolve({ id: workspaceId }) })
      expect([403, 404]).toContain(response.status)
      expect(json).not.toHaveBeenCalled()
    }
    expect(contentReads).not.toHaveBeenCalled()
    expect(mutations).not.toHaveBeenCalled()
  })

  it.each(['owner', 'staff'] as const)('preserves standard detail, layout, PATCH and DELETE for %s', async (actor) => {
    const { mutations } = arrange('standard', actor)
    const params = { params: Promise.resolve({ id: workspaceId }) }
    const request = new Request('http://localhost/api', { method: 'POST', body: JSON.stringify({ name: 'Updated' }) }) as NextRequest
    expect((await GET(request, params)).status).toBe(200)
    expect(await WorkspaceLayout({ children: null, params: Promise.resolve({ workspaceId }) })).toBeTruthy()
    expect(mocks.credits).toHaveBeenCalledTimes(1)
    expect((await PATCH(request, params)).status).toBe(200)
    expect((await DELETE(request, params)).status).toBe(200)
    expect(mutations).toHaveBeenCalledTimes(2)
  })

  it('hides previews from workspace API and client CRUD selectors', async () => {
    const { client } = arrange('mission_control_preview', 'staff')
    expect(await (await listWorkspaces()).json()).toEqual({ workspaces: [] })
    expect(await listClientWorkspaces(client as never)).toEqual([])
  })

  it('hides archived previews and refuses normal unarchive', async () => {
    const { client, mutations } = arrange('mission_control_preview', 'staff', true)
    expect(await listArchivedWorkspaces(client as never)).toEqual([])
    expect(await unarchiveWorkspace(client as never, { workspaceId, actorUserId: ownerId }))
      .toEqual({ status: 'not_found' })
    expect(mutations).not.toHaveBeenCalled()
  })

  it('refuses normal archival of a preview anchor', async () => {
    const { client, mutations } = arrange('mission_control_preview', 'staff')
    expect(await archiveWorkspace(client as never, { workspaceId, actorUserId: ownerId }))
      .toEqual({ status: 'not_found' })
    expect(mutations).not.toHaveBeenCalled()
  })

  it('excludes preview anchors from background chat preference work', async () => {
    const { client } = arrange('mission_control_preview', 'staff')
    expect(await loadUnarchivedWorkspaceOwners(client as never)).toEqual([])
  })

  it('excludes preview anchors from migration readiness counts', async () => {
    const { client } = arrange('mission_control_preview', 'staff')
    expect((await verifyCutoverReadiness(client as never)).workspaceCount).toBe(0)
  })

  it('requires standard kind when resolving a personal workspace', async () => {
    const { client } = arrange('mission_control_preview', 'owner')
    await findPersonalWorkspaceId(client as never, ownerId)
    const queries = client.from.mock.results.map((result) => result.value)
    expect(queries[0].eq).toHaveBeenCalledWith('workspace_kind', 'standard')
  })
})
