/**
 * U10 — the `resolve_partial_video` agent tool: consent discipline (confirm), regulated refusal,
 * policy gate, retry vs accept dispatch, and attribution (triggered_by + agent task id).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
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

const acceptMock = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, droppedIndexes: [1], completedCount: 2 }))
vi.mock('@/lib/agent/video/accept-partial', () => ({
  acceptPartialAndStitch: (...a: unknown[]) => acceptMock(...a),
}))
const renderMock = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, submitted: 1, remaining: 0 }))
vi.mock('@/lib/agent/video/render-scenes', () => ({
  renderApprovedScenes: (...a: unknown[]) => renderMock(...a),
}))

import { executeAgentTool } from '@/lib/agent/agent-tools'
import { AGENT_VIDEO_STORYBOARD_KIND } from '@/lib/agent/media-bridge'

const USER = 'triggering-human'
const WS = 'ws-A'
const CO = 'co-1'

interface StubOpts {
  regulated?: boolean
  enabledTools?: string[]
  co?: Record<string, unknown> | null
}

function partialCo(): Record<string, unknown> {
  return {
    id: CO,
    run_id: 'run-1',
    content: { kind: AGENT_VIDEO_STORYBOARD_KIND },
    review_status: 'approved',
    video_status: 'rendered',
    runs: {
      id: 'run-1',
      publisher_id: 'run-owner',
      storyboard: { sections: [
        { title: 'S1', duration: 5, narration: '', image_prompt: 'p', render_status: 'completed', clip_url: 'https://x/1.mp4' },
        { title: 'S2', duration: 5, narration: '', image_prompt: 'q', render_status: 'failed' },
      ] },
      metadata: { agent_video: { aspectRatio: '16:9', visualStyle: 'anime' } },
    },
  }
}

function stubClient(opts: StubOpts = {}) {
  function builder(table: string) {
    const b: Record<string, unknown> = {}
    b.select = () => b
    b.eq = () => b
    b.single = async () => {
      if (table === 'client_workspaces') return { data: { lens_id: 'l1', agent_config: { enabledTools: opts.enabledTools ?? [] } }, error: null }
      return { data: null, error: null }
    }
    b.maybeSingle = async () => {
      if (table === 'compliance_workspace_config') return { data: opts.regulated ? { jurisdiction: 'UAE-DFSA' } : null, error: null }
      if (table === 'content_outputs') return { data: opts.co === undefined ? partialCo() : opts.co, error: null }
      if (table === 'agent_tasks') return { data: { execution_profile: 'workspace' }, error: null }
      return { data: null, error: null }
    }
    return b
  }
  return { from: (t: string) => builder(t) } as unknown as SupabaseClient
}

const CONTEXT = { agentTaskId: 'task-42' }

beforeEach(() => {
  vi.clearAllMocks()
  acceptMock.mockResolvedValue({ ok: true, droppedIndexes: [1], completedCount: 2 })
  renderMock.mockResolvedValue({ ok: true, submitted: 1, remaining: 0 })
})

describe('resolve_partial_video', () => {
  it('refuses without confirm=true — no side effect, and the message tells the model to ask the human', async () => {
    const res = await executeAgentTool('resolve_partial_video', { content_output_id: CO, action: 'accept_partial' }, WS, USER, stubClient(), null, CONTEXT)
    expect(res.success).toBe(false)
    // ENG-478 D8 — the ask now routes through `ask_operator` so there is ONE way to ask. The
    // CONDITIONAL half is the part to keep: `resolve_partial_video` is not headless-forbidden, so
    // it runs on unattended turns where `ask_operator` has been stripped, and an unconditional
    // instruction there would order a cron to call a tool it was never given.
    expect(res.error).toMatch(/If you have ask_operator/i)
    expect(res.error).toMatch(/otherwise ask in plain words/i)
    expect(acceptMock).not.toHaveBeenCalled()
    expect(renderMock).not.toHaveBeenCalled()
  })

  it('refuses confirm=false and confirm="true" (string) the same way', async () => {
    for (const confirm of [false, 'true']) {
      const res = await executeAgentTool('resolve_partial_video', { content_output_id: CO, action: 'retry_failed', confirm }, WS, USER, stubClient(), null, CONTEXT)
      expect(res.success).toBe(false)
    }
    expect(renderMock).not.toHaveBeenCalled()
  })

  it('refuses in a regulated workspace (binding editorial decisions stay human)', async () => {
    const res = await executeAgentTool('resolve_partial_video', { content_output_id: CO, action: 'accept_partial', confirm: true }, WS, USER, stubClient({ regulated: true }), null, CONTEXT)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/regulated/i)
    expect(acceptMock).not.toHaveBeenCalled()
  })

  it('is blocked by the enabledTools allowlist (executeAgentTool re-check)', async () => {
    const res = await executeAgentTool(
      'resolve_partial_video',
      { content_output_id: CO, action: 'accept_partial', confirm: true },
      WS,
      USER,
      stubClient({ enabledTools: ['research_topic'] }),
      null,
      CONTEXT,
    )
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/not enabled/i)
    expect(acceptMock).not.toHaveBeenCalled()
  })

  it('accept_partial → the U9 chokepoint, attributed to the TRIGGERING HUMAN with the agent task id', async () => {
    const res = await executeAgentTool('resolve_partial_video', { content_output_id: CO, action: 'accept_partial', confirm: true }, WS, USER, stubClient(), null, CONTEXT)
    expect(res.success).toBe(true)
    const arg = acceptMock.mock.calls[0][0] as Record<string, unknown>
    expect(arg.mode).toBe('accept_partial')
    // Never the workspace creator, never a service identity — the human who sent the message.
    expect(arg.actor).toEqual({ userId: USER, via: 'agent', agentTaskId: 'task-42' })
    expect((res.data as Record<string, unknown>).droppedScenes).toBe(1)
  })

  it('review F6: retry_failed bills the INSTRUCTING human (triggered_by), never the run owner', async () => {
    // The fixture's run owner is 'run-owner'; the chat was triggered by USER — a different staffer.
    const res = await executeAgentTool('resolve_partial_video', { content_output_id: CO, action: 'retry_failed', confirm: true }, WS, USER, stubClient(), null, CONTEXT)
    expect(res.success).toBe(true)
    const arg = renderMock.mock.calls[0][0] as Record<string, unknown>
    expect(arg.retryFailed).toBe(true)
    expect(arg.actorUserId).toBe(USER) // deduct attribution = agent_tasks.triggered_by
    expect(arg.actorUserId).not.toBe('run-owner')
    expect(arg.aspectRatio).toBe('16:9')
    expect(acceptMock).not.toHaveBeenCalled()
  })

  it('retry_failed on a CLEAN item (no failed scenes) → refused with no render call', async () => {
    const clean = partialCo()
    ;(clean.runs as { storyboard: { sections: Array<{ render_status?: string }> } }).storyboard.sections.forEach((s) => (s.render_status = 'completed'))
    const res = await executeAgentTool('resolve_partial_video', { content_output_id: CO, action: 'retry_failed', confirm: true }, WS, USER, stubClient({ co: clean }), null, CONTEXT)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/No failed scenes/)
    expect(renderMock).not.toHaveBeenCalled()
  })

  it('surfaces a lib 409 (lock contention) as a tool error, not a silent success', async () => {
    acceptMock.mockResolvedValue({ ok: false, status: 409, reason: 'a render is in progress for this video — try again shortly' })
    const res = await executeAgentTool('resolve_partial_video', { content_output_id: CO, action: 'accept_partial', confirm: true }, WS, USER, stubClient(), null, CONTEXT)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/render is in progress/)
  })
})
