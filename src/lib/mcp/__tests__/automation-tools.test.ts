import type { McpServer } from '@modelcontextprotocol/server'
import { describe, expect, it } from 'vitest'
import { NAME_THE_WORKSPACE } from '@/lib/mcp/account-workspaces'
import {
  DELETE_AUTOMATION_CONFIRM_LINE,
  dispatchAutomationTool,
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
    // 30: staging B2C 29, plus list_workspaces. None of them is an automation tool.
    expect(MCP_B2C_TOOL_NAMES).toHaveLength(30)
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

  it('uses the account workspace when workspace_id is left out', async () => {
    const result = await dispatchAutomationTool('run_automation', {
      automation_id: AUTO,
    }, actor, {
      toolActor: staff,
      origin: 'http://localhost:3000',
      serviceClient: {} as never,
      pickWorkspace: async () => ({ ok: true, workspaceId: WS, line: `Using Tea (${WS}).` }),
    })
    expect(result.content[0]?.text).toBe(`Using Tea (${WS}).\n${RUN_AUTOMATION_CONFIRM_LINE}`)
  })

  it('keeps an explicit workspace id and still asks before a run', async () => {
    const result = await dispatchAutomationTool('run_automation', {
      workspace_id: WS,
      automation_id: AUTO,
    }, actor, {
      toolActor: staff,
      pickWorkspace: async () => {
        throw new Error('explicit id does not list workspaces')
      },
    })
    expect(result.content[0]?.text).toBe(RUN_AUTOMATION_CONFIRM_LINE)
  })

  it('asks which workspace when several have no personal default', async () => {
    const message = `This account is on more than one workspace. Which one?\n- North (${WS})`
    const result = await dispatchAutomationTool('list_automations', {}, actor, {
      toolActor: staff,
      origin: 'http://localhost:3000',
      serviceClient: {} as never,
      pickWorkspace: async () => ({ ok: false, message, isError: false }),
    })
    expect(result.isError).toBeUndefined()
    expect(result.content[0]?.text).toBe(message)
  })

  it('keeps the old reply for a bad workspace id', async () => {
    const result = await dispatchAutomationTool('list_automations', {
      workspace_id: 'not-a-workspace',
    }, actor, { toolActor: staff })
    expect(result.isError).toBeUndefined()
    expect(result.content[0]?.text).toBe(NAME_THE_WORKSPACE)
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
