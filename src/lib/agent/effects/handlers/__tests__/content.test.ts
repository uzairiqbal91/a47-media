import { describe, expect, it, vi } from 'vitest'

import {
  CONTENT_PIPELINE_OPERATIONS,
  createContentEffectHandlers,
  type ContentEffectCapabilities,
} from '../content'
import type {
  AgentEffectHandlerContext,
  AgentEffectHandlerEffects,
} from '../../executor'

const TASK_ID = '10000000-0000-4000-8000-000000000001'
const EFFECT_ID = '20000000-0000-4000-8000-000000000002'
const RUN_ID = '30000000-0000-4000-8000-000000000003'
const OUTPUT_ID = '40000000-0000-4000-8000-000000000004'

function effects(
  prior: Record<string, Record<string, unknown>>,
): AgentEffectHandlerEffects {
  return {
    beginSubmission: vi.fn(async () => undefined),
    markSubmitted: vi.fn(async () => undefined),
    markSucceeded: vi.fn(async (_value) => undefined),
    markFailed: vi.fn(async (_value) => undefined),
    markCancelled: vi.fn(async (_value) => undefined),
    finalize: vi.fn(async (_value) => undefined),
    getPriorCheckpoint: vi.fn(async (key) => {
      const checkpoint = prior[key]
      if (!checkpoint) throw new Error(`missing ${key}`)
      return checkpoint
    }),
  }
}

function context(
  toolName: 'generate_full_pipeline' | 'edit_carousel_image' | 'research_topic' | 'review_content',
  operationKey: string,
  args: Record<string, unknown>,
  effectApi: AgentEffectHandlerEffects,
): AgentEffectHandlerContext {
  return {
    command: {
      version: 1,
      taskId: TASK_ID,
      toolCallId: 'call-1',
      toolName,
      toolVersion: 1,
      operationKey,
      args,
    },
    task: {
      id: TASK_ID,
      workspaceId: '50000000-0000-4000-8000-000000000005',
      actorUserId: '60000000-0000-4000-8000-000000000006',
      conversationId: '70000000-0000-4000-8000-000000000007',
      runtime: 'workflow-agent-v1',
      status: 'running',
      cancelRequestedAt: null,
    },
    workspaceId: '50000000-0000-4000-8000-000000000005',
    actorUserId: '60000000-0000-4000-8000-000000000006',
    operationKey,
    canonicalArgsHash: 'hash',
    maxCredits: 1,
    privateArgAllowedFields: [],
    effect: { id: EFFECT_ID, providerIdempotencyKey: 'provider-key' },
    operation: {
      id: '80000000-0000-4000-8000-000000000008',
      operationKey,
      state: 'claimed',
      externalId: null,
    },
    effects: effectApi,
  }
}

function capabilities(): ContentEffectCapabilities {
  return {
    prepare: vi.fn(async () => ({ runId: RUN_ID })),
    generateAngles: vi.fn(async () => ({ runId: RUN_ID, angleIds: ['angle-1'] })),
    selectAngle: vi.fn(async () => ({ runId: RUN_ID, selectedAngleId: 'angle-1' })),
    buildStoryboard: vi.fn(async () => ({ runId: RUN_ID, storyboardId: 'storyboard-1' })),
    generateContent: vi.fn(async () => ({ runId: RUN_ID, contentOutputId: OUTPUT_ID })),
    runCompliance: vi.fn(async () => ({
      runId: RUN_ID,
      contentOutputId: OUTPUT_ID,
      compliancePieceId: null,
    })),
    renderCarousel: vi.fn(async () => ({
      runId: RUN_ID,
      contentOutputId: OUTPUT_ID,
      skipped: true as const,
    })),
    synthesizeAudio: vi.fn(async () => ({
      runId: RUN_ID,
      contentOutputId: OUTPUT_ID,
      skipped: true as const,
    })),
    finalize: vi.fn(async () => ({
      checkpoint: { runId: RUN_ID, contentOutputId: OUTPUT_ID },
      result: {
        success: true as const,
        data: {
          runId: RUN_ID,
          format: 'Text',
          reviewStatus: 'pending_review',
          confidenceScore: 88,
          article: 'Article',
          gatedForApproval: false,
        },
      },
    })),
    editCarouselImage: vi.fn(async () => ({
      checkpoint: {
        contentOutputId: OUTPUT_ID,
        sourceVariantId: '90000000-0000-4000-8000-000000000009',
        variantId: '90000000-0000-4000-8000-000000000010',
        slideNumber: 1,
      },
      result: {
        success: true as const,
        data: {
          contentOutputId: OUTPUT_ID,
          sourceVariantId: '90000000-0000-4000-8000-000000000009',
          variantId: '90000000-0000-4000-8000-000000000010',
          slideNumber: 1,
          status: 'needs_review' as const,
          selected: false as const,
          model: 'seedream-pro' as const,
        },
      },
    })),
    research: vi.fn(async () => ({
      articleId: 'article-1',
      sourceIds: ['https://example.com/source'],
    })),
    persistArticle: vi.fn(async () => ({
      checkpoint: { articleId: 'article-1' },
      result: {
        success: true as const,
        data: {
          article_id: 'article-1',
          title: 'Article',
          summary: 'Summary',
          source_count: 1,
          sources: [{ url: 'https://example.com/source', title: 'Source', source_name: 'Example' }],
        },
      },
    })),
    review: vi.fn(async () => ({
      checkpoint: { contentOutputId: OUTPUT_ID, newStatus: 'approved' },
      result: {
        success: true as const,
        data: {
          contentOutputId: OUTPUT_ID,
          action: 'approve' as const,
          newStatus: 'approved',
          reason: null,
        },
      },
    })),
  }
}

