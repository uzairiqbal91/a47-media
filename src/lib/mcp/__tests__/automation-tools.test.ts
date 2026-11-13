import type { McpServer } from '@modelcontextprotocol/server'
import { describe, expect, it } from 'vitest'
import {
  DELETE_AUTOMATION_CONFIRM_LINE,
  registerAutomationTools,
  RUN_AUTOMATION_CONFIRM_LINE,
  runAutomationTool,
} from '@/lib/mcp/automation-tools'
import { MCP_AUTOMATION_TOOL_NAMES, MCP_B2C_TOOL_NAMES, mcpToolRoleRefusal } from '@/lib/mcp/tool-access'

const WS = '11111111-1111-4111-8111-111111111111'
const AUTO = '99999999-9999-4999-8999-999999999999'
const actor = { publisherId: '22222222-2222-4222-8222-222222222222', canSpend: true }
const staff = { role: 'staff' as const }
const b2c = { role: 'b2c' as const }

describe('staff automation tools', () => {
  it('refuses B2C and keeps the tools off the B2C list', async () => {
    // 29 since ENG-2049 opened check_ad to customers. None of them is an automation tool.
    expect(MCP_B2C_TOOL_NAMES).toHaveLength(29)
    for (const name of MCP_AUTOMATION_TOOL_NAMES) {
      expect(MCP_B2C_TOOL_NAMES as readonly string[]).not.toContain(name)
      const result = await runAutomationTool(name, { workspace_id: WS }, actor, { toolActor: b2c })
      expect(result.isError).toBe(true)
      expect(result.content[0]?.text).toBe(mcpToolRoleRefusal(name))
    }
  })

  it('registers the eight tools', () => {
    const names: string[] = []
    const registerTool = ((name: string) => {
      names.push(name)
    }) as unknown as McpServer['registerTool']
    registerAutomationTools({ registerTool }, {
      actorFromAuth: () => null,
      externalSpendRefused: async () => false,
    })
    expect(names).toEqual([...MCP_AUTOMATION_TOOL_NAMES])
  })

  it('asks before a run spends usage and does not start one', async () => {
    const result = await runAutomationTool('run_automation', {
      workspace_id: WS,
      automation_id: AUTO,
    }, actor, { toolActor: staff })
    expect(result.isError).toBeUndefined()
    expect(result.content[0]?.text).toBe(RUN_AUTOMATION_CONFIRM_LINE)
  })

  it('asks before delete and does not delete', async () => {
    const result = await runAutomationTool('delete_automation', {
      workspace_id: WS,
      automation_id: AUTO,
      confirm: false,
    }, actor, { toolActor: staff })
    expect(result.content[0]?.text).toBe(DELETE_AUTOMATION_CONFIRM_LINE)
  })
})
