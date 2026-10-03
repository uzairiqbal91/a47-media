/**
 * ENG-976 + ENG-453 — `change_carousel_slides` through the durable effect runtime:
 *  - every check (and an add's copy checks) runs BEFORE the submission: a refusal is a definite
 *    failure with nothing painted;
 *  - the paint is the one paid submission: `beginSubmission` precedes it, and a failure after it is
 *    handed to `markFailed` (the ledger settles it `indeterminate`, never retried blind);
 *  - the result is the one shape both producers emit, and it survives both output-contract layers.
 */
import { describe, expect, it, vi } from 'vitest'

const release = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('@/lib/content/change-carousel-slides', async (original) => ({
  ...(await original<typeof import('@/lib/content/change-carousel-slides')>()),
  releaseCarouselSlideChange: release,
}))

const appendEvent = vi.hoisted(() => vi.fn(async (_input: unknown) => ({})))
vi.mock('@/lib/agent/durable/task-event-store', async (original) => ({
  ...(await original<typeof import('@/lib/agent/durable/task-event-store')>()),
  appendTaskEvent: appendEvent,
}))

import { agentTaskEventMetadataSchema } from '@/lib/agent/durable/task-event-store'
import type { AgentEffectHandlerContext, AgentEffectHandlerEffects } from '@/lib/agent/effects/executor'
import { createContentEffectHandlers, type ContentEffectCapabilities } from '@/lib/agent/effects/handlers/content'
import { TOOL_OUTPUT_SCHEMAS } from '@/lib/agent/tool-output-contracts'
import { getAgentToolRegistration } from '@/lib/agent/tool-registry'
import { CarouselSlideChangeRefusal, type CarouselSlideChangeRequest, type CarouselSlideChangeTarget } from '@/lib/content/change-carousel-slides'

const TASK_ID = '10000000-0000-4000-8000-000000000001'
const WORKSPACE_ID = '50000000-0000-4000-8000-000000000005'
const ACTOR_ID = '60000000-0000-4000-8000-000000000006'
const OUTPUT_ID = '40000000-0000-4000-8000-000000000004'
const VARIANT_ID = '90000000-0000-4000-8000-000000000009'
const NEW_VARIANT_ID = '91000000-0000-4000-8000-000000000011'

function effects(): AgentEffectHandlerEffects & { order: string[] } {
  const order: string[] = []
  const step = (name: string) => vi.fn(async (..._args: unknown[]) => { order.push(name) })
  return {
    order,
    beginSubmission: step('beginSubmission'),
    markSubmitted: step('markSubmitted'),
    markSucceeded: step('markSucceeded'),
    markFailed: step('markFailed'),
    markCancelled: step('markCancelled'),
    finalize: step('finalize'),
    getPriorCheckpoint: vi.fn(async () => ({})),
  } as AgentEffectHandlerEffects & { order: string[] }
}

function context(args: Record<string, unknown>, api: AgentEffectHandlerEffects): AgentEffectHandlerContext {
  return {
    command: { version: 1, taskId: TASK_ID, toolCallId: 'call-1', toolName: 'change_carousel_slides', toolVersion: 1, operationKey: 'change', args },
    task: { id: TASK_ID, workspaceId: WORKSPACE_ID, actorUserId: ACTOR_ID, conversationId: null, runtime: 'workflow-agent-v1', status: 'running', cancelRequestedAt: null },
    workspaceId: WORKSPACE_ID,
    actorUserId: ACTOR_ID,
    operationKey: 'change',
    canonicalArgsHash: 'hash',
    maxCredits: 1,
    privateArgAllowedFields: [],
    effect: { id: '20000000-0000-4000-8000-000000000002', providerIdempotencyKey: 'provider-key' },
    operation: { id: '80000000-0000-4000-8000-000000000008', operationKey: 'change', state: 'claimed', externalId: null, deadlineAt: 1_800_000_000_000 },
    effects: api,
  } as unknown as AgentEffectHandlerContext
}

const target: CarouselSlideChangeTarget = {
  action: 'add', runId: 'run-1', contentOutputId: OUTPUT_ID, workspaceId: WORKSPACE_ID, sourceVariantId: VARIANT_ID,
  copyFingerprint: 'f', positions: [4], differentPicture: false, owner: '20000000-0000-4000-8000-000000000002',
  added: { insertAfter: 3, carouselCopy: { slides: [] }, keptFrom: [1, 2, 3, null], lessonCheck: null },
}
const ARGS = { content_output_id: OUTPUT_ID, action: 'add', new_slides: [{ headline: 'One more', body: 'The closing point.' }], operator_words: 'add one slide saying One more: the closing point.' }

const handlerWith = (caps: Partial<ContentEffectCapabilities>) =>
  createContentEffectHandlers(caps as ContentEffectCapabilities).change_carousel_slides!

