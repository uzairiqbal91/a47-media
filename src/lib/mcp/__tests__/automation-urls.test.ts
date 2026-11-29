import { NextResponse } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/automation/manage', async () => {
  const actual = await vi.importActual<typeof import('@/lib/automation/manage')>('@/lib/automation/manage')
  return {
    ...actual,
    listAutomations: vi.fn(),
    getAutomation: vi.fn(),
    createAutomation: vi.fn(),
    updateAutomation: vi.fn(),
    setAutomationStatus: vi.fn(),
    deleteAutomation: vi.fn(),
    readAutomationResult: vi.fn(),
    prepareAutomationRun: vi.fn(),
    resolveAutomationTimezone: vi.fn(async () => ({ timezone: 'UTC', usedUtcFallback: false })),
  }
})

import {
  createAutomation,
  deleteAutomation,
  getAutomation,
  listAutomations,
  prepareAutomationRun,
  readAutomationResult,
  setAutomationStatus,
  updateAutomation,
} from '@/lib/automation/manage'
import { runAutomationTool } from '@/lib/mcp/automation-tools'
import { MCP_AUTOMATION_TOOL_NAMES, MCP_B2C_TOOL_NAMES } from '@/lib/mcp/tool-access'

const WS = '22222222-2222-4222-8222-222222222222'
const AUTO = '99999999-9999-4999-8999-999999999999'
const GEN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const actor = { publisherId: '11111111-1111-4111-8111-111111111111', canSpend: true }
const staff = { role: 'staff' as const }

const row = {
  id: AUTO,
  name: 'Daily',
  status: 'active',
  client_workspace_id: WS,
  schedule_type: 'daily',
  timezone: 'UTC',
  run_count: 0,
  output_type: 'post',
}

const pageUrl = `https://stg.a47media.com/w/${WS}/automations?automation=${AUTO}`

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXT_PUBLIC_APP_URL = 'https://stg.a47media.com'
})

function textOf(result: { content: Array<{ text: string }> }): string {
  return result.content[0]?.text ?? ''
}

