/**
 * ENG-917 — `resolve_no_photo_slides`, the operator's answer for a "no illustrations" carousel's
 * text-only slides, through the durable effect runtime:
 *  - the executor re-authorizes the HUMAN actor before any handler runs (never the service identity);
 *  - the choice is checked before anything is spent: a refusal is a definite `failed`;
 *  - only the artwork repaint is a paid submission: `beginSubmission` precedes it, and a failure
 *    after it is handed to `markFailed`, which the ledger settles `indeterminate` (post-contact,
 *    `operation-settlement.test.ts`), never retried blind;
 *  - a text-only choice records the choice and submits nothing.
 */
import { describe, expect, it, vi } from 'vitest'

const appendEvent = vi.hoisted(() => vi.fn(async (_input: unknown) => ({})))
vi.mock('@/lib/agent/durable/task-event-store', async (original) => ({
  ...(await original<typeof import('@/lib/agent/durable/task-event-store')>()),
  appendTaskEvent: appendEvent,
}))

import {
  AgentEffectExecutorError,
  executeAgentEffectCommand,
  type AgentEffectHandlerContext,
  type AgentEffectHandlerEffects,
} from '@/lib/agent/effects/executor'
import { createContentEffectHandlers, type ContentEffectCapabilities } from '@/lib/agent/effects/handlers/content'
import type { NoPhotoSlidesTarget } from '@/lib/content/resolve-no-photo-slides'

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
    command: { version: 1, taskId: TASK_ID, toolCallId: 'call-1', toolName: 'resolve_no_photo_slides', toolVersion: 1, operationKey: 'resolve', args },
    task: { id: TASK_ID, workspaceId: WORKSPACE_ID, actorUserId: ACTOR_ID, conversationId: null, runtime: 'workflow-agent-v1', status: 'running', cancelRequestedAt: null },
    workspaceId: WORKSPACE_ID,
    actorUserId: ACTOR_ID,
    operationKey: 'resolve',
    canonicalArgsHash: 'hash',
    maxCredits: 1,
    privateArgAllowedFields: [],
    effect: { id: '20000000-0000-4000-8000-000000000002', providerIdempotencyKey: 'provider-key' },
    operation: { id: '80000000-0000-4000-8000-000000000008', operationKey: 'resolve', state: 'claimed', externalId: null, deadlineAt: 1_800_000_000_000 },
    effects: api,
  } as unknown as AgentEffectHandlerContext
}

const target = (choice: 'artwork' | 'text_only'): NoPhotoSlidesTarget => ({ runId: 'run-1', contentOutputId: OUTPUT_ID, variantId: VARIANT_ID, slides: [2, 3], choice })

/** The claim, recorded in the step order (it must come before any submission). */
const claimInto = (api: { order: string[] }, refuse?: Error) => vi.fn(async () => {
  api.order.push('claim')
  if (refuse) throw refuse
})

/** The claim moves (`submitted` after the submission began, `unresolved` on an unknown outcome), in the step order. */
const moveInto = (api: { order: string[] }) => vi.fn(async (input: { to: string }) => { api.order.push(`claim:${input.to}`) })

function handlerWith(caps: Partial<ContentEffectCapabilities>, api?: { order: string[] }) {
  return createContentEffectHandlers({ ...(api ? { moveNoPhotoClaim: moveInto(api) } : {}), ...caps } as ContentEffectCapabilities).resolve_no_photo_slides!
}

const args = (choice: string) => ({ content_output_id: OUTPUT_ID, variant_id: VARIANT_ID, slides: [3, 2], choice })

