/**
 * U6 (Half A) — the `reframe_as_opinion` agent tool: consent discipline (confirm-gated, mirroring
 * resolve_partial_video), the enforced source-less contract on confirm (research_derived=false, no
 * sources — R12), and its membership in the headless forbidden list (an unattended run has no human
 * to consent, so it must never reframe — R11/R17, AE4).
 */
import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(async (workspaceId: string, actorUserId: string) => ({
    ok: true,
    workspaceId,
    actorUserId,
    via: 'owner',
    workspace: { id: workspaceId, created_by: 'workspace-creator' },
    client: {},
  })),
}))

import { createTurnResearchState, executeAgentTool } from '@/lib/agent/agent-tools'
import { HEADLESS_FORBIDDEN_TOOLS } from '@/lib/automation/agent-runner'

const USER = 'triggering-human'
const WS = 'ws-A'

/** Minimal stub: reframe_as_opinion is ungated, so a default (empty) enabledTools set enables it. The
 *  only DB read the dispatch makes for this tool is assertToolEnabled's `client_workspaces.agent_config`. */
function stubClient(enabledTools: string[] = []): SupabaseClient {
  function builder(table: string) {
    const b: Record<string, unknown> = {}
    b.select = () => b
    b.eq = () => b
    b.single = async () =>
      table === 'client_workspaces'
        ? { data: { agent_config: { enabledTools } }, error: null }
        : { data: null, error: null }
    return b
  }
  return { from: (t: string) => builder(t) } as unknown as SupabaseClient
}

describe('reframe_as_opinion', () => {
  it('refuses without confirm=true, naming the choice to put to the operator — no piece produced', async () => {
    const res = await executeAgentTool('reframe_as_opinion', {}, WS, USER, stubClient())
    expect(res.success).toBe(false)
    // The refusal must tell the model to ask the operator whether to reframe as opinion.
    expect(res.error).toMatch(/ask/i)
    expect(res.error).toMatch(/opinion/i)
    expect(res.data).toBeUndefined()
  })

  it('refuses confirm=false and confirm="true" (string) the same way', async () => {
    for (const confirm of [false, 'true', 1, null]) {
      const res = await executeAgentTool('reframe_as_opinion', { confirm }, WS, USER, stubClient())
      expect(res.success).toBe(false)
    }
  })

  it('never offers the reframe on an outage — the refusal steers the model away from it', async () => {
    const res = await executeAgentTool('reframe_as_opinion', {}, WS, USER, stubClient())
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/unavailable|outage/i)
  })

  it('on confirm=true produces the source-less contract: research_derived=false, empty source set', async () => {
    const res = await executeAgentTool('reframe_as_opinion', { confirm: true }, WS, USER, stubClient())
    expect(res.success).toBe(true)
    const data = res.data as { reframed: boolean; research_derived: boolean; sources: unknown[] }
    expect(data.reframed).toBe(true)
    // R12: a reframed opinion piece carries NO sources and is not research-derived.
    expect(data.research_derived).toBe(false)
    expect(data.sources).toEqual([])
  })

  it('ENG-893 — on confirm, records the consent on the TURN and routes the operator\'s own copy to generate_full_pipeline', async () => {
    const research = createTurnResearchState()
    const res = await executeAgentTool('reframe_as_opinion', { confirm: true }, WS, USER, stubClient(), null, { research })
    expect(res.success).toBe(true)
    // Server-side turn state — what lets the operator's own copy ground the carousel.
    expect(research.opinionReframed).toBe(true)
    const instruction = (res.data as { instruction: string }).instruction
    expect(instruction).toMatch(/generate_full_pipeline/)
    expect(instruction).toMatch(/operator_copy/)
    // Without their own copy, ask for their words — never the dropped AI video (ENG-1217).
    expect(instruction).not.toMatch(/generate_video/)
    expect(instruction).toMatch(/ask the operator for their own words/)
    expect(instruction).not.toMatch(/not yet supported/)
  })

  it('ENG-893 — a refused call records nothing', async () => {
    const research = createTurnResearchState()
    await executeAgentTool('reframe_as_opinion', {}, WS, USER, stubClient(), null, { research })
    expect(research.opinionReframed).toBeUndefined()
  })

  it('is in HEADLESS_FORBIDDEN_TOOLS — an unattended run can never reframe (no human to consent)', () => {
    expect(HEADLESS_FORBIDDEN_TOOLS).toContain('reframe_as_opinion')
  })
})