describe('ENG-976 + ENG-453 — change_carousel_slides through the effect ledger', () => {
  it('checks first, then ONE submission, the paint, and the new version on the record and the result', async () => {
    const api = effects()
    const prepare = vi.fn(async (_input: { client: unknown; request: CarouselSlideChangeRequest }) => { api.order.push('prepare'); return target })
    const apply = vi.fn(async () => {
      api.order.push('apply')
      return { status: 'rendered' as const, variantId: NEW_VARIANT_ID, renderedCount: 4, expectedCount: 4, slideCount: 4, note: 'Added slide 4.' }
    })
    const outcome = await handlerWith({ prepareSlideChange: prepare, applySlideChange: apply })(context(ARGS, api))
    expect(api.order).toEqual(['prepare', 'beginSubmission', 'apply', 'markSucceeded', 'finalize'])
    // The request reached the check as the operator's words, in this workspace, with the operation's deadline.
    expect(prepare.mock.calls[0][0]).toMatchObject({
      request: { workspaceId: WORKSPACE_ID, owner: '20000000-0000-4000-8000-000000000002', contentOutputId: OUTPUT_ID, action: 'add', newSlides: [{ headline: 'One more', body: 'The closing point.' }], operatorWords: ARGS.operator_words, deadlineAt: 1_800_000_000_000 },
    })
    expect(api.markSucceeded).toHaveBeenCalledWith({ contentOutputId: OUTPUT_ID, sourceVariantId: VARIANT_ID, action: 'add', status: 'rendered', resultVariantId: NEW_VARIANT_ID })
    const result = (outcome as { result: { success: boolean; data: Record<string, unknown> } }).result
    expect(result.data).toMatchObject({ contentOutputId: OUTPUT_ID, action: 'add', slides: [4], status: 'rendered', variantId: NEW_VARIANT_ID, slideCount: 4 })
    // The checkpoint the ledger stores, and both output layers the model's copy passes through.
    expect(getAgentToolRegistration('change_carousel_slides')?.operationKeys).toEqual(['change'])
    expect(TOOL_OUTPUT_SCHEMAS.change_carousel_slides.safeParse(result).success).toBe(true)
  })

  it('ENG-1002 — the new version is recorded against this turn, keyed by the version, in the event schema', async () => {
    appendEvent.mockClear()
    const api = effects()
    const apply = vi.fn(async () => ({ status: 'rendered' as const, variantId: NEW_VARIANT_ID, renderedCount: 4, expectedCount: 4, slideCount: 4, note: 'Added slide 4.' }))
    await handlerWith({ prepareSlideChange: vi.fn(async () => target), applySlideChange: apply })(context(ARGS, api))
    expect(appendEvent).toHaveBeenCalledTimes(1)
    const event = appendEvent.mock.calls[0][0] as { eventType: string; eventKey: string; taskId: string; metadata: Record<string, unknown> }
    expect(event).toMatchObject({
      taskId: TASK_ID,
      workspaceId: WORKSPACE_ID,
      eventType: 'piece_version_made',
      eventKey: `${TASK_ID}:piece-version:${NEW_VARIANT_ID}`,
      metadata: { contentOutputId: OUTPUT_ID, variantId: NEW_VARIANT_ID, toolName: 'change_carousel_slides' },
    })
    // The store parses metadata strictly and THROWS on an undeclared key — so it must pass here.
    expect(agentTaskEventMetadataSchema.safeParse(event.metadata).success).toBe(true)
  })

  it('ENG-1002 — a failed event write never fails the change (the version already exists)', async () => {
    appendEvent.mockClear()
    appendEvent.mockImplementationOnce(async () => { throw new Error('db down') })
    const api = effects()
    const apply = vi.fn(async () => ({ status: 'rendered' as const, variantId: NEW_VARIANT_ID, renderedCount: 4, expectedCount: 4, slideCount: 4, note: 'Added slide 4.' }))
    const outcome = await handlerWith({ prepareSlideChange: vi.fn(async () => target), applySlideChange: apply })(context(ARGS, api))
    expect((outcome as { state: string }).state).toBe('succeeded')
    expect(api.markFailed).not.toHaveBeenCalled()
  })

  it('a refusal at the check is a definite failure: nothing submitted, nothing painted', async () => {
    const api = effects()
    const apply = vi.fn()
    const refusal = new CarouselSlideChangeRefusal('This carousel was made with real photos on the layered layout.')
    await expect(handlerWith({ prepareSlideChange: vi.fn(async () => { throw refusal }), applySlideChange: apply })(context(ARGS, api))).rejects.toBe(refusal)
    expect(api.order).toEqual(['markFailed'])
    expect(apply).not.toHaveBeenCalled()
  })

  it('review round 2 — a failure between the check and the paint lets the render go at once (no 10-minute lock)', async () => {
    const api = effects()
    vi.mocked(api.beginSubmission).mockImplementationOnce(async () => { throw new Error('lease lost') })
    const apply = vi.fn()
    await expect(handlerWith({ prepareSlideChange: vi.fn(async () => target), applySlideChange: apply })(context(ARGS, api))).rejects.toThrow('lease lost')
    expect(release).toHaveBeenCalledWith(expect.anything(), target)
    expect(apply).not.toHaveBeenCalled()
  })

  it('a failure after the paint began goes to markFailed AFTER the submission (the ledger settles it indeterminate)', async () => {
    release.mockClear()
    const api = effects()
    const boom = new Error('lease lost mid-paint')
    await expect(handlerWith({ prepareSlideChange: vi.fn(async () => target), applySlideChange: vi.fn(async () => { throw boom }) })(context(ARGS, api))).rejects.toBe(boom)
    expect(api.order).toEqual(['beginSubmission', 'markFailed'])
    // The paint owns the hold from here: it lets it go itself.
    expect(release).not.toHaveBeenCalled()
  })
})