describe('ENG-917 — resolve_no_photo_slides through the effect ledger', () => {
  it('artwork: checked first, then ONE submission, the repaint of the named slides, and the new render on the record', async () => {
    const api = effects()
    const check = vi.fn(async () => target('artwork'))
    const apply = vi.fn(async () => {
      api.order.push('apply')
      return { status: 'rendered' as const, variantId: NEW_VARIANT_ID, renderedCount: 3, expectedCount: 3, note: 'Slides 2 and 3 were painted as artwork.' }
    })
    await handlerWith({ checkNoPhotoSlides: check, claimNoPhotoSlides: claimInto(api), applyNoPhotoSlides: apply }, api)(context(args('artwork'), api))

    expect(check).toHaveBeenCalledWith(expect.objectContaining({ contentOutputId: OUTPUT_ID, variantId: VARIANT_ID, slides: [3, 2], choice: 'artwork' }))
    // Claimed BEFORE the submission: two parallel answers never both pay.
    // After the submission began, the claim is marked submitted (it then never expires).
    expect(api.order).toEqual(['claim', 'claim:submitting', 'beginSubmission', 'claim:submitted', 'apply', 'markSucceeded', 'finalize'])
    // The repaint gets the operation's own deadline (its lease), never an open-ended budget.
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({ target: target('artwork'), deadlineAt: 1_800_000_000_000 }))
    expect(api.markSucceeded).toHaveBeenCalledWith({ contentOutputId: OUTPUT_ID, sourceVariantId: VARIANT_ID, status: 'rendered', resultVariantId: NEW_VARIANT_ID })
    expect(api.finalize).toHaveBeenCalledWith({
      success: true,
      data: expect.objectContaining({ slides: [2, 3], choice: 'artwork', status: 'rendered', variantId: NEW_VARIANT_ID, renderedCount: 3, expectedCount: 3 }),
    })
  })

  it('ENG-917 (staging) — no variant_id, or the nil UUID, reaches the check as none (the piece\'s selected render is used)', async () => {
    for (const variant of [undefined, '00000000-0000-0000-0000-000000000000']) {
      const api = effects()
      const check = vi.fn(async () => target('text_only'))
      const { variant_id: _omit, ...rest } = args('text_only')
      await handlerWith({ checkNoPhotoSlides: check, claimNoPhotoSlides: claimInto(api), applyNoPhotoSlides: vi.fn(async () => ({ status: 'recorded' as const, note: 'Recorded.' })) }, api)(
        context(variant ? { ...rest, variant_id: variant } : rest, api),
      )
      expect(check).toHaveBeenCalledWith(expect.objectContaining({ contentOutputId: OUTPUT_ID, variantId: undefined }))
      expect(api.finalize).toHaveBeenCalledWith({ success: true, data: expect.objectContaining({ sourceVariantId: VARIANT_ID, status: 'recorded' }) })
    }
  })

  it('ENG-1002 — artwork records the new version against this turn; text-only (no new version) records nothing', async () => {
    appendEvent.mockClear()
    const api = effects()
    await handlerWith({
      checkNoPhotoSlides: vi.fn(async () => target('artwork')),
      claimNoPhotoSlides: claimInto(api),
      applyNoPhotoSlides: vi.fn(async () => ({ status: 'rendered' as const, variantId: NEW_VARIANT_ID, renderedCount: 3, expectedCount: 3, note: 'Painted.' })),
    }, api)(context(args('artwork'), api))
    expect(appendEvent).toHaveBeenCalledTimes(1)
    expect(appendEvent.mock.calls[0][0]).toMatchObject({
      eventType: 'piece_version_made',
      eventKey: `${TASK_ID}:piece-version:${NEW_VARIANT_ID}`,
      metadata: { contentOutputId: OUTPUT_ID, variantId: NEW_VARIANT_ID },
    })

    appendEvent.mockClear()
    const textApi = effects()
    await handlerWith({
      checkNoPhotoSlides: vi.fn(async () => target('text_only')),
      claimNoPhotoSlides: claimInto(textApi),
      applyNoPhotoSlides: vi.fn(async () => ({ status: 'recorded' as const, note: 'Recorded.' })),
    }, textApi)(context(args('text_only'), textApi))
    expect(appendEvent).not.toHaveBeenCalled()
  })

  it('text-only: the choice is recorded and nothing is submitted', async () => {
    const api = effects()
    const apply = vi.fn(async () => ({ status: 'recorded' as const, note: 'Recorded.' }))
    await handlerWith({ checkNoPhotoSlides: vi.fn(async () => target('text_only')), claimNoPhotoSlides: claimInto(api), applyNoPhotoSlides: apply }, api)(context(args('text_only'), api))
    expect(api.beginSubmission).not.toHaveBeenCalled()
    expect(api.order).toEqual(['claim', 'markSucceeded', 'finalize'])
    expect(api.finalize).toHaveBeenCalledWith({ success: true, data: expect.objectContaining({ status: 'recorded', choice: 'text_only' }) })
    expect((api.finalize as ReturnType<typeof vi.fn>).mock.calls[0][0].data.variantId).toBeUndefined()
  })

  it('a slide that is not text-only (or a wrong render) is refused BEFORE any submission: a definite failure', async () => {
    const api = effects()
    const refusal = new Error('Slide 1 is not text-only for want of a real photo on that render; only slides 2 and 3 can be chosen for.')
    const apply = vi.fn()
    await expect(handlerWith({ checkNoPhotoSlides: vi.fn(async () => { throw refusal }), applyNoPhotoSlides: apply }, api)(context(args('artwork'), api)))
      .rejects.toThrow(/only slides 2 and 3/)
    expect(api.beginSubmission).not.toHaveBeenCalled()
    expect(apply).not.toHaveBeenCalled()
    expect(api.markFailed).toHaveBeenCalledWith(refusal)
  })

  it('review round 1 — a claim lost to a parallel answer is refused BEFORE any submission: nothing is spent', async () => {
    const api = effects()
    const apply = vi.fn()
    const lost = new Error('Another answer for slide 2 was just recorded or is being carried out, so this one was not. Nothing was spent.')
    await expect(handlerWith({ checkNoPhotoSlides: vi.fn(async () => target('artwork')), claimNoPhotoSlides: claimInto(api, lost), applyNoPhotoSlides: apply }, api)(context(args('artwork'), api)))
      .rejects.toThrow(/Nothing was spent/)
    expect(api.order).toEqual(['claim', 'markFailed'])
    expect(apply).not.toHaveBeenCalled()
  })

  it('review round 3 — a stale owner whose claim was taken over is refused BEFORE the submission: a definite failure, nothing paid', async () => {
    const api = effects()
    const apply = vi.fn()
    const lapsed = new Error('This answer\'s hold on slides 2 and 3 lapsed and another answer took it over, so it was not carried out; nothing was spent.')
    const move = vi.fn(async (input: { to: string }) => {
      api.order.push(`claim:${input.to}`)
      if (input.to === 'submitting') throw lapsed
    })
    await expect(handlerWith({ checkNoPhotoSlides: vi.fn(async () => target('artwork')), claimNoPhotoSlides: claimInto(api), applyNoPhotoSlides: apply, moveNoPhotoClaim: move })(context(args('artwork'), api)))
      .rejects.toThrow(/lapsed/)
    expect(api.order).toEqual(['claim', 'claim:submitting', 'markFailed'])
    expect(api.beginSubmission).not.toHaveBeenCalled()
    expect(apply).not.toHaveBeenCalled()
  })

  it('a repaint that breaks after it was submitted is handed to markFailed AFTER beginSubmission (the ledger settles it indeterminate)', async () => {
    const api = effects()
    const lost = new Error('connection reset')
    await expect(handlerWith({
      checkNoPhotoSlides: vi.fn(async () => target('artwork')),
      claimNoPhotoSlides: claimInto(api),
      applyNoPhotoSlides: vi.fn(async () => { throw lost }),
    }, api)(context(args('artwork'), api))).rejects.toThrow('connection reset')
    // The claim is kept, marked unresolved (locked, with the render's review note), before the ledger settles it.
    expect(api.order).toEqual(['claim', 'claim:submitting', 'beginSubmission', 'claim:submitted', 'claim:unresolved', 'markFailed'])
    expect(api.markSucceeded).not.toHaveBeenCalled()
  })
})

