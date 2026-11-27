/**
 * @vitest-environment node
 */
import type { McpServer } from '@modelcontextprotocol/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getAgentToolRegistration, type AgentToolName } from '@/lib/agent/tool-registry'
import {
  GET_STILLS_RESULT_TOOL,
  GET_WATCH_RESULT_TOOL,
  STILLS_OFF_TEXT,
  STILLS_RUNNING_TEXT,
  WATCH_GONE_TEXT,
  WATCH_RUNNING_TEXT,
  registerDeskTools,
  runDeskTool,
  runWatchResult,
} from '@/lib/mcp/desk-tools'
import { readMcpWatch, startMcpWatch } from '@/lib/mcp/watch-jobs'
import { CANNOT_SPEND, RECONNECT_FOR_WRITE } from '@/lib/mcp/start-media'
import { MCP_DESK_TOOLS } from '@/lib/mcp/public-tools'
import { NAME_THE_WORKSPACE } from '@/lib/mcp/account-workspaces'
import { LINK_SERVER_ERROR } from '@/lib/mcp/b2c-media-links'
import { MCP_B2C_TOOL_NAMES, MCP_TOOL_ACCESS, mcpToolRoleRefusal } from '@/lib/mcp/tool-access'
import { mcpWorkspaceLockedRefusal } from '@/lib/clients/onboarding-copy'
import { resolveWorkspaceActor, type WorkspaceActorRow } from '@/lib/workspace/resolve-workspace-actor'

const WORKSPACE = '11111111-1111-4111-8111-111111111111'
const ACTOR = '22222222-2222-4222-8222-222222222222'
const staff = { role: 'staff' as const }
const WATCH_ID = '33333333-3333-4333-8333-333333333333'

vi.mock('@/lib/mcp/watch-jobs', () => ({
  startMcpWatch: vi.fn(),
  readMcpWatch: vi.fn(),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn(actual.resolveWorkspaceActor) }
})

beforeEach(() => {
  vi.mocked(startMcpWatch).mockReset()
  vi.mocked(readMcpWatch).mockReset()
})

