/**
 * ENG-404 U8 — the agent's `get_writer_inputs` tool (R29; KTD6).
 *
 * The failure this closes: asked "did my edit reach you?", the agent had no data at all and answered
 * from imagination. Confidently, and often wrongly — because guideline edits genuinely reached no
 * model until re-approved.
 *
 * PARITY is the property under test. The agent and the operator's panel must return the same data,
 * and here that is structural rather than promised: both go through `resolveStandingWriterInputs`.
 * A second read on the agent side would be a second answer to "what does the writer read", which is
 * the state this unit exists to end.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  resolveStandingWriterInputs: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
}))
vi.mock('@/lib/agent/standing-writer-inputs', () => ({
  resolveStandingWriterInputs: mocks.resolveStandingWriterInputs,
}))
// `executeAgentTool` resolves the actor itself — that resolution IS the authorization boundary, so
// the test drives the real entry point and stubs only the predicate.
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: mocks.resolveWorkspaceActor }
})

import { executeAgentTool } from '@/lib/agent/agent-tools'
import { getAgentToolRegistration } from '@/lib/agent/tool-registry'

const WS = '11111111-1111-1111-1111-111111111111'
const ACTOR = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

const RESOLVER_OUTPUT = {
  workspaceId: WS,
  inputs: [
    {
      section: 'house_lens',
      label: 'House Lens',
      present: true,
      sourceTable: 'lens_versions',
      sourceId: 'lv-9',
      version: 4,
      savedAt: '2026-08-01T00:00:00Z',
      state: 'not_live',
      stateReason: 'A newer Master Lens draft (v5) is saved.',
    },
  ],
  lastGeneration: {
    runId: 'run-1',
    contentOutputId: 'co-1',
    surface: 'pipeline_writer',
    recordedAt: '2026-08-02T00:00:00Z',
    entries: [],
  },
  hasNotLiveInput: true,
  pendingFactsCount: 3,
}

const SESSION_CLIENT = { from: () => ({}) } as never
const scoped = {
  ok: true as const,
  workspace: { id: WS, name: 'Client Co', agent_config: {} },
  client: SESSION_CLIENT,
  workspaceId: WS,
  actorUserId: ACTOR,
  via: 'staff' as const,
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.resolveStandingWriterInputs.mockResolvedValue(RESOLVER_OUTPUT)
  mocks.resolveWorkspaceActor.mockResolvedValue(scoped)
})

/**
 * The SERVICE client `executeAgentTool` reads the workspace tool policy through. Modelled rather
 * than stubbed away: this tool goes through the same per-workspace enablement gate as every other
 * one, and a fixture that skipped it would not be exercising the real entry point.
 */
const serviceClient = {
  from: () => ({
    select: () => ({
      eq: () => ({
        single: async () => ({ data: { agent_config: {} }, error: null }),
      }),
    }),
  }),
} as never

const run = () => executeAgentTool('get_writer_inputs', {}, WS, ACTOR, serviceClient)

describe('get_writer_inputs — registration', () => {
  it('is registered, takes no arguments, is a free read, and needs no approval', () => {
    const reg = getAgentToolRegistration('get_writer_inputs')
    expect(reg).toBeDefined()
    expect(reg!.executionClass).toBe('read')
    expect(reg!.approval).toBe('never')
    expect(reg!.maxCredits).toBe(0)
  })

  it('its description tells the model this is the operator’s own panel data', () => {
    // The model has to know its answer and the operator's screen are the same source, or it will
    // hedge exactly where a straight answer is the whole point.
    const description = getAgentToolRegistration('get_writer_inputs')!.description
    expect(description).toMatch(/panel/i)
    expect(description).toMatch(/did my edit|edit reached|reached you/i)
    expect(description).toMatch(/live/i)
  })
})

describe('get_writer_inputs — execution', () => {
  it('PARITY: returns the resolver output the panel renders, unchanged', async () => {
    const res = await run()
    expect(res.success).toBe(true)
    const data = (res as { data: Record<string, unknown> }).data
    expect(data.inputs).toEqual(RESOLVER_OUTPUT.inputs)
    expect(data.lastGeneration).toEqual(RESOLVER_OUTPUT.lastGeneration)
    expect(data.hasNotLiveInput).toBe(true)
  })

  it('acts as the RESOLVED ACTOR, never the service identity', async () => {
    // The panel is staff-gated; if this ran as the service identity the tool would be a way to read
    // a workspace's configuration around that gate.
    await run()
    expect(mocks.resolveStandingWriterInputs).toHaveBeenCalledWith(
      SESSION_CLIENT,
      WS,
      ACTOR,
    )
  })

  it('reports the REAL pending-facts count (R30) — the agent lists them, never confirms one', async () => {
    // U8 shipped this as `null` rather than 0, so the agent never asserted a fact about a feature
    // that did not exist. U11 built the fact sheet, so it is a real number now — and there is still
    // no tool that lets the agent confirm one.
    const res = await run()
    const data = (res as { data: Record<string, unknown> }).data
    expect(data.pendingFactsAwaitingConfirmation).toBe(3)
  })

  it('a resolver failure returns an ERROR telling the agent not to answer from memory', async () => {
    // An empty input list would be the agent telling the operator their client has no configuration.
    mocks.resolveStandingWriterInputs.mockRejectedValue(new Error('assembly exploded'))
    const res = await run()
    expect(res.success).toBe(false)
    expect((res as { error: string }).error).toMatch(/do not answer from memory/i)
  })
})
