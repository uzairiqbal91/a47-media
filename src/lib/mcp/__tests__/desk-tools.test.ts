/**
 * @vitest-environment node
 */
import type { McpServer } from '@modelcontextprotocol/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { getAgentToolRegistration, type AgentToolName } from '@/lib/agent/tool-registry'
import { registerDeskTools, runDeskTool } from '@/lib/mcp/desk-tools'
import { CANNOT_SPEND, RECONNECT_FOR_WRITE } from '@/lib/mcp/start-media'
import { MCP_DESK_TOOLS } from '@/lib/mcp/public-tools'
import { LINK_SERVER_ERROR } from '@/lib/mcp/b2c-media-links'
import { MCP_B2C_TOOL_NAMES, MCP_TOOL_ACCESS, mcpToolRoleRefusal } from '@/lib/mcp/tool-access'

const WORKSPACE = '11111111-1111-4111-8111-111111111111'
const ACTOR = '22222222-2222-4222-8222-222222222222'
const staff = { role: 'staff' as const }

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
      expect(config.description).toContain('workspace_id')
      expect(config.description).toContain('does not publish')
      expect(config.inputSchema?.shape?.workspace_id).toBeTruthy()
    }) as unknown as McpServer['registerTool']
    registerDeskTools({ registerTool }, {
      actorFromAuth: () => null,
      externalSpendRefused: async () => false,
    })
    expect(names).toEqual(MCP_DESK_TOOLS.map((tool) => tool.name))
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
      {},
      { publisherId: ACTOR, canSpend: true },
      { externalSpendRefused: async () => false, execute, toolActor: staff },
    )
    expect(noWorkspace.content[0]?.text).toBe('Name the brand workspace.')
    expect(execute).not.toHaveBeenCalled()
  })
})
