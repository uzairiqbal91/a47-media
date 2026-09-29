/**
 * ENG-892 — the durable `review_content` learns from a rejection AFTER its checkpoint is recorded,
 * never inside the review, and a re-run cannot count the rejection twice (review round 2, #12).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const recordRejectionLearning = vi.hoisted(() => vi.fn(async (_params: unknown) => undefined))
vi.mock('@/lib/learning/record-rejection', () => ({ recordRejectionLearning }))

import { createContentEffectHandlers, createDefaultContentEffectCapabilities, type ContentEffectCapabilities } from '../content'
import type { AgentEffectHandlerContext } from '../../executor'

const WORKSPACE_ID = '10000000-0000-4000-8000-000000000001'
const ACTOR_ID = '60000000-0000-4000-8000-000000000006'
const OUTPUT_ID = '40000000-0000-4000-8000-000000000004'

function updatingClient() {
  const updates: Array<Record<string, unknown>> = []
  const client = {
    from: () => ({
      update: (values: Record<string, unknown>) => {
        updates.push(values)
        return { eq: async () => ({ error: null }) }
      },
    }),
  }
  return { client: client as never, updates }
}

function handlerContext(args: Record<string, unknown>, order: string[]): AgentEffectHandlerContext {
  return {
    command: { toolName: 'review_content', args },
    workspaceId: WORKSPACE_ID,
    actorUserId: ACTOR_ID,
    effect: { id: 'effect-1', providerIdempotencyKey: 'k' },
    effects: {
      markSucceeded: vi.fn(async () => { order.push('checkpoint') }),
      finalize: vi.fn(async () => { order.push('finalize') }),
    },
  } as unknown as AgentEffectHandlerContext
}

beforeEach(() => recordRejectionLearning.mockClear())

describe('durable review_content', () => {
  it('records the review checkpoint BEFORE learning, and learning never throws into the handler', async () => {
    const order: string[] = []
    const review = vi.fn(async () => {
      order.push('review')
      return { checkpoint: { contentOutputId: OUTPUT_ID, newStatus: 'rejected' }, result: { success: true } }
    })
    const learnFromRejection = vi.fn(async () => {
      order.push('learn')
      throw new Error('model down')
    })
    const handlers = createContentEffectHandlers({ review, learnFromRejection } as unknown as ContentEffectCapabilities)

    const outcome = await handlers.review_content!(handlerContext(
      { content_output_id: OUTPUT_ID, action: 'reject', reason: 'No hashtags in the caption.' },
      order,
    ))

    expect(outcome).toMatchObject({ state: 'succeeded' })
    expect(order).toEqual(['review', 'checkpoint', 'finalize', 'learn'])
    expect(learnFromRejection).toHaveBeenCalledWith(expect.objectContaining({ contentOutputId: OUTPUT_ID, reason: 'No hashtags in the caption.' }))
  })

  it('an approval teaches nothing', async () => {
    const learnFromRejection = vi.fn(async () => undefined)
    const review = vi.fn(async () => ({ checkpoint: { contentOutputId: OUTPUT_ID, newStatus: 'approved' }, result: {} }))
    const handlers = createContentEffectHandlers({ review, learnFromRejection } as unknown as ContentEffectCapabilities)
    await handlers.review_content!(handlerContext({ content_output_id: OUTPUT_ID, action: 'approve' }, []))
    expect(learnFromRejection).not.toHaveBeenCalled()
  })

  it('review() itself writes the decision only; learnFromRejection teaches the effect’s own workspace', async () => {
    const { client, updates } = updatingClient()
    const capabilities = createDefaultContentEffectCapabilities()
    const context = { workspaceId: WORKSPACE_ID, actorUserId: ACTOR_ID } as unknown as AgentEffectHandlerContext

    await capabilities.review({ contentOutputId: OUTPUT_ID, action: 'reject', reason: 'No hashtags.', client, context })
    expect(updates[0]).toMatchObject({ review_status: 'rejected', rejection_reason: 'No hashtags.' })
    expect(recordRejectionLearning).not.toHaveBeenCalled()

    await capabilities.learnFromRejection!({ contentOutputId: OUTPUT_ID, reason: 'No hashtags.', client, context })
    expect(recordRejectionLearning).toHaveBeenCalledWith({
      client,
      workspaceId: WORKSPACE_ID,
      contentOutputId: OUTPUT_ID,
      createdBy: ACTOR_ID,
      rejectionReason: 'No hashtags.',
      refreshSheet: false,
    })
  })
})
