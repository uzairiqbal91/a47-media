/**
 * @vitest-environment node
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { EXPECTED_AGENT_TOOLS } from '@/lib/agent/tool-registry-types'
import { MCP_PUBLIC_TOOLS } from '@/lib/mcp/public-tools'
import {
  assertToolAllowed,
  filterMcpToolsForActor,
  filterMcpToolsListBody,
  MCP_AUTOMATION_TOOL_NAMES,
  MCP_B2C_TOOL_NAMES,
  MCP_TOOL_ACCESS,
  MCP_TOOL_ROLE_REFUSAL_SUFFIX,
  mcpRequestListsTools,
  mcpToolActorForPublisher,
  mcpToolCalls,
  mcpToolRequiresStaff,
  mcpToolRoleFromKind,
  McpToolAccessError,
  rolesForMcpTool,
  toolsListBodyHasStaffTool,
} from '@/lib/mcp/tool-access'

/** Staff-only ads tools (implemented; not on the B2C allowlist). */
const STAFF_ADS = ['search_ad_library', 'setup_brand_from_store'] as const
const b2c = { role: 'b2c' as const }
const staff = { role: 'staff' as const }

describe('MCP tool access', () => {
  it('keeps the current B2C tools available to B2C and staff', () => {
    const appOnly = [
      'gallery_page',
      'gallery_refresh_urls',
      'generation_status',
      'prepare_chat_photo_upload',
      'finish_chat_photo_upload',
      'reference_image_page',
    ]
    expect([...MCP_B2C_TOOL_NAMES].sort()).toEqual(
      [...MCP_PUBLIC_TOOLS.map((tool) => tool.name), ...appOnly].sort(),
    )
    expect(MCP_B2C_TOOL_NAMES).toHaveLength(30)
    expect(MCP_B2C_TOOL_NAMES).toContain('make_ad')
    expect(MCP_B2C_TOOL_NAMES).toContain('check_ad')
    expect(MCP_B2C_TOOL_NAMES).toContain('resize_ad')
    expect(MCP_B2C_TOOL_NAMES).toContain('my_brand')
    expect(MCP_B2C_TOOL_NAMES).toContain('usage_left')
    expect(MCP_B2C_TOOL_NAMES).toContain('list_workspaces')
    expect(Object.hasOwn(MCP_TOOL_ACCESS, 'make_ad')).toBe(false)
    expect(Object.hasOwn(MCP_TOOL_ACCESS, 'my_brand')).toBe(false)
    expect(Object.hasOwn(MCP_TOOL_ACCESS, 'usage_left')).toBe(false)
    expect(Object.hasOwn(MCP_TOOL_ACCESS, 'check_ad')).toBe(false)
    expect(MCP_TOOL_ACCESS.resize_ad).toEqual(['b2c', 'staff'])
    expect(mcpToolRequiresStaff('make_ad')).toBe(false)
    expect(mcpToolRequiresStaff('my_brand')).toBe(false)
    expect(mcpToolRequiresStaff('usage_left')).toBe(false)
    expect(mcpToolRequiresStaff('resize_ad')).toBe(false)
    expect(mcpToolRequiresStaff('check_ad')).toBe(false)
    for (const name of MCP_B2C_TOOL_NAMES) {
      if (name !== 'resize_ad') {
        expect(MCP_TOOL_ACCESS[name as keyof typeof MCP_TOOL_ACCESS]).toBeUndefined()
      }
      expect(mcpToolRequiresStaff(name)).toBe(false)
      expect(() => assertToolAllowed(name, b2c)).not.toThrow()
      expect(() => assertToolAllowed(name, staff)).not.toThrow()
    }
  })

  it('keeps staff ads tools and every Mission Control tool staff-only', () => {
    for (const name of STAFF_ADS) {
      expect(MCP_TOOL_ACCESS[name]).toEqual(['staff'])
      expect(mcpToolRequiresStaff(name)).toBe(true)
    }
    for (const name of EXPECTED_AGENT_TOOLS) {
      expect(MCP_TOOL_ACCESS[name]).toEqual(['staff'])
      expect(mcpToolRequiresStaff(name)).toBe(true)
      expect(MCP_B2C_TOOL_NAMES as readonly string[]).not.toContain(name)
      expect(() => assertToolAllowed(name, b2c)).toThrow(McpToolAccessError)
      expect(() => assertToolAllowed(name, staff)).not.toThrow()
    }
    expect(MCP_AUTOMATION_TOOL_NAMES).toHaveLength(8)
    for (const name of MCP_AUTOMATION_TOOL_NAMES) {
      expect(MCP_TOOL_ACCESS[name]).toEqual(['staff'])
      expect(mcpToolRequiresStaff(name)).toBe(true)
      expect(MCP_B2C_TOOL_NAMES as readonly string[]).not.toContain(name)
      expect(() => assertToolAllowed(name, b2c)).toThrow(McpToolAccessError)
      expect(() => assertToolAllowed(name, staff)).not.toThrow()
    }
  })

  it('fails closed for a name that is not on the B2C allowlist', () => {
    const deskName = EXPECTED_AGENT_TOOLS[0]
    expect(MCP_TOOL_ACCESS[deskName]).toEqual(['staff'])
    expect(() => assertToolAllowed(deskName, b2c)).toThrow(McpToolAccessError)
    expect(() => assertToolAllowed(deskName, staff)).not.toThrow()

    for (const name of ['future_unlisted_tool', 'future_desk_tool']) {
      expect(mcpToolRequiresStaff(name)).toBe(true)
      expect(() => assertToolAllowed(name, b2c)).toThrow(` ${MCP_TOOL_ROLE_REFUSAL_SUFFIX}`)
      expect(() => assertToolAllowed(name, staff)).not.toThrow()
    }
  })

  it('refuses inherited property names instead of throwing TypeError', () => {
    for (const name of ['__proto__', 'constructor', 'toString']) {
      expect(mcpToolRequiresStaff(name)).toBe(true)
      expect(() => rolesForMcpTool(name)).toThrow(McpToolAccessError)
      try {
        rolesForMcpTool(name)
      } catch (error) {
        expect(error).toBeInstanceOf(McpToolAccessError)
        expect(error).not.toBeInstanceOf(TypeError)
        expect((error as Error).message).toBe(`${name} ${MCP_TOOL_ROLE_REFUSAL_SUFFIX}`)
      }
      expect(() => assertToolAllowed(name, b2c)).toThrow(McpToolAccessError)
      expect(() => assertToolAllowed(name, staff)).toThrow(McpToolAccessError)
    }
  })

  it('hides staff-only tools from a B2C list and leaves them for staff', () => {
    const tools = [
      { name: 'start_image', description: 'Make an image' },
      { name: 'plan_ad' },
      { name: 'check_ad' },
      { name: 'search_ad_library' },
      { name: 'setup_brand_from_store' },
      { name: 'watch_video' },
      { name: 'future_desk_tool' },
    ]
    expect(filterMcpToolsForActor(tools, b2c).map((tool) => tool.name)).toEqual([
      'start_image',
      'plan_ad',
      'check_ad',
    ])
    expect(filterMcpToolsForActor(tools, staff).map((tool) => tool.name)).toEqual(tools.map((tool) => tool.name))

    const listed = { jsonrpc: '2.0', id: 1, result: { tools } }
    const sse = `event: message\ndata: ${JSON.stringify(listed)}\n\n`
    const b2cList = filterMcpToolsListBody(sse, b2c)
    const b2cTools = JSON.parse(b2cList.split('data: ')[1]).result.tools.map((tool: { name: string }) => tool.name)
    expect(b2cTools).toEqual(['start_image', 'plan_ad', 'check_ad'])
    expect(filterMcpToolsListBody(sse, staff)).toBe(sse)
    const grouped = filterMcpToolsListBody(sse, staff, 'Make an ad for this tea')
    const groupedNames = JSON.parse(grouped.split('data: ')[1]).result.tools.map((tool: { name: string }) => tool.name)
    expect(groupedNames).toEqual(['check_ad', 'plan_ad', 'search_ad_library'])
    expect(groupedNames).not.toContain('watch_video')
    expect(groupedNames).not.toContain('start_image')
    expect(toolsListBodyHasStaffTool(sse)).toBe(true)
    expect(toolsListBodyHasStaffTool('{"result":{"tools":[{"name":"start_image"}]}}')).toBe(false)
  })

  it('checks every tools/call, and refuses only the ones the role cannot use', () => {
    const body = {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'search_ad_library', arguments: {} },
    }
    expect(mcpToolCalls(body)).toEqual([{ id: 7, name: 'search_ad_library' }])
    expect(mcpToolCalls({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'start_image', arguments: {} },
    })).toEqual([{ id: 1, name: 'start_image' }])
    expect(mcpToolCalls([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_library_links' } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'check_ad' } },
    ])).toEqual([
      { id: 1, name: 'list_library_links' },
      { id: 2, name: 'check_ad' },
    ])
    expect(() => assertToolAllowed('start_image', b2c)).not.toThrow()
    expect(() => assertToolAllowed('search_ad_library', b2c)).toThrow(`search_ad_library ${MCP_TOOL_ROLE_REFUSAL_SUFFIX}`)
    expect(() => assertToolAllowed('search_ad_library', staff)).not.toThrow()
    expect(mcpRequestListsTools({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).toBe(true)
    expect(mcpRequestListsTools(body)).toBe(false)
  })

  it('treats only the staff capability as staff', () => {
    expect(mcpToolRoleFromKind('staff')).toBe('staff')
    expect(mcpToolRoleFromKind('none')).toBe('b2c')
    expect(mcpToolRoleFromKind('external')).toBe('b2c')
    expect(mcpToolRoleFromKind('unknown')).toBe('b2c')
  })

  it('reads publishers.is_staff and denies staff when the lookup fails', async () => {
    const publisherId = '33333333-3333-4333-8333-333333333333'
    const clientFor = (
      result: { data: { is_staff: boolean } | null; error: { message: string } | null },
    ) => ({
      from: (table: string) => {
        expect(table).toBe('publishers')
        return {
          select: (columns: string) => {
            expect(columns).toBe('is_staff')
            return {
              eq: (column: string, value: string) => {
                expect(column).toBe('id')
                expect(value).toBe(publisherId)
                return { maybeSingle: async () => result }
              },
            }
          },
        }
      },
    }) as unknown as SupabaseClient

    await expect(mcpToolActorForPublisher(publisherId, clientFor({
      data: { is_staff: true },
      error: null,
    }))).resolves.toEqual({ role: 'staff' })
    await expect(mcpToolActorForPublisher(publisherId, clientFor({
      data: { is_staff: false },
      error: null,
    }))).resolves.toEqual({ role: 'b2c' })
    await expect(mcpToolActorForPublisher(publisherId, clientFor({
      data: null,
      error: null,
    }))).resolves.toEqual({ role: 'b2c' })
    await expect(mcpToolActorForPublisher(publisherId, clientFor({
      data: null,
      error: { message: 'down' },
    }))).resolves.toEqual({ role: 'b2c' })

    const exploded = {
      from: () => {
        throw new Error('down')
      },
    } as unknown as SupabaseClient
    await expect(mcpToolActorForPublisher(publisherId, exploded)).resolves.toEqual({ role: 'b2c' })
  })
})