describe('ENG-917 — the executor re-authorizes the human actor before the handler runs', () => {
  const task = { id: TASK_ID, workspaceId: WORKSPACE_ID, actorUserId: ACTOR_ID, conversationId: null, runtime: 'workflow-agent-v1', status: 'running', cancelRequestedAt: null, triggerType: 'chat' }
  const command = {
    version: 1,
    taskId: TASK_ID,
    toolCallId: 'call-1',
    toolName: 'resolve_no_photo_slides',
    toolVersion: 1,
    operationKey: 'resolve',
    args: args('artwork'),
  }

  it('an actor who lost access to the workspace is refused, and nothing is checked, spent or repainted', async () => {
    const handler = vi.fn()
    const resolveActor = vi.fn(async () => ({ ok: false as const, reason: 'forbidden' as const }))
    await expect(executeAgentEffectCommand(command, {
      client: {} as never,
      loadTask: vi.fn(async () => task) as never,
      resolveActor: resolveActor as never,
      assertToolEnabled: vi.fn(async () => undefined),
      handlers: { resolve_no_photo_slides: handler } as never,
    })).rejects.toMatchObject({ code: 'ACTOR_NOT_AUTHORIZED' } satisfies Partial<AgentEffectExecutorError>)
    // The task's HUMAN actor is the one checked — never the service identity.
    expect(resolveActor).toHaveBeenCalledWith(WORKSPACE_ID, ACTOR_ID, { requireOnboarded: true })
    expect(handler).not.toHaveBeenCalled()
  })

  it('a workspace whose tool policy turned the tool off is refused too', async () => {
    const handler = vi.fn()
    const { ToolNotEnabledError } = await import('@/lib/agent/tool-policy')
    await expect(executeAgentEffectCommand(command, {
      client: {} as never,
      loadTask: vi.fn(async () => task) as never,
      resolveActor: vi.fn(async () => ({ ok: true, workspace: {}, client: {}, workspaceId: WORKSPACE_ID, actorUserId: ACTOR_ID, via: 'owner' })) as never,
      assertToolEnabled: vi.fn(async () => { throw new ToolNotEnabledError('resolve_no_photo_slides' as never) }) as never,
      handlers: { resolve_no_photo_slides: handler } as never,
    })).rejects.toMatchObject({ code: 'TOOL_DISABLED' })
    expect(handler).not.toHaveBeenCalled()
  })
})