describe('automation tool links', () => {
  it('keeps automations off the B2C list', () => {
    // 30: staging B2C 29, plus list_workspaces.
    expect(MCP_B2C_TOOL_NAMES).toHaveLength(30)
    expect(MCP_AUTOMATION_TOOL_NAMES).toHaveLength(8)
    for (const name of MCP_AUTOMATION_TOOL_NAMES) {
      expect(MCP_B2C_TOOL_NAMES as readonly string[]).not.toContain(name)
    }
  })

  it('puts automation_url on every tool reply', async () => {
    vi.mocked(listAutomations).mockResolvedValue(NextResponse.json({ automations: [row] }))
    vi.mocked(getAutomation).mockResolvedValue(NextResponse.json({ automation: row }))
    vi.mocked(createAutomation).mockResolvedValue(NextResponse.json({ automation: row }))
    vi.mocked(updateAutomation).mockResolvedValue(NextResponse.json({ automation: row }))
    vi.mocked(setAutomationStatus).mockResolvedValue(NextResponse.json({ automation: row }))
    vi.mocked(deleteAutomation).mockResolvedValue(NextResponse.json({ success: true }))
    vi.mocked(readAutomationResult).mockResolvedValue(NextResponse.json({
      result: {
        id: AUTO,
        automation_url: pageUrl,
        result_url: `https://stg.a47media.com/w/${WS}/library?piece=draft-1`,
      },
    }))
    vi.mocked(prepareAutomationRun).mockResolvedValue({
      ok: true,
      execute: async () => ({ taskId: null, generationId: GEN, error: null }),
    })

    const serviceClient = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                output_type: 'post',
                client_workspace_id: WS,
                ad_template: null,
                ad_style: null,
                ad_duration_sec: null,
              },
              error: null,
            }),
          }),
        }),
      }),
    }
    const deps = { toolActor: staff, serviceClient: serviceClient as never }
    const list = await runAutomationTool('list_automations', { workspace_id: WS }, actor, deps)
    const one = await runAutomationTool('get_automation', { workspace_id: WS, automation_id: AUTO }, actor, deps)
    const created = await runAutomationTool('create_automation', {
      workspace_id: WS,
      instruction: 'Write a note.',
    }, actor, deps)
    const updated = await runAutomationTool('update_automation', {
      workspace_id: WS,
      automation_id: AUTO,
      name: 'Renamed',
    }, actor, deps)
    const status = await runAutomationTool('set_automation_status', {
      workspace_id: WS,
      automation_id: AUTO,
      status: 'paused',
    }, actor, deps)
    const deleted = await runAutomationTool('delete_automation', {
      workspace_id: WS,
      automation_id: AUTO,
      confirm: true,
    }, actor, deps)
    const ran = await runAutomationTool('run_automation', {
      workspace_id: WS,
      automation_id: AUTO,
      confirm_spend: true,
    }, actor, deps)
    const result = await runAutomationTool('get_automation_result', {
      workspace_id: WS,
      automation_id: AUTO,
    }, actor, deps)

    for (const reply of [list, one, created, updated, status, deleted, ran, result]) {
      expect(textOf(reply)).toContain(pageUrl)
    }
    expect(textOf(ran)).toContain(`https://stg.a47media.com/dashboard/library?item=${GEN}`)
    // ENG-2451: the run is kept as started from MCP, by this caller.
    expect(prepareAutomationRun).toHaveBeenCalledWith(expect.objectContaining({ userId: actor.publisherId, startedVia: 'mcp' }))
    expect(textOf(result)).toContain('result_url')
  })

  it('returns the ad price line from create without saving', async () => {
    vi.mocked(createAutomation).mockResolvedValue(NextResponse.json({
      needs_confirm: true,
      line: 'This ad uses $4.50 each run. Say yes to continue.',
      usage_cents: 450,
    }))
    const reply = await runAutomationTool('create_automation', {
      workspace_id: WS,
      output_type: 'ad',
      product_url: 'https://shop.example/shoe',
    }, actor, { toolActor: staff, serviceClient: {} as never })
    expect(reply.isError).toBeUndefined()
    expect(textOf(reply)).toBe('This ad uses $4.50 each run. Say yes to continue.')
  })

  it('ENG-2158: passes ad_mode through to create and update', async () => {
    vi.mocked(createAutomation).mockResolvedValue(NextResponse.json({ automation: row }))
    vi.mocked(updateAutomation).mockResolvedValue(NextResponse.json({ automation: row }))
    const deps = { toolActor: staff, serviceClient: {} as never }
    await runAutomationTool('create_automation', {
      workspace_id: WS,
      output_type: 'ad',
      product_url: 'https://shop.example/matcha',
      instruction: 'Hands only.',
      ad_mode: 'reel',
      confirm_spend: true,
    }, actor, deps)
    expect(vi.mocked(createAutomation).mock.calls[0]?.[0].body).toMatchObject({
      output_type: 'ad',
      instruction: 'Hands only.',
      ad_mode: 'reel',
    })
    await runAutomationTool('create_automation', { workspace_id: WS, instruction: 'Write a note.' }, actor, deps)
    expect(vi.mocked(createAutomation).mock.calls[1]?.[0].body).not.toHaveProperty('ad_mode')
    await runAutomationTool('update_automation', { workspace_id: WS, automation_id: AUTO, ad_mode: 'ad' }, actor, deps)
    expect(vi.mocked(updateAutomation).mock.calls[0]?.[0].body).toEqual({ ad_mode: 'ad' })
  })

  it('returns the ad price when a run is not confirmed', async () => {
    const serviceClient = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                output_type: 'ad',
                client_workspace_id: WS,
                ad_template: null,
                ad_style: null,
                ad_duration_sec: 15,
              },
              error: null,
            }),
          }),
        }),
      }),
    }
    const reply = await runAutomationTool('run_automation', {
      workspace_id: WS,
      automation_id: AUTO,
    }, actor, { toolActor: staff, serviceClient: serviceClient as never })
    expect(reply.isError).toBeUndefined()
    expect(textOf(reply)).toMatch(/^This ad uses \$[\d.]+ each run\. Say yes to continue\.$/)
    expect(prepareAutomationRun).not.toHaveBeenCalled()
  })
})