describe('MCP desk tools', () => {
  it('uses each Mission Control tool schema, and spends only when that tool charges', () => {
    for (const tool of MCP_DESK_TOOLS) {
      const registration = getAgentToolRegistration(tool.name)
      expect(registration, tool.name).toBeTruthy()
      expect(tool.spends).toBe((registration?.maxCredits ?? 0) > 0)
      expect(MCP_TOOL_ACCESS[tool.name]).toEqual(['staff'])
      expect(MCP_B2C_TOOL_NAMES as readonly string[]).not.toContain(tool.name)
    }
  })

  it('registers each desk tool with workspace_id and does not publish', () => {
    const names: string[] = []
    // registerTool is an overloaded generic. This stub only records the name and schema.
    const registerTool = ((
      name: string,
      config: {
        description?: string
        inputSchema?: { shape?: Record<string, unknown> }
      },
    ) => {
      names.push(name)
      if (name === GET_WATCH_RESULT_TOOL) {
        expect(config.description).toContain('24 hours')
        expect(config.inputSchema?.shape?.watch_id).toBeTruthy()
        return
      }
      expect(config.description).toContain('workspace_id')
      expect(config.description).toContain('does not publish')
      expect(config.inputSchema?.shape?.workspace_id).toBeTruthy()
      if (name === 'watch_video') expect(config.description).toContain('get_watch_result')
    }) as unknown as McpServer['registerTool']
    registerDeskTools({ registerTool }, {
      actorFromAuth: () => null,
      externalSpendRefused: async () => false,
      stillsEnabled: () => false,
    })
    expect(names).toEqual([
      ...MCP_DESK_TOOLS.map((tool) => tool.name).filter((name) => name !== 'find_video_stills'),
      GET_WATCH_RESULT_TOOL,
    ])
  })

  it('ENG-2358: registers find_video_stills and get_stills_result only when stills are switched on', () => {
    const described = new Map<string, string>()
    const registerTool = ((name: string, config: { description?: string }) => {
      described.set(name, config.description ?? '')
    }) as unknown as McpServer['registerTool']
    registerDeskTools({ registerTool }, { actorFromAuth: () => null, externalSpendRefused: async () => false, stillsEnabled: () => true })
    expect([...described.keys()]).toEqual([...MCP_DESK_TOOLS.map((tool) => tool.name), GET_WATCH_RESULT_TOOL, GET_STILLS_RESULT_TOOL])
    expect(described.get('find_video_stills')).toContain('get_stills_result')
    expect(described.get('find_video_stills')).toContain("person's own request")
    expect(described.get(GET_STILLS_RESULT_TOOL)).toContain('24 hours')
  })

  it('calls the Mission Control executor for this person and this workspace', async () => {
    const execute = vi.fn<(
      toolName: AgentToolName,
      toolArgs: Record<string, unknown>,
      workspaceId: string,
      userId: string,
      serviceClient: SupabaseClient,
    ) => Promise<{ success: boolean; data?: unknown; error?: string }>>(
      async () => ({ success: true, data: { status: 'ok', posts: 1 } }),
    )
    const result = await runDeskTool(
      'read_social_post',
      { workspace_id: WORKSPACE, url: 'https://x.com/a47/status/1' },
      { publisherId: ACTOR, canSpend: false },
      {
        externalSpendRefused: async () => false,
        execute,
        serviceClient: {} as SupabaseClient,
        toolActor: staff,
      },
    )
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute.mock.calls[0]?.[0]).toBe('read_social_post')
    expect(execute.mock.calls[0]?.[1]).toEqual({ url: 'https://x.com/a47/status/1' })
    expect(execute.mock.calls[0]?.[2]).toBe(WORKSPACE)
    expect(execute.mock.calls[0]?.[3]).toBe(ACTOR)
    expect(result.content[0]?.text).toContain('"status":"ok"')
    expect(result.isError).toBeUndefined()
  })

  it('refuses a B2C actor before the executor', async () => {
    const execute = vi.fn()
    const result = await runDeskTool(
      'search_articles',
      { workspace_id: WORKSPACE, keywords: 'tea' },
      { publisherId: ACTOR, canSpend: true },
      { externalSpendRefused: async () => false, execute, toolActor: { role: 'b2c' } },
    )
    expect(execute).not.toHaveBeenCalled()
    expect(result.isError).toBe(true)
    expect(result.content[0]?.text).toBe(mcpToolRoleRefusal('search_articles'))
  })

  it('refuses a usage tool when the key cannot spend, and when the person is review-only', async () => {
    const execute = vi.fn()
    const readOnly = await runDeskTool(
      'watch_video',
      { workspace_id: WORKSPACE, url: 'https://www.youtube.com/watch?v=abc' },
      { publisherId: ACTOR, canSpend: false },
      { externalSpendRefused: async () => false, execute, toolActor: staff },
    )
    expect(readOnly.content[0]?.text).toBe(RECONNECT_FOR_WRITE)
    expect(execute).not.toHaveBeenCalled()

    const reviewOnly = await runDeskTool(
      'research_topic',
      { workspace_id: WORKSPACE, topic: 'tea harvest' },
      { publisherId: ACTOR, canSpend: true },
      { externalSpendRefused: async () => true, execute, toolActor: staff },
    )
    expect(reviewOnly.content[0]?.text).toBe(CANNOT_SPEND)
    expect(execute).not.toHaveBeenCalled()
  })

  it('fails closed without a signed-in person or a workspace', async () => {
    const execute = vi.fn()
    const signedOut = await runDeskTool(
      'search_articles',
      { workspace_id: WORKSPACE, keywords: 'tea' },
      null,
      { externalSpendRefused: async () => false, execute },
    )
    expect(signedOut.isError).toBe(true)
    expect(signedOut.content[0]?.text).toBe(LINK_SERVER_ERROR)

    const noWorkspace = await runDeskTool(
      'get_workspace_status',
      { workspace_id: 'not-a-workspace' },
      { publisherId: ACTOR, canSpend: true },
      { externalSpendRefused: async () => false, execute, toolActor: staff },
    )
    expect(noWorkspace.isError).toBeUndefined()
    expect(noWorkspace.content[0]?.text).toBe(NAME_THE_WORKSPACE)
    expect(execute).not.toHaveBeenCalled()
  })

  it('does not pick a workspace or spend when the user lookup fails', async () => {
    const client = {
      from() {
        const chain = {
          select() { return chain },
          eq() { return chain },
          is() { return chain },
          in() { return chain },
          then(onFulfilled: (value: { data: unknown[]; error: null }) => unknown) {
            return Promise.resolve({
              data: [{
                id: WORKSPACE,
                name: 'Tea',
                onboarding_status: 'onboarded',
                is_personal: true,
              }],
              error: null,
            }).then(onFulfilled)
          },
        }
        return chain
      },
      auth: {
        admin: {
          getUserById: async () => ({ data: { user: null }, error: { message: 'lookup down' } }),
        },
      },
    }
    const result = await runDeskTool(
      'watch_video',
      { url: 'https://www.youtube.com/watch?v=abc' },
      { publisherId: ACTOR, canSpend: true },
      {
        externalSpendRefused: async () => false,
        serviceClient: client as unknown as SupabaseClient,
        toolActor: staff,
        origin: 'http://localhost:3000',
      },
    )
    expect(result.isError).toBe(true)
    expect(result.content[0]?.text).toBe('Could not read workspaces. Try again.')
    expect(startMcpWatch).not.toHaveBeenCalled()
  })

  it('says a spend key cannot spend before it asks for a bad workspace id', async () => {
    const readOnly = await runDeskTool(
      'watch_video',
      { workspace_id: 'not-a-workspace', url: 'https://www.youtube.com/watch?v=abc' },
      { publisherId: ACTOR, canSpend: false },
      { externalSpendRefused: async () => false, toolActor: staff },
    )
    expect(readOnly.content[0]?.text).toBe(RECONNECT_FOR_WRITE)
    expect(startMcpWatch).not.toHaveBeenCalled()

    const reviewOnly = await runDeskTool(
      'watch_video',
      { workspace_id: 'not-a-workspace', url: 'https://www.youtube.com/watch?v=abc' },
      { publisherId: ACTOR, canSpend: true },
      { externalSpendRefused: async () => true, toolActor: staff },
    )
    expect(reviewOnly.content[0]?.text).toBe(CANNOT_SPEND)
    expect(startMcpWatch).not.toHaveBeenCalled()

    const named = await runDeskTool(
      'watch_video',
      { workspace_id: 'not-a-workspace', url: 'https://www.youtube.com/watch?v=abc' },
      { publisherId: ACTOR, canSpend: true },
      { externalSpendRefused: async () => false, toolActor: staff },
    )
    expect(named.isError).toBeUndefined()
    expect(named.content[0]?.text).toBe(NAME_THE_WORKSPACE)
    expect(startMcpWatch).not.toHaveBeenCalled()
  })

  it('uses the account workspace when workspace_id is left out', async () => {
    const execute = vi.fn<(
      toolName: AgentToolName,
      toolArgs: Record<string, unknown>,
      workspaceId: string,
      userId: string,
      serviceClient: SupabaseClient,
    ) => Promise<{ success: boolean; data?: unknown; error?: string }>>(
      async () => ({ success: true, data: { status: 'ok' } }),
    )
    const result = await runDeskTool(
      'get_workspace_status',
      {},
      { publisherId: ACTOR, canSpend: true },
      {
        externalSpendRefused: async () => false,
        execute,
        serviceClient: {} as SupabaseClient,
        toolActor: staff,
        origin: 'http://localhost:3000',
        pickWorkspace: async () => ({ ok: true, workspaceId: WORKSPACE, line: `Using Tea (${WORKSPACE}).` }),
      },
    )
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute.mock.calls[0]?.[2]).toBe(WORKSPACE)
    expect(result.content[0]?.text).toBe(`Using Tea (${WORKSPACE}).\n{"status":"ok"}`)
  })

  it('asks which workspace when several have no personal default', async () => {
    const execute = vi.fn()
    const message = `This account is on more than one workspace. Which one?\n- North (${WORKSPACE})`
    const result = await runDeskTool(
      'get_workspace_status',
      {},
      { publisherId: ACTOR, canSpend: true },
      {
        externalSpendRefused: async () => false,
        execute,
        serviceClient: {} as SupabaseClient,
        toolActor: staff,
        pickWorkspace: async () => ({ ok: false, message, isError: false }),
      },
    )
    expect(execute).not.toHaveBeenCalled()
    expect(result.isError).toBeUndefined()
    expect(result.content[0]?.text).toBe(message)
  })

  it('ENG-2034: runs watch_video as a kept watch, charged under the watch id', async () => {
    const execute = vi.fn(async () => ({ success: true, data: { transcript: 'hello' } }))
    vi.mocked(startMcpWatch).mockImplementation(async (input) => {
      await input.run(WATCH_ID)
      return { kind: 'running', id: WATCH_ID }
    })
    const result = await runDeskTool(
      'watch_video',
      { workspace_id: WORKSPACE, url: 'https://www.youtube.com/watch?v=abc' },
      { publisherId: ACTOR, canSpend: true },
      {
        externalSpendRefused: async () => false,
        execute,
        serviceClient: {} as SupabaseClient,
        toolActor: staff,
        schedule: () => {},
      },
    )
    expect(result.content[0]?.text).toBe(WATCH_RUNNING_TEXT(WATCH_ID))
    expect(result.content[0]?.text).toContain('get_watch_result')
    const input = vi.mocked(startMcpWatch).mock.calls[0]?.[0]
    expect(input?.workspaceId).toBe(WORKSPACE)
    expect(input?.publisherId).toBe(ACTOR)
    expect(input?.args).toEqual({ url: 'https://www.youtube.com/watch?v=abc' })
    expect(execute).toHaveBeenCalledWith(
      'watch_video',
      { url: 'https://www.youtube.com/watch?v=abc' },
      WORKSPACE,
      ACTOR,
      expect.anything(),
      null,
      { watchIdempotencyKey: WATCH_ID, surface: 'mcp' },
    )
  })

  it('ENG-2450: an owner on their own onboarding brand is told to finish it, not "access denied"', async () => {
    vi.mocked(startMcpWatch).mockImplementation(async (input) => {
      const allowed = await input.canUse()
      return allowed.ok ? { kind: 'running', id: WATCH_ID } : { kind: 'refused', message: allowed.message }
    })
    const watch = () => runDeskTool(
      'watch_video',
      { workspace_id: WORKSPACE, url: 'https://www.youtube.com/watch?v=abc' },
      { publisherId: ACTOR, canSpend: true },
      { externalSpendRefused: async () => false, serviceClient: {} as SupabaseClient, toolActor: staff, schedule: () => {} },
    )
    const locked = { id: WORKSPACE, name: 'Wick & Key', onboarding_status: 'onboarding' } as WorkspaceActorRow
    vi.mocked(resolveWorkspaceActor).mockResolvedValueOnce({ ok: false, reason: 'not_onboarded', workspace: locked })
    const own = await watch()
    expect(resolveWorkspaceActor).toHaveBeenLastCalledWith(WORKSPACE, ACTOR, expect.anything(), { requireOnboarded: true })
    expect(own.content[0]?.text).toBe(mcpWorkspaceLockedRefusal('Wick & Key'))
    expect(own.content[0]?.text).toContain('set_up_brand_voice')

    // A stranger learns nothing: a missing workspace and someone else's read the same.
    vi.mocked(resolveWorkspaceActor).mockResolvedValueOnce({ ok: false, reason: 'workspace_not_found' })
    const missing = await watch()
    vi.mocked(resolveWorkspaceActor).mockResolvedValueOnce({ ok: false, reason: 'not_authorized' })
    const notYours = await watch()
    expect(missing.content[0]?.text).toBe('Workspace not found or access denied.')
    expect(notYours.content[0]?.text).toBe(missing.content[0]?.text)
  })

  it('ENG-2450: with the real workspace check, only the owner of an onboarding brand hears it is onboarding', async () => {
    const OWNER = '44444444-4444-4444-8444-444444444444'
    const row = {
      id: WORKSPACE, workspace_kind: 'standard', name: 'Wick & Key', slug: 'wick-key', created_by: OWNER,
      lens_id: null, brand_kit_id: null, agent_config: {}, archived_at: null, onboarding_status: 'onboarding',
      content_language: null, content_languages: null, is_personal: false, origin: 'chat',
    }
    const query = { select: () => query, eq: () => query, is: () => query, single: async () => ({ data: row, error: null }) }
    const db = {
      from: () => query,
      rpc: async () => ({ data: false, error: null }),
      auth: { admin: { getUserById: async () => ({ data: { user: null }, error: { message: 'no user' } }) } },
    } as unknown as SupabaseClient
    vi.mocked(startMcpWatch).mockImplementation(async (input) => {
      const allowed = await input.canUse()
      return allowed.ok ? { kind: 'running', id: WATCH_ID } : { kind: 'refused', message: allowed.message }
    })
    const watchAs = (publisherId: string) => runDeskTool(
      'watch_video',
      { workspace_id: WORKSPACE, url: 'https://www.youtube.com/watch?v=abc' },
      { publisherId, canSpend: true },
      { externalSpendRefused: async () => false, serviceClient: db, toolActor: staff, schedule: () => {} },
    )
    expect((await watchAs(OWNER)).content[0]?.text).toBe(mcpWorkspaceLockedRefusal('Wick & Key'))
    expect((await watchAs(ACTOR)).content[0]?.text).toBe('Workspace not found or access denied.')
  })

  it('ENG-2034: a read-only key still cannot start a watch', async () => {
    const result = await runDeskTool(
      'watch_video',
      { workspace_id: WORKSPACE, url: 'https://www.youtube.com/watch?v=abc' },
      { publisherId: ACTOR, canSpend: false },
      { externalSpendRefused: async () => false, toolActor: staff },
    )
    expect(result.content[0]?.text).toBe(RECONNECT_FOR_WRITE)
    expect(startMcpWatch).not.toHaveBeenCalled()
  })

  it('ENG-2034: get_watch_result is staff only, needs a watch id, and re-checks the workspace', async () => {
    const b2c = await runWatchResult({ watch_id: WATCH_ID }, { publisherId: ACTOR, canSpend: true }, { toolActor: { role: 'b2c' } })
    expect(b2c.isError).toBe(true)
    expect(b2c.content[0]?.text).toBe(mcpToolRoleRefusal(GET_WATCH_RESULT_TOOL))

    const noId = await runWatchResult({ watch_id: 'nope' }, { publisherId: ACTOR, canSpend: true }, { toolActor: staff })
    expect(noId.content[0]?.text).toContain('watch_id')
    expect(readMcpWatch).not.toHaveBeenCalled()

    const canUseWorkspace = vi.fn(async () => ({ ok: false as const, message: 'no' }))
    vi.mocked(readMcpWatch).mockImplementation(async (input) => (
      (await input.canUse(WORKSPACE)) ? { kind: 'running', id: WATCH_ID } : { kind: 'gone' }
    ))
    const denied = await runWatchResult(
      { watch_id: WATCH_ID },
      { publisherId: ACTOR, canSpend: false },
      { toolActor: staff, serviceClient: {} as SupabaseClient, canUseWorkspace },
    )
    expect(canUseWorkspace).toHaveBeenCalledWith(WORKSPACE, ACTOR, expect.anything())
    expect(denied.content[0]?.text).toBe(WATCH_GONE_TEXT)

    const signedOut = await runWatchResult({ watch_id: WATCH_ID }, null)
    expect(signedOut.isError).toBe(true)
  })

  it('ENG-2034: get_watch_result returns a finished answer', async () => {
    vi.mocked(readMcpWatch).mockResolvedValue({ kind: 'answer', id: WATCH_ID, data: { transcript: 'hello' }, workspaceId: WORKSPACE })
    const done = await runWatchResult(
      { watch_id: WATCH_ID },
      { publisherId: ACTOR, canSpend: false },
      { toolActor: staff, serviceClient: {} as SupabaseClient, canUseWorkspace: async () => ({ ok: true }) },
    )
    expect(done.content[0]?.text).toBe('{"transcript":"hello"}')
  })

  it('ENG-2358: find_video_stills is refused, before anything runs, while it is switched off', async () => {
    const execute = vi.fn()
    const result = await runDeskTool(
      'find_video_stills',
      { workspace_id: WORKSPACE, url: 'https://www.instagram.com/p/DZuzOD7MyNT/' },
      { publisherId: ACTOR, canSpend: true },
      { externalSpendRefused: async () => false, execute, toolActor: staff, stillsEnabled: () => false },
    )
    expect(result.content[0]?.text).toBe(STILLS_OFF_TEXT)
    expect(startMcpWatch).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalled()
  })

  it('ENG-2358: runs find_video_stills as a kept run, charged under its stills id', async () => {
    const execute = vi.fn(async () => ({ success: true, data: { stills: 6 } }))
    vi.mocked(startMcpWatch).mockImplementation(async (input) => {
      await input.run(WATCH_ID)
      return { kind: 'running', id: WATCH_ID }
    })
    const url = 'https://www.instagram.com/p/DZuzOD7MyNT/'
    const result = await runDeskTool(
      'find_video_stills',
      { workspace_id: WORKSPACE, url },
      { publisherId: ACTOR, canSpend: true },
      { externalSpendRefused: async () => false, execute, serviceClient: {} as SupabaseClient, toolActor: staff, schedule: () => {}, stillsEnabled: () => true },
    )
    expect(result.content[0]?.text).toBe(STILLS_RUNNING_TEXT(WATCH_ID))
    expect(vi.mocked(startMcpWatch).mock.calls[0]?.[0]?.tool).toBe('find_video_stills')
    expect(execute).toHaveBeenCalledWith('find_video_stills', { url }, WORKSPACE, ACTOR, expect.anything(), null, { stillsIdempotencyKey: WATCH_ID, surface: 'mcp' })
  })

  it('ENG-2358: answers with fresh one-hour links, and only for stills under the row\'s own workspace', async () => {
    const own = `chat-stills/${WORKSPACE}/abcdef0123456789/still-3.jpg`
    const other = 'chat-stills/99999999-9999-4999-8999-999999999999/abcdef0123456789/still-5.jpg'
    const createSignedUrls = vi.fn(async (paths: string[], seconds: number) => ({
      data: paths.map((path) => ({ path, signedUrl: `https://signed.example/${path}?ttl=${seconds}` })),
      error: null,
    }))
    const service = { storage: { from: vi.fn(() => ({ createSignedUrls })) } } as unknown as SupabaseClient
    vi.mocked(readMcpWatch).mockResolvedValue({
      kind: 'answer',
      id: WATCH_ID,
      workspaceId: WORKSPACE,
      data: { stills: 2, requested: 6, refunded: true, paths: [{ path: own, at: 3.6 }, { path: other, at: 5 }] },
    })
    const result = await runWatchResult(
      { stills_id: WATCH_ID },
      { publisherId: ACTOR, canSpend: false },
      { toolActor: staff, serviceClient: service, canUseWorkspace: async () => ({ ok: true }) },
      'find_video_stills',
    )
    expect(vi.mocked(readMcpWatch).mock.calls[0]?.[0]?.tool).toBe('find_video_stills')
    expect(createSignedUrls).toHaveBeenCalledWith([own], 3600)
    const body = JSON.parse(result.content[0]?.text ?? '{}')
    expect(body).toMatchObject({ stills_id: WATCH_ID, stills: 1, requested: 6, refunded: true })
    expect(body.links).toEqual([{ atSeconds: 3, url: `https://signed.example/${own}?ttl=3600` }])
    expect(result.content[0]?.text).not.toContain(other)
  })

  it('ENG-2358: get_stills_result is staff only and needs a stills id', async () => {
    const b2c = await runWatchResult({ stills_id: WATCH_ID }, { publisherId: ACTOR, canSpend: true }, { toolActor: { role: 'b2c' } }, 'find_video_stills')
    expect(b2c.content[0]?.text).toBe(mcpToolRoleRefusal(GET_STILLS_RESULT_TOOL))
    const noId = await runWatchResult({ watch_id: WATCH_ID }, { publisherId: ACTOR, canSpend: true }, { toolActor: staff }, 'find_video_stills')
    expect(noId.content[0]?.text).toContain('stills_id')
    expect(readMcpWatch).not.toHaveBeenCalled()
  })
})
