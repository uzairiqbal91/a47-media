/**
 * ENG-892 review round 3, #9 — the agent's `review_content` rejection is learned in its OWN step,
 * after the review step has committed and returned, never inside the review's 30-second local step.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import { rejectionToLearnFrom, withRejectionLearning } from '../agent-tool-adapters'

const INPUT = {
  taskId: 'task-1',
  toolCallId: 'call-1',
  toolName: 'review_content' as const,
  args: { content_output_id: 'out-1', action: 'reject', reason: 'No hashtags in the caption.' },
  workspaceId: 'ws-1',
  actorUserId: 'user-1',
  conversationId: null,
}

describe('the agent review learns after its step, never inside it', () => {
  it('runs the review step first, then learning in a step of its own', async () => {
    const order: string[] = []
    const execute = vi.fn(async () => {
      order.push('review step')
      return { success: true, data: { newStatus: 'rejected' } }
    })
    const learn = vi.fn(async () => {
      order.push('learning step')
    })

    const result = await withRejectionLearning(execute, learn)(INPUT)

    expect(result).toEqual({ success: true, data: { newStatus: 'rejected' } })
    expect(order).toEqual(['review step', 'learning step'])
    expect(learn).toHaveBeenCalledWith({ workspaceId: 'ws-1', contentOutputId: 'out-1', actorUserId: 'user-1', reason: 'No hashtags in the caption.' })
  })

  it('a learning failure never becomes the review result', async () => {
    const execute = vi.fn(async () => ({ success: true, data: {} }))
    const learn = vi.fn(async () => {
      throw new Error('model timed out')
    })
    await expect(withRejectionLearning(execute, learn)(INPUT)).resolves.toEqual({ success: true, data: {} })
  })

  it('learns only from a committed rejection with a reason', () => {
    expect(rejectionToLearnFrom(INPUT, { success: false, error: 'not found' })).toBeNull()
    expect(rejectionToLearnFrom({ ...INPUT, args: { ...INPUT.args, action: 'approve' } }, { success: true })).toBeNull()
    expect(rejectionToLearnFrom({ ...INPUT, args: { ...INPUT.args, reason: '  ' } }, { success: true })).toBeNull()
    expect(rejectionToLearnFrom({ ...INPUT, toolName: 'list_content_feed' as never }, { success: true })).toBeNull()
  })

  it('the review tool itself no longer awaits the learning', () => {
    const source = readFileSync(resolve(__dirname, '../../lib/agent/agent-tools.ts'), 'utf8')
    expect(source).not.toContain('recordRejectionLearning')
    const turn = readFileSync(resolve(__dirname, '../agent-turn.ts'), 'utf8')
    expect(turn).toMatch(/async function learnFromAgentRejectionFromStep[\s\S]{0,80}'use step'/)
  })
})
