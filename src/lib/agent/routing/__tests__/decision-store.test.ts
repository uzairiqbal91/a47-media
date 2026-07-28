import { describe, expect, it, vi } from 'vitest'

import {
  buildPersistableDecisionInput,
  persistRouteDecision,
  recordRouteDecisionOutcome,
} from '../decision-store'
import { evaluateVideoRoutePolicy } from '../video-route-policy'

describe('decision-store', () => {
  it('persists a schema-valid decision row', async () => {
    const decision = evaluateVideoRoutePolicy({
      videoConfig: { presenterAvatarId: 'preset-1', voiceSlug: 'ali' },
      script: 'Hello',
    })
    const insert = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({ data: { id: 'decision-1' }, error: null }),
      }),
    })
    const client = {
      from: vi.fn().mockReturnValue({ insert }),
    }

    const persisted = await persistRouteDecision(client as never, {
      workspaceId: '00000000-0000-4000-8000-000000000001',
      taskId: '00000000-0000-4000-8000-000000000002',
      conversationId: '00000000-0000-4000-8000-000000000003',
      toolCallId: 'call_generate_video_1',
      decision,
      decisionInput: buildPersistableDecisionInput({
        videoConfig: { presenterAvatarId: 'preset-1', voiceSlug: 'ali' },
        script: 'Hello',
      }),
      latencyMs: 3,
    })

    expect(persisted.id).toBe('decision-1')
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      selected_route: 'avatar',
      tool_call_id: 'call_generate_video_1',
      decision_input: expect.objectContaining({ scriptLength: 5 }),
    }))
    const payload = insert.mock.calls[0][0]
    expect(JSON.stringify(payload)).not.toContain('Hello')
  })

  it('records execution outcome without mutating the selected route', async () => {
    const update = vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ error: null }),
    })
    const client = { from: vi.fn().mockReturnValue({ update }) }

    await recordRouteDecisionOutcome(client as never, {
      decisionId: 'decision-1',
      outcome: 'succeeded',
      outcomeRoute: 'avatar',
    })

    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      outcome: 'succeeded',
      outcome_route: 'avatar',
    }))
  })
})