describe('content effect handlers', () => {
  it('keeps the registered nine-operation pipeline order stable', () => {
    expect(CONTENT_PIPELINE_OPERATIONS).toEqual([
      'prepare',
      'generate-angles',
      'select-angle',
      'build-storyboard',
      'generate-content',
      'run-compliance',
      'render-carousel',
      'synthesize-audio',
      'finalize',
    ])
  })

  it('reads the canonical run from prior checkpoints and fences every paid phase', async () => {
    const caps = capabilities()
    const handler = createContentEffectHandlers(caps).generate_full_pipeline!
    const prior = {
      prepare: { runId: RUN_ID },
      'generate-angles': { runId: RUN_ID, angleIds: ['angle-1'] },
      'select-angle': { runId: RUN_ID, selectedAngleId: 'angle-1' },
      'build-storyboard': { runId: RUN_ID, storyboardId: 'storyboard-1' },
      'generate-content': { runId: RUN_ID, contentOutputId: OUTPUT_ID },
      'run-compliance': { runId: RUN_ID, contentOutputId: OUTPUT_ID, compliancePieceId: null },
      'render-carousel': { runId: RUN_ID, contentOutputId: OUTPUT_ID, skipped: true },
      'synthesize-audio': { runId: RUN_ID, contentOutputId: OUTPUT_ID, skipped: true },
    }

    for (const operationKey of CONTENT_PIPELINE_OPERATIONS) {
      const api = effects(prior)
      await handler(context('generate_full_pipeline', operationKey, {
        article_id: 'article-1',
        modality: 'text',
        format_description: 'A concise article',
      }, api))

      if (['generate-angles', 'select-angle', 'build-storyboard', 'generate-content'].includes(operationKey)) {
        expect(api.beginSubmission).toHaveBeenCalledTimes(1)
      } else {
        expect(api.beginSubmission).not.toHaveBeenCalled()
      }
      expect(api.markSucceeded).toHaveBeenCalledTimes(1)
      if (operationKey === 'finalize') expect(api.finalize).toHaveBeenCalledTimes(1)
    }

    expect(caps.prepare).toHaveBeenCalledTimes(1)
    expect(caps.generateAngles).toHaveBeenCalledWith(expect.objectContaining({ runId: RUN_ID }))
    expect(caps.finalize).toHaveBeenCalledWith(expect.objectContaining({ runId: RUN_ID }))
  })

  it('marks a provider timeout after contact indeterminate instead of returning a retryable checkpoint', async () => {
    const caps = capabilities()
    vi.mocked(caps.generateAngles).mockRejectedValueOnce(new Error('provider timeout'))
    const api = effects({ prepare: { runId: RUN_ID } })

    await expect(createContentEffectHandlers(caps).generate_full_pipeline!(
      context('generate_full_pipeline', 'generate-angles', {
        article_id: 'article-1',
        modality: 'text',
        format_description: 'Article',
      }, api),
    )).rejects.toThrow('provider timeout')

    expect(api.beginSubmission).toHaveBeenCalledTimes(1)
    expect(api.markFailed).toHaveBeenCalledTimes(1)
    expect(api.markSucceeded).not.toHaveBeenCalled()
  })

  it('refuses an unacknowledged brand-adapted carousel before preparing a run', async () => {
    const caps = capabilities()
    const api = effects({})

    await expect(createContentEffectHandlers(caps).generate_full_pipeline!(
      context('generate_full_pipeline', 'prepare', {
        article_id: 'article-1',
        modality: 'carousel',
        format_spec_id: 'carousel-spec-1',
        format_description: 'Five-slide carousel',
        target_slides: 5,
        carousel_fidelity_mode: 'brand_adapted',
      }, api),
    )).rejects.toThrow(/explicit operator acknowledgement/i)

    expect(caps.prepare).not.toHaveBeenCalled()
    expect(api.markFailed).toHaveBeenCalledTimes(1)
  })

  it('passes an acknowledged brand-adapted carousel contract into durable run preparation', async () => {
    const caps = capabilities()
    const api = effects({})

    await createContentEffectHandlers(caps).generate_full_pipeline!(
      context('generate_full_pipeline', 'prepare', {
        article_id: 'article-1',
        modality: 'carousel',
        format_spec_id: 'carousel-spec-1',
        format_description: 'Five-slide carousel',
        target_slides: 5,
        carousel_fidelity_mode: 'brand_adapted',
        acknowledge_style_count_mismatch: true,
      }, api),
    )

    expect(caps.prepare).toHaveBeenCalledWith(expect.objectContaining({
      formatIntent: expect.objectContaining({
        modality: 'carousel',
        slides: 5,
        carouselFidelityMode: 'brand_adapted',
        carouselStyleMismatchAcknowledged: true,
      }),
    }))
  })

  it('executes a bounded Seedream edit as a new unselected review variant', async () => {
    const caps = capabilities()
    const api = effects({})
    const handler = createContentEffectHandlers(caps).edit_carousel_image!

    await handler(context('edit_carousel_image', 'edit_image', {
      content_output_id: OUTPUT_ID,
      variant_id: '90000000-0000-4000-8000-000000000009',
      slide_number: 1,
      instruction: 'Replace the item inside the selected box with a red notebook.',
      selection: { type: 'bbox', x1: 100, y1: 200, x2: 600, y2: 750 },
      protected_areas: [{ type: 'bbox', x1: 700, y1: 20, x2: 980, y2: 160 }],
    }, api))

    expect(api.beginSubmission).toHaveBeenCalledTimes(1)
    expect(caps.editCarouselImage).toHaveBeenCalledWith(expect.objectContaining({
      contentOutputId: OUTPUT_ID,
      sourceVariantId: '90000000-0000-4000-8000-000000000009',
      slideNumber: 1,
      selection: { type: 'bbox', x1: 100, y1: 200, x2: 600, y2: 750 },
    }))
    expect(api.markSucceeded).toHaveBeenCalledWith(expect.objectContaining({
      sourceVariantId: '90000000-0000-4000-8000-000000000009',
      variantId: '90000000-0000-4000-8000-000000000010',
    }))
    expect(api.finalize).toHaveBeenCalledWith(expect.objectContaining({
      success: true,
      data: expect.objectContaining({ selected: false, model: 'seedream-pro' }),
    }))
  })

  it('persists research as two replayable operations and returns refusals as normal results', async () => {
    const caps = capabilities()
    const handlers = createContentEffectHandlers(caps)
    const researchApi = effects({})
    await handlers.research_topic!(context(
      'research_topic',
      'research',
      { topic: 'Malaysia energy policy' },
      researchApi,
    ))
    expect(researchApi.beginSubmission).not.toHaveBeenCalled()
    expect(researchApi.markSucceeded).toHaveBeenCalledWith({
      articleId: 'article-1',
      sourceIds: ['https://example.com/source'],
    })

    vi.mocked(caps.review).mockResolvedValueOnce({
      checkpoint: { contentOutputId: OUTPUT_ID, newStatus: 'refused' },
      result: { success: false, error: 'Independent human approval is required.' },
    })
    const reviewApi = effects({})
    await handlers.review_content!(context(
      'review_content',
      'review_status',
      { content_output_id: OUTPUT_ID, action: 'approve' },
      reviewApi,
    ))
    expect(reviewApi.markSucceeded).toHaveBeenCalledTimes(1)
    expect(reviewApi.finalize).toHaveBeenCalledWith({
      success: false,
      error: 'Independent human approval is required.',
    })
  })
})
