import { describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'

import {
  CONTENT_PIPELINE_OPERATIONS,
  createContentEffectHandlers,
  exampleStyleSetFromArgs,
  resolveGenerationLensId,
  postGuidelineNotice,
  referenceImageRefusal,
  resolveResearchPosture,
  settleFailedPipelineRun,
  type ContentEffectCapabilities,
} from '../content'
import {
  AgentEffectExecutorError,
  createHandlerEffects,
  type AgentEffectHandlerContext,
  type AgentEffectHandlerEffects,
} from '../../executor'
import { PrepareRunReadError } from '@/lib/automation/orchestrator'
import { CAROUSEL_EDIT_SHAPE_REFUSAL } from '@/lib/ai/seedream-image-edit-jobs'
import type { AgentEffectLedger } from '@/lib/agent/durable/effect-ledger'
import { createWorkflowToolAdapters } from '@/workflows/agent-tool-adapters'

// ENG-732 — the handler checks the output/variant pair before the submission starts; the fake
// service client here has no query chain, so the guard is stubbed and its refusal exercised below.
const resolveEditableCarouselVariant = vi.fn(async (): Promise<{
  id: string
  image_urls: unknown
  render_metadata: unknown
}> => ({
  id: 'variant',
  image_urls: ['https://x/slide-1.png'],
  render_metadata: { width: 1080, height: 1350 },
}))
const slideProbe = vi.fn(async (_url?: string): Promise<{ base64: string; mime: string } | null> => null)
vi.mock('@/lib/storage/stored-picture-fetch', async (original) => {
  const actual = await original<typeof import('@/lib/storage/stored-picture-fetch')>()
  return { ...actual, downloadStoredImageAsBase64: (url: string) => slideProbe(url) }
})
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(async () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { execution_profile: 'workspace' }, error: null }) }) }) }),
  })),
}))
vi.mock('@/lib/ai/seedream-image-edit-jobs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/seedream-image-edit-jobs')>()),
  resolveEditableCarouselVariant: (...args: unknown[]) => resolveEditableCarouselVariant(...args),
}))
import { INTENT_BOUNDS } from '@/lib/content/format-intent'

const CLEAN_SOURCE_QUALITY = {
  dropped_count: 0,
  reasons: [] as const,
  refill_ran: false,
  refill_skipped_no_budget: false,
  final_searched_count: 3,
}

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
  toolName: 'generate_full_pipeline' | 'edit_carousel_image' | 'decompose_carousel_image' | 'research_topic' | 'review_content',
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
          article: 'Article',
          gatedForApproval: false,
        },
      },
    })),
    editCarouselImage: vi.fn(async () => ({
      checkpoint: {
        editId: '92000000-0000-4000-8000-000000000012',
        contentOutputId: OUTPUT_ID,
        sourceVariantId: '90000000-0000-4000-8000-000000000009',
        slideNumber: 1,
      },
      result: {
        success: true as const,
        data: {
          editId: '92000000-0000-4000-8000-000000000012',
          contentOutputId: OUTPUT_ID,
          sourceVariantId: '90000000-0000-4000-8000-000000000009',
          slideNumber: 1,
          status: 'queued' as const,
          reservedCredits: 1 as const,
          model: 'seedream-pro' as const,
          note: 'The targeted edit is queued in the background. It is not ready yet.',
        },
      },
    })),
    decomposeCarouselImage: vi.fn(async () => ({
      checkpoint: {
        decompositionId: '91000000-0000-4000-8000-000000000011',
        contentOutputId: OUTPUT_ID,
        sourceVariantId: '90000000-0000-4000-8000-000000000009',
        slideNumber: 1,
      },
      result: {
        success: true as const,
        data: {
          decompositionId: '91000000-0000-4000-8000-000000000011',
          contentOutputId: OUTPUT_ID,
          sourceVariantId: '90000000-0000-4000-8000-000000000009',
          slideNumber: 1,
          status: 'queued' as const,
          size: 'auto' as const,
          reservedCredits: 5 as const,
          note: 'Layer decomposition is queued in the background. It is not ready yet.',
        },
      },
    })),
    research: vi.fn(async () => ({
      articleId: 'article-1',
      sourceIds: ['https://example.com/source'],
      researchPosture: 'current_news' as const,
      recency: {
        requested_days: 7,
        effective_days: 7,
        widened: false,
        newest_source_date: null,
        posture: 'current_news' as const,
        forced_news: false,
      },
      sourceQuality: CLEAN_SOURCE_QUALITY,
      searchFillTarget: 5,
    })),
    persistArticle: vi.fn(async (input) => ({
      checkpoint: { articleId: 'article-1', researchPosture: input.researchPosture },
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
  it('uses the canonical Master Lens instead of a divergent workspace pointer', async () => {
    let table = ''
    const from = vi.fn((nextTable: string) => {
      table = nextTable
      const builder: Record<string, unknown> = {}
      builder.select = () => builder
      builder.eq = () => builder
      builder.is = () => builder
      builder.single = async () => ({
        data: { lens_id: 'pointer-lens', is_personal: false },
        error: null,
      })
      builder.maybeSingle = async () => table === 'lenses'
        ? { data: { id: 'canonical-master' }, error: null }
        : { data: null, error: null }
      return builder
    })

    await expect(resolveGenerationLensId({ from } as never, 'workspace-1'))
      .resolves.toBe('canonical-master')
  })

  it('does not fall back to a denormalized workspace pointer when no canonical Master exists', async () => {
    const from = vi.fn(() => {
      const builder: Record<string, unknown> = {}
      builder.select = () => builder
      builder.eq = () => builder
      builder.is = () => builder
      builder.maybeSingle = async () => ({ data: null, error: null })
      return builder
    })

    await expect(resolveGenerationLensId({ from } as never, 'workspace-1'))
      .resolves.toBe('')
    expect(from).toHaveBeenCalledTimes(1)
  })

  it('does not fall back to a stale lens pointer when canonical Master lookup fails', async () => {
    let table = ''
    const builder: Record<string, unknown> = {}
    builder.select = () => builder
    builder.eq = () => builder
    builder.is = () => builder
    builder.single = async () => ({
      data: { lens_id: 'stale-pointer', is_personal: false },
      error: null,
    })
    builder.maybeSingle = async () => table === 'lenses'
      ? { data: null, error: { message: 'database offline' } }
      : { data: null, error: null }
    const client = {
      from(nextTable: string) {
        table = nextTable
        return builder
      },
    }

    await expect(resolveGenerationLensId(client as never, 'workspace-1'))
      .rejects.toMatchObject({ name: 'PrepareRunReadError' })
  })

  it('carries structured text kind through the durable prepare operation', async () => {
    const caps = capabilities()
    const api = effects({})

    await createContentEffectHandlers(caps).generate_full_pipeline!(context(
      'generate_full_pipeline',
      'prepare',
      {
        article_id: 'article-1',
        lens_id: 'lens-1',
        format_spec_id: 'custom-text-id',
        modality: 'text',
        format_description: 'An article about the Python script behind the outage',
        text_kind: 'article',
      },
      api,
    ))

    const input = vi.mocked(caps.prepare).mock.calls[0][0]
    expect(input.formatIntent).toEqual({
      modality: 'text',
      description: 'An article about the Python script behind the outage',
      textKind: 'article',
    })
  })

  it('ENG-1116: no photos on an article skips pictures on the durable intent', async () => {
    const caps = capabilities()
    const api = effects({})

    await createContentEffectHandlers(caps).generate_full_pipeline!(context(
      'generate_full_pipeline',
      'prepare',
      {
        article_id: 'article-1',
        lens_id: 'lens-1',
        format_spec_id: 'custom-text-id',
        modality: 'text',
        format_description: 'Write an article, start now, no photos.',
        text_kind: 'article',
      },
      api,
    ))

    expect(vi.mocked(caps.prepare).mock.calls[0][0].formatIntent).toEqual({
      modality: 'text',
      description: 'Write an article, start now, no photos.',
      textKind: 'article',
      skipPictures: true,
    })
  })

  it('ENG-992: carries the short / in-depth choice on an article, and never on a non-article', async () => {
    const caps = capabilities()
    const handlers = createContentEffectHandlers(caps)
    const args = (extra: Record<string, unknown>) => ({
      article_id: 'article-1',
      lens_id: 'lens-1',
      format_spec_id: 'custom-text-id',
      modality: 'text',
      format_description: 'An article',
      ...extra,
    })

    await handlers.generate_full_pipeline!(context('generate_full_pipeline', 'prepare', args({ text_kind: 'article', article_length: 'in_depth' }), effects({})))
    await handlers.generate_full_pipeline!(context('generate_full_pipeline', 'prepare', args({ text_kind: 'non_article', article_length: 'short' }), effects({})))
    await handlers.generate_full_pipeline!(context('generate_full_pipeline', 'prepare', args({ text_kind: 'article', article_length: 'enormous' }), effects({})))

    const intents = vi.mocked(caps.prepare).mock.calls.map((call) => call[0].formatIntent)
    expect(intents[0]).toMatchObject({ textKind: 'article', articleLength: 'in_depth' })
    expect(intents[1]).not.toHaveProperty('articleLength')
    expect(intents[2]).not.toHaveProperty('articleLength')
  })

  it('ENG-343: carries the operator craft direction into the run intent, clamped', async () => {
    const caps = capabilities()

    await createContentEffectHandlers(caps).generate_full_pipeline!(context(
      'generate_full_pipeline',
      'prepare',
      {
        article_id: 'article-1',
        lens_id: 'lens-1',
        format_spec_id: 'custom-text-id',
        modality: 'text',
        format_description: 'A commentary article',
        text_kind: 'article',
        instructions: 'Follow the money. Open on a hook. Coffee-shop voice.',
      },
      effects({}),
    ))

    expect(vi.mocked(caps.prepare).mock.calls[0][0].formatIntent).toEqual({
      modality: 'text',
      description: 'A commentary article',
      instructions: 'Follow the money. Open on a hook. Coffee-shop voice.',
      textKind: 'article',
    })
  })

  it('ENG-343: bounds the direction at the write seam, not only on the way back out', async () => {
    const caps = capabilities()

    await createContentEffectHandlers(caps).generate_full_pipeline!(context(
      'generate_full_pipeline',
      'prepare',
      {
        article_id: 'article-1',
        lens_id: 'lens-1',
        format_spec_id: 'custom-text-id',
        modality: 'text',
        format_description: 'A commentary article',
        text_kind: 'article',
        instructions: 'y'.repeat(INTENT_BOUNDS.instructionsMaxChars + 400),
      },
      effects({}),
    ))

    const intent = vi.mocked(caps.prepare).mock.calls[0][0].formatIntent as { instructions: string }
    expect(intent.instructions).toHaveLength(INTENT_BOUNDS.instructionsMaxChars)
  })

  it('ENG-890: carries the operator\'s own draft verbatim on a carousel, bounded, and never on text', async () => {
    const caps = capabilities()
    const draft = "You've probably driven past three listed companies today.\n\nYou just didn't clock it."
    await createContentEffectHandlers(caps).generate_full_pipeline!(context(
      'generate_full_pipeline',
      'prepare',
      {
        article_id: 'article-1',
        lens_id: 'lens-1',
        format_spec_id: 'carousel-5-id',
        modality: 'carousel',
        format_description: 'A storytelling carousel from the operator\'s draft',
        operator_copy: `  ${draft}\n`,
      },
      effects({}),
    ))
    expect(vi.mocked(caps.prepare).mock.calls[0][0].formatIntent).toMatchObject({ operatorCopy: draft })

    await createContentEffectHandlers(caps).generate_full_pipeline!(context(
      'generate_full_pipeline',
      'prepare',
      {
        article_id: 'article-1',
        lens_id: 'lens-1',
        format_spec_id: 'carousel-5-id',
        modality: 'carousel',
        format_description: 'A carousel',
        operator_copy: 'z'.repeat(INTENT_BOUNDS.operatorCopyMaxChars + 100),
      },
      effects({}),
    ))
    const bounded = vi.mocked(caps.prepare).mock.calls[1][0].formatIntent as { operatorCopy: string }
    expect(bounded.operatorCopy).toHaveLength(INTENT_BOUNDS.operatorCopyMaxChars)

    await createContentEffectHandlers(caps).generate_full_pipeline!(context(
      'generate_full_pipeline',
      'prepare',
      {
        article_id: 'article-1',
        lens_id: 'lens-1',
        format_spec_id: 'custom-text-id',
        modality: 'text',
        text_kind: 'article',
        format_description: 'An article',
        operator_copy: draft,
      },
      effects({}),
    ))
    expect(vi.mocked(caps.prepare).mock.calls[2][0].formatIntent).not.toHaveProperty('operatorCopy')
  })

  it('ENG-343: omits the key entirely when no direction was given', async () => {
    const caps = capabilities()

    await createContentEffectHandlers(caps).generate_full_pipeline!(context(
      'generate_full_pipeline',
      'prepare',
      {
        article_id: 'article-1',
        lens_id: 'lens-1',
        format_spec_id: 'custom-text-id',
        modality: 'text',
        format_description: 'A commentary article',
        text_kind: 'article',
        instructions: '   ',
      },
      effects({}),
    ))

    expect(vi.mocked(caps.prepare).mock.calls[0][0].formatIntent).not.toHaveProperty('instructions')
  })

  it('ignores text_kind on non-text durable requests', async () => {
    const caps = capabilities()
    const api = effects({})

    await createContentEffectHandlers(caps).generate_full_pipeline!(context(
      'generate_full_pipeline',
      'prepare',
      {
        article_id: 'article-1',
        lens_id: 'lens-1',
        format_spec_id: 'carousel-id',
        modality: 'carousel',
        format_description: 'An article carousel',
        text_kind: 'article',
      },
      api,
    ))

    expect(vi.mocked(caps.prepare).mock.calls[0][0].formatIntent).not.toHaveProperty('textKind')
  })

  it('pins durable chat carousels to the AI whole-slide default despite stale arguments', async () => {
    const caps = capabilities()
    const api = effects({})

    await createContentEffectHandlers(caps).generate_full_pipeline!(context(
      'generate_full_pipeline',
      'prepare',
      {
        article_id: 'article-1',
        lens_id: 'lens-1',
        format_spec_id: 'carousel-id',
        modality: 'carousel',
        format_description: 'Use the selected image as the carousel style',
        carousel_render_method: 'ai_reference',
        carousel_image_model: 'seedream-pro',
      },
      api,
    ))

    expect(vi.mocked(caps.prepare).mock.calls[0][0].formatIntent).toEqual({
      modality: 'carousel',
      description: 'Use the selected image as the carousel style',
      carouselRenderMethod: 'ai_reference',
    })
  })

  it('ENG-757 / ENG-891: a real-photos ask is painted (photo windows) and the policy rides the intent; a Graphic never takes it', async () => {
    const caps = capabilities()
    const api = effects({})
    const handlers = createContentEffectHandlers(caps)

    await handlers.generate_full_pipeline!(context('generate_full_pipeline', 'prepare', {
      article_id: 'article-1',
      lens_id: 'lens-1',
      format_spec_id: 'carousel-id',
      modality: 'carousel',
      format_description: 'A carousel with the real photos from the sources',
      photo_policy: 'real_photos_with_people',
    }, api))
    expect(vi.mocked(caps.prepare).mock.calls.at(-1)?.[0].formatIntent).toEqual({
      modality: 'carousel',
      description: 'A carousel with the real photos from the sources',
      carouselRenderMethod: 'ai_reference',
      photoPolicy: 'real_photos_with_people',
    })

    await handlers.generate_full_pipeline!(context('generate_full_pipeline', 'prepare', {
      article_id: 'article-1',
      lens_id: 'lens-1',
      format_spec_id: 'carousel-id',
      modality: 'image',
      format_description: 'One graphic',
      photo_policy: 'real_photos',
    }, api))
    const graphicIntent = vi.mocked(caps.prepare).mock.calls.at(-1)?.[0].formatIntent as Record<string, unknown>
    expect(graphicIntent.photoPolicy).toBeUndefined()
    expect(graphicIntent.carouselRenderMethod).toBe('ai_reference')
  })

  it('ENG-761: an illustrations-only ask rides the intent, keeps the painted path, and refuses alongside slide_photos', async () => {
    const caps = capabilities()
    const api = effects({})
    const handlers = createContentEffectHandlers(caps)
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    const ws = '50000000-0000-4000-8000-000000000005'

    await handlers.generate_full_pipeline!(context('generate_full_pipeline', 'prepare', {
      article_id: 'article-1',
      lens_id: 'lens-1',
      format_spec_id: 'carousel-id',
      modality: 'carousel',
      format_description: 'A carousel, illustrations only',
      photo_policy: 'illustrations_only',
    }, api))
    expect(vi.mocked(caps.prepare).mock.calls.at(-1)?.[0].formatIntent).toEqual({
      modality: 'carousel',
      description: 'A carousel, illustrations only',
      carouselRenderMethod: 'ai_reference',
      photoPolicy: 'illustrations_only',
    })

    await expect(handlers.generate_full_pipeline!(context('generate_full_pipeline', 'prepare', {
      article_id: 'article-1',
      lens_id: 'lens-1',
      format_spec_id: 'carousel-id',
      modality: 'carousel',
      format_description: 'Illustrations only, but place my photo',
      photo_policy: 'illustrations_only',
      slide_photos: [`agent-chat-attachments/${ws}/one.jpg`],
    }, api))).rejects.toThrow(/contradict each other[\s\S]*NOT generated/)
    delete process.env.NEXT_PUBLIC_SUPABASE_URL
  })

  it('ENG-856: "no illustrations" rides the intent beside a photo-placing policy, and refuses beside illustrations_only', async () => {
    const caps = capabilities()
    const api = effects({})
    const handlers = createContentEffectHandlers(caps)
    const base = { article_id: 'article-1', lens_id: 'lens-1', format_spec_id: 'carousel-id', modality: 'carousel' }

    // Staging 92e98e46's ask, with the flag this time.
    await handlers.generate_full_pipeline!(context('generate_full_pipeline', 'prepare', {
      ...base,
      format_description: 'A 5-slide Instagram carousel about the Paramount–Warner Bros. Discovery merger fight',
      photo_policy: 'real_photos',
      no_illustrations: true,
    }, api))
    expect(vi.mocked(caps.prepare).mock.calls.at(-1)?.[0].formatIntent).toEqual({
      modality: 'carousel',
      description: 'A 5-slide Instagram carousel about the Paramount–Warner Bros. Discovery merger fight',
      slides: 5,
      carouselRenderMethod: 'ai_reference',
      photoPolicy: 'real_photos',
      noIllustrations: true,
    })

    // The flag alone implies real photos (painted into photo windows, ENG-891).
    await handlers.generate_full_pipeline!(context('generate_full_pipeline', 'prepare', {
      ...base,
      format_description: 'A carousel on the merger',
      no_illustrations: true,
    }, api))
    expect(vi.mocked(caps.prepare).mock.calls.at(-1)?.[0].formatIntent).toMatchObject({
      carouselRenderMethod: 'ai_reference',
      photoPolicy: 'real_photos',
      noIllustrations: true,
    })

    // Without the ask: exactly today's intent, no flag.
    await handlers.generate_full_pipeline!(context('generate_full_pipeline', 'prepare', {
      ...base,
      format_description: 'A carousel with real photos',
      photo_policy: 'real_photos',
    }, api))
    expect(vi.mocked(caps.prepare).mock.calls.at(-1)?.[0].formatIntent).toEqual({
      modality: 'carousel',
      description: 'A carousel with real photos',
      carouselRenderMethod: 'ai_reference',
      photoPolicy: 'real_photos',
    })

    await expect(handlers.generate_full_pipeline!(context('generate_full_pipeline', 'prepare', {
      ...base,
      format_description: 'Illustrations only',
      photo_policy: 'illustrations_only',
      no_illustrations: true,
    }, api))).rejects.toThrow(/contradict each other[\s\S]*NOT generated/)
  })

  it('ENG-757 B: slide_photos ride the intent as {bucket}/{path}, are painted into photo windows (ENG-891), and a sibling path refuses loudly', async () => {
    const caps = capabilities()
    const api = effects({})
    const handlers = createContentEffectHandlers(caps)
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    const ws = '50000000-0000-4000-8000-000000000005'

    await handlers.generate_full_pipeline!(context('generate_full_pipeline', 'prepare', {
      article_id: 'article-1',
      lens_id: 'lens-1',
      format_spec_id: 'carousel-id',
      modality: 'carousel',
      format_description: 'A carousel using the attached photos',
      slide_photos: [`agent-chat-attachments/${ws}/one.jpg`, `https://projectref.supabase.co/storage/v1/object/sign/brand-kit-assets/${ws}/two.png?token=secret`],
    }, api))
    expect(vi.mocked(caps.prepare).mock.calls.at(-1)?.[0].formatIntent).toEqual({
      modality: 'carousel',
      description: 'A carousel using the attached photos',
      carouselRenderMethod: 'ai_reference',
      operatorPhotos: [`agent-chat-attachments/${ws}/one.jpg`, `brand-kit-assets/${ws}/two.png`],
    })

    await expect(handlers.generate_full_pipeline!(context('generate_full_pipeline', 'prepare', {
      article_id: 'article-1',
      lens_id: 'lens-1',
      format_spec_id: 'carousel-id',
      modality: 'carousel',
      format_description: 'A carousel using a stolen photo',
      slide_photos: ['agent-chat-attachments/60000000-0000-4000-8000-000000000006/stolen.jpg'],
    }, api))).rejects.toThrow(/Slide photo "agent-chat-attachments\/6000[\s\S]*NOT generated[\s\S]*Do NOT retry this generation without slide_photos/)
    delete process.env.NEXT_PUBLIC_SUPABASE_URL
  })

  it('ENG-979: logo_image rides the intent as operatorLogo, never as a slide photo or style reference; a Graphic or sibling path refuses', async () => {
    const caps = capabilities()
    const api = effects({})
    const handlers = createContentEffectHandlers(caps)
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    const ws = '50000000-0000-4000-8000-000000000005'
    const logo = `agent-chat-attachments/${ws}/logo.png`
    const base = { article_id: 'article-1', lens_id: 'lens-1', format_spec_id: 'carousel-id', modality: 'carousel' }

    await handlers.generate_full_pipeline!(context('generate_full_pipeline', 'prepare', {
      ...base,
      format_description: 'A carousel with our logo on every slide',
      logo_image: logo,
      slide_photos: [logo, `agent-chat-attachments/${ws}/photo.jpg`],
      reference_images: [logo],
    }, api))
    const prepared = vi.mocked(caps.prepare).mock.calls.at(-1)?.[0]
    expect(prepared?.formatIntent).toEqual({
      modality: 'carousel',
      description: 'A carousel with our logo on every slide',
      carouselRenderMethod: 'ai_reference',
      operatorPhotos: [`agent-chat-attachments/${ws}/photo.jpg`],
      operatorLogo: logo,
      // ENG-979 follow-up — "our logo on every slide" in the description is the every-slide ask.
      logoEverySlide: true,
    })
    expect(prepared?.adHocReferences).toBeUndefined()

    await expect(handlers.generate_full_pipeline!(context('generate_full_pipeline', 'prepare', {
      ...base,
      modality: 'image',
      format_description: 'One picture with our logo',
      logo_image: logo,
    }, api))).rejects.toThrow(/logo_image works on carousels only[\s\S]*NOT generated/)
    await expect(handlers.generate_full_pipeline!(context('generate_full_pipeline', 'prepare', {
      ...base,
      format_description: 'A carousel with a stolen logo',
      logo_image: 'agent-chat-attachments/60000000-0000-4000-8000-000000000006/logo.png',
    }, api))).rejects.toThrow(/Logo "agent-chat-attachments\/6000[\s\S]*NOT generated[\s\S]*without logo_image/)
    delete process.env.NEXT_PUBLIC_SUPABASE_URL
  })

  it('lets an explicit posture win without reading workspace defaults', async () => {
    const from = vi.fn(() => { throw new Error('workspace defaults must not be read') })
    await expect(resolveResearchPosture(
      { from } as never,
      'workspace-1',
      'evergreen',
    )).resolves.toBe('evergreen')
    expect(from).not.toHaveBeenCalled()
  })

  it('uses the confirmed approved workspace posture when no argument is explicit', async () => {
    let table = ''
    const builder: Record<string, unknown> = {}
    builder.select = () => builder
    builder.eq = () => builder
    builder.is = () => builder
    builder.maybeSingle = async () => {
      if (table === 'lenses') return { data: { id: 'lens-1' }, error: null }
      if (table === 'lens_versions') {
        return {
          data: {
            id: 'lv-1',
            version_number: 1,
            is_definitive: true,
            lens_type: 'master',
            json_payload: null,
            created_at: null,
            writer_target_article_words: null,
            writer_article_min_words: null,
            writer_article_max_words: null,
            writer_max_sentence_words: 20,
            writer_max_paragraph_sentences: 4,
            writer_max_paragraph_words: 45,
            writer_forbid_body_questions: true,
            writer_forbid_body_exclamations: true,
            writer_opening_summary_enabled: true,
            writer_opening_summary_bullet_count: 3,
            writer_opening_summary_max_words_per_bullet: 35,
            writer_research_posture: 'evergreen',
            writer_constraints_confirmed_at: '2026-08-11T00:00:00.000Z',
            writer_constraints_confirmed_by: 'staff-1',
            writer_constraints_confirmed_by_name: 'Editor',
          },
          error: null,
        }
      }
      return { data: null, error: null }
    }
    const client = {
      from(nextTable: string) {
        table = nextTable
        return builder
      },
    }

    await expect(resolveResearchPosture(client as never, 'workspace-1')).resolves.toBe('evergreen')
  })

  it('makes a failed workspace master-lens lookup retryable instead of selecting news posture', async () => {
    const builder: Record<string, unknown> = {}
    builder.select = () => builder
    builder.eq = () => builder
    builder.is = () => builder
    builder.maybeSingle = async () => ({ data: null, error: { message: 'database offline' } })
    const client = { from: () => builder }

    const result = resolveResearchPosture(client as never, 'workspace-1')
    await expect(result).rejects.toMatchObject({
      code: 'DATABASE_UNAVAILABLE',
      status: 503,
    })
  })

  it('makes an approved-lens resolution error retryable instead of selecting news posture', async () => {
    let table = ''
    const builder: Record<string, unknown> = {}
    builder.select = () => builder
    builder.eq = () => builder
    builder.is = () => builder
    builder.order = () => builder
    builder.limit = () => builder
    builder.maybeSingle = async () => table === 'lenses'
      ? { data: { id: 'lens-1' }, error: null }
      : { data: null, error: { message: 'lens versions unavailable' } }
    const client = { from: (nextTable: string) => { table = nextTable; return builder } }

    const result = resolveResearchPosture(client as never, 'workspace-1')
    await expect(result).rejects.toMatchObject({
      code: 'DATABASE_UNAVAILABLE',
      status: 503,
    })
  })

  it('passes a retryable posture lookup failure through handler settlement', async () => {
    const caps = capabilities()
    const unavailable = new AgentEffectExecutorError(
      'DATABASE_UNAVAILABLE',
      503,
      undefined,
      'Workspace research posture could not be read; retry.',
    )
    vi.mocked(caps.research).mockRejectedValueOnce(unavailable)
    const api = effects({})

    await expect(createContentEffectHandlers(caps).research_topic!(context(
      'research_topic',
      'research',
      { topic: 'Oil and the UAE' },
      api,
    ))).rejects.toBe(unavailable)

    expect(api.markFailed).toHaveBeenCalledWith(unavailable)
    expect(api.markSucceeded).not.toHaveBeenCalled()
  })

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

  it('normalizes a prepare database read failure before durable settlement', async () => {
    const caps = capabilities()
    vi.mocked(caps.prepare).mockRejectedValueOnce(
      new PrepareRunReadError('Article could not be read; retry the run'),
    )
    const api = effects({})

    await expect(createContentEffectHandlers(caps).generate_full_pipeline!(context(
      'generate_full_pipeline',
      'prepare',
      {
        article_id: 'article-1',
        modality: 'text',
        format_description: 'A concise article',
      },
      api,
    ))).rejects.toMatchObject({
      code: 'DATABASE_UNAVAILABLE',
      status: 503,
    })

    expect(api.markFailed).toHaveBeenCalledWith(expect.objectContaining({
      code: 'DATABASE_UNAVAILABLE',
      status: 503,
    }))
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

  it('ENG-609 — the durable executor carries end_card, and reads "single card" when the flag is missing', async () => {
    const caps = capabilities()
    const api = effects({})

    await createContentEffectHandlers(caps).generate_full_pipeline!(
      context('generate_full_pipeline', 'prepare', {
        article_id: 'article-1',
        modality: 'carousel',
        format_spec_id: 'carousel-spec-1',
        format_description: 'A single card for the daily brief',
      }, api),
    )

    expect(caps.prepare).toHaveBeenCalledWith(expect.objectContaining({
      formatIntent: expect.objectContaining({ modality: 'carousel', slides: 2, endCard: true }),
    }))
  })

  it('ENG-609 — refuses end_card on a one-slide deck before preparing a run', async () => {
    const caps = capabilities()
    const api = effects({})

    await expect(createContentEffectHandlers(caps).generate_full_pipeline!(
      context('generate_full_pipeline', 'prepare', {
        article_id: 'article-1',
        modality: 'carousel',
        format_spec_id: 'carousel-spec-1',
        format_description: 'One image',
        target_slides: 1,
        end_card: true,
      }, api),
    )).rejects.toThrow(/end_card needs at least 2 slides/)

    expect(caps.prepare).not.toHaveBeenCalled()
  })

  it('queues a bounded Seedream edit as durable background work', async () => {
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
      editId: '92000000-0000-4000-8000-000000000012',
      sourceVariantId: '90000000-0000-4000-8000-000000000009',
    }))
    expect(api.finalize).toHaveBeenCalledWith(expect.objectContaining({
      success: true,
      data: expect.objectContaining({ status: 'queued', reservedCredits: 1, model: 'seedream-pro' }),
    }))
  })

  it('ENG-2447: an ask for a real photo is refused before any spend, naming the photo search to call instead', async () => {
    const caps = capabilities()
    const api = effects({})
    const handler = createContentEffectHandlers(caps).edit_carousel_image!

    await expect(handler(context('edit_carousel_image', 'edit_image', {
      content_output_id: OUTPUT_ID,
      variant_id: '90000000-0000-4000-8000-000000000009',
      slide_number: 2,
      instruction: 'Replace the picture with an authentic photo of MS Dhoni lifting the trophy.',
      selection: { type: 'bbox', x1: 0, y1: 0, x2: 999, y2: 999 },
    }, api))).rejects.toThrow(/change_carousel_slides \(action "redo", slides \[2\]\) with search_again true/)

    expect(api.beginSubmission).not.toHaveBeenCalled()
    expect(caps.editCarouselImage).not.toHaveBeenCalled()
  })

  it('ENG-732: a mismatched output/variant pair is refused BEFORE the submission starts, naming the editable variant', async () => {
    const caps = capabilities()
    const api = effects({})
    const handler = createContentEffectHandlers(caps).edit_carousel_image!
    const refusal = new Error('Variant wrong is not a completed AI + references render of piece out. The editable render of that piece is variant right — call edit_carousel_image again with variant_id "right".')
    resolveEditableCarouselVariant.mockRejectedValueOnce(refusal)

    await expect(handler(context('edit_carousel_image', 'edit_image', {
      content_output_id: OUTPUT_ID,
      variant_id: '90000000-0000-4000-8000-000000000009',
      slide_number: 1,
      instruction: 'Make the arrows bigger.',
      selection: { type: 'bbox', x1: 0, y1: 0, x2: 999, y2: 999 },
    }, api))).rejects.toThrow(/editable render of that piece is variant right/)

    expect(api.beginSubmission).not.toHaveBeenCalled()
    expect(caps.editCarouselImage).not.toHaveBeenCalled()
    expect(api.markFailed).toHaveBeenCalledWith(refusal)
  })

  it('refuses an unsized deck before the submission, records failed, and the chat tool returns the sentence', async () => {
    const caps = capabilities()
    const settlements: Array<{ newState: string; safeError?: { code?: string; message?: string; retryable?: boolean } }> = []
    const api = createHandlerEffects({
      ledger: {
        async beginOperationSubmission() {
          throw new Error('submission should not start')
        },
        async completeOperation(input: { newState: string; safeError?: Record<string, unknown> }) {
          settlements.push({
            newState: input.newState,
            safeError: input.safeError as { code?: string; message?: string; retryable?: boolean },
          })
        },
        finalizeEffectCommand: async () => undefined,
      } as unknown as AgentEffectLedger,
      effect: { id: EFFECT_ID, claimToken: 'parent-token' } as never,
      operation: {
        operationKey: 'edit_image',
        state: 'claimed',
        submissionStartedAt: null,
        claimToken: 'operation-token',
      } as never,
      finalOperation: true,
      projectCheckpoint: (value) => value as Record<string, unknown>,
      projectFinal: (value) => value as Record<string, unknown>,
      getPriorCheckpoint: async () => ({}),
    })
    const handler = createContentEffectHandlers(caps).edit_carousel_image!
    const unsized = {
      id: 'variant',
      image_urls: ['https://x/slide-1.png'],
      render_metadata: { renderer: 'ai_reference' },
    }
    const args = {
      content_output_id: OUTPUT_ID,
      variant_id: '90000000-0000-4000-8000-000000000009',
      slide_number: 1,
      instruction: 'Make the arrows bigger.',
      selection: { type: 'bbox', x1: 0, y1: 0, x2: 999, y2: 999 },
    }
    resolveEditableCarouselVariant.mockResolvedValueOnce(unsized)
    slideProbe.mockResolvedValueOnce(null)
    await expect(handler(context('edit_carousel_image', 'edit_image', args, api))).rejects.toMatchObject({
      code: 'EXECUTION_FAILED',
      status: 422,
      message: CAROUSEL_EDIT_SHAPE_REFUSAL,
    })

    const tall = await sharp({ create: { width: 1080, height: 1440, channels: 3, background: '#112233' } }).png().toBuffer()
    resolveEditableCarouselVariant.mockResolvedValueOnce(unsized)
    slideProbe.mockResolvedValueOnce({ base64: tall.toString('base64'), mime: 'image/png' })
    const again = createHandlerEffects({
      ledger: {
        async beginOperationSubmission() {
          throw new Error('submission should not start')
        },
        async completeOperation(input: { newState: string; safeError?: Record<string, unknown> }) {
          settlements.push({
            newState: input.newState,
            safeError: input.safeError as { code?: string; message?: string; retryable?: boolean },
          })
        },
        finalizeEffectCommand: async () => undefined,
      } as unknown as AgentEffectLedger,
      effect: { id: EFFECT_ID, claimToken: 'parent-token' } as never,
      operation: {
        operationKey: 'edit_image',
        state: 'claimed',
        submissionStartedAt: null,
        claimToken: 'operation-token',
      } as never,
      finalOperation: true,
      projectCheckpoint: (value) => value as Record<string, unknown>,
      projectFinal: (value) => value as Record<string, unknown>,
      getPriorCheckpoint: async () => ({}),
    })
    await expect(handler(context('edit_carousel_image', 'edit_image', args, again))).rejects.toMatchObject({
      status: 422,
      message: CAROUSEL_EDIT_SHAPE_REFUSAL,
    })

    expect(settlements).toEqual([
      { newState: 'failed', safeError: expect.objectContaining({ code: 'EXECUTION_FAILED', message: CAROUSEL_EDIT_SHAPE_REFUSAL, retryable: false }) },
      { newState: 'failed', safeError: expect.objectContaining({ code: 'EXECUTION_FAILED', message: CAROUSEL_EDIT_SHAPE_REFUSAL, retryable: false }) },
    ])
    expect(caps.editCarouselImage).not.toHaveBeenCalled()

    const adapters = createWorkflowToolAdapters({
      task: {
        id: TASK_ID,
        workspaceId: '50000000-0000-4000-8000-000000000005',
        actorUserId: '60000000-0000-4000-8000-000000000006',
        conversationId: '70000000-0000-4000-8000-000000000007',
      },
      executeLocalTool: vi.fn(),
      sendEffectCommand: vi.fn(async () => {
        throw Object.assign(new Error(`EXECUTION_FAILED: ${CAROUSEL_EDIT_SHAPE_REFUSAL}`), { name: 'FatalError' })
      }),
    })
    await expect(adapters.edit_carousel_image.execute(args, { toolCallId: 'edit-shape' })).resolves.toEqual({
      success: false,
      error: CAROUSEL_EDIT_SHAPE_REFUSAL,
    })
  })

  it('queues carousel layer decomposition as a durable asynchronous effect', async () => {
    const caps = capabilities()
    const api = effects({})
    const handler = createContentEffectHandlers(caps).decompose_carousel_image!

    await handler(context('decompose_carousel_image', 'queue_decomposition', {
      content_output_id: OUTPUT_ID,
      variant_id: '90000000-0000-4000-8000-000000000009',
      slide_number: 1,
      size: 'auto',
    }, api))

    expect(api.beginSubmission).toHaveBeenCalledTimes(1)
    expect(caps.decomposeCarouselImage).toHaveBeenCalledWith(expect.objectContaining({
      contentOutputId: OUTPUT_ID,
      sourceVariantId: '90000000-0000-4000-8000-000000000009',
      slideNumber: 1,
      size: 'auto',
    }))
    expect(api.markSucceeded).toHaveBeenCalledWith(expect.objectContaining({
      decompositionId: '91000000-0000-4000-8000-000000000011',
    }))
    expect(api.finalize).toHaveBeenCalledWith(expect.objectContaining({
      success: true,
      data: expect.objectContaining({ status: 'queued', reservedCredits: 5 }),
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
    expect(researchApi.markSucceeded).toHaveBeenCalledWith(expect.objectContaining({
      articleId: 'article-1',
      sourceIds: ['https://example.com/source'],
      researchPosture: 'current_news',
      recency: expect.objectContaining({ effective_days: 7, widened: false }),
    }))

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

  it('ENG-890 follow-up — background_topics reach the research capability; absent, nothing is added', async () => {
    const caps = capabilities()
    const handlers = createContentEffectHandlers(caps)
    await handlers.research_topic!(context(
      'research_topic',
      'research',
      { topic: 'Top Glove latest results', background_topics: ['Top Glove founding history'] },
      effects({}),
    ))
    expect(caps.research).toHaveBeenCalledWith(expect.objectContaining({ backgroundTopics: ['Top Glove founding history'] }))

    vi.mocked(caps.research).mockClear()
    await handlers.research_topic!(context('research_topic', 'research', { topic: 'Top Glove latest results' }, effects({})))
    expect(vi.mocked(caps.research).mock.calls[0][0]).not.toHaveProperty('backgroundTopics')
  })

  it('resumes a legacy v1 research checkpoint with the pre-posture current-news default', async () => {
    const caps = capabilities()
    const handlers = createContentEffectHandlers(caps)
    const persistApi = effects({
      research: {
        articleId: 'article-1',
        sourceIds: ['https://example.com/source'],
      },
    })
    await handlers.research_topic!(context(
      'research_topic',
      'persist_article',
      { topic: 'Oil and the UAE', research_posture: 'evergreen' },
      persistApi,
    ))

    expect(caps.persistArticle).toHaveBeenCalledWith(expect.objectContaining({
      articleId: 'article-1',
      sourceIds: ['https://example.com/source'],
      researchPosture: 'current_news',
    }))
    expect(persistApi.markSucceeded).toHaveBeenCalledWith({
      articleId: 'article-1',
      researchPosture: 'current_news',
    })
  })

  /**
   * ENG-578 — the link that was missing between the two durable operations.
   *
   * `research` wrote `unverifiedReason` onto its checkpoint and `persistArticle` already knew how to
   * emit `unverified_reason` from it (ENG-568) — but nothing here read the field back out, so on the
   * runtime that actually serves live chat the operator was never told a piece cannot be published.
   * A field written and read with a broken link in the middle: every layer looks correct alone.
   */
  it('threads unverifiedReason from the research checkpoint into persistArticle', async () => {
    const caps = capabilities()
    const handlers = createContentEffectHandlers(caps)
    const persistApi = effects({
      research: {
        articleId: 'article-1',
        sourceIds: ['https://www.instagram.com/p/Dc-80U3DBoN/'],
        researchPosture: 'current_news',
        unverifiedReason: 'social_only',
      },
    })
    await handlers.research_topic!(context(
      'research_topic',
      'persist_article',
      { topic: 'a viral clip' },
      persistApi,
    ))
    expect(caps.persistArticle).toHaveBeenCalledWith(expect.objectContaining({
      unverifiedReason: 'social_only',
    }))
  })

  it('ENG-890 follow-up (PR #1247 round 3, findings 4 and 14) — threads backgroundNotResearched and replacedArticle the same way', async () => {
    const caps = capabilities()
    const handlers = createContentEffectHandlers(caps)
    const persistApi = effects({
      research: {
        articleId: 'article-1',
        sourceIds: ['https://example.com/source'],
        researchPosture: 'current_news',
        backgroundNotResearched: [{ part: 'Company background', reason: 'not_asked' }],
        replacedArticle: { articleId: 'article-0', title: 'Top Glove founding history' },
      },
    })
    await handlers.research_topic!(context('research_topic', 'persist_article', { topic: 'Top Glove' }, persistApi))
    expect(caps.persistArticle).toHaveBeenCalledWith(expect.objectContaining({
      backgroundNotResearched: [{ part: 'Company background', reason: 'not_asked' }],
      replacedArticle: { articleId: 'article-0', title: 'Top Glove founding history' },
    }))
  })

  it('passes no unverifiedReason when the research checkpoint carries none', async () => {
    const caps = capabilities()
    const handlers = createContentEffectHandlers(caps)
    const persistApi = effects({
      research: {
        articleId: 'article-1',
        sourceIds: ['https://example.com/source'],
        researchPosture: 'current_news',
      },
    })
    await handlers.research_topic!(context(
      'research_topic',
      'persist_article',
      { topic: 'Oil and the UAE' },
      persistApi,
    ))
    // `undefined`, never the empty string: `persistArticle` spreads this into the result only when
    // truthy, and an empty string would read as "we checked and there is no reason" to every later
    // layer rather than "no judgement was recorded".
    expect(caps.persistArticle).toHaveBeenCalledWith(expect.objectContaining({
      unverifiedReason: undefined,
    }))
  })

  it('carries a new evergreen posture through both durable checkpoints', async () => {
    const caps = capabilities()
    vi.mocked(caps.research).mockResolvedValueOnce({
      articleId: 'article-1',
      sourceIds: ['https://example.com/source'],
      researchPosture: 'evergreen',
      recency: {
        requested_days: null,
        effective_days: null,
        widened: false,
        newest_source_date: null,
        posture: 'evergreen',
        forced_news: false,
      },
      sourceQuality: CLEAN_SOURCE_QUALITY,
      searchFillTarget: 5,
    })
    const handlers = createContentEffectHandlers(caps)
    const researchApi = effects({})

    await handlers.research_topic!(context(
      'research_topic',
      'research',
      { topic: 'Oil and the UAE', research_posture: 'evergreen' },
      researchApi,
    ))
    expect(researchApi.markSucceeded).toHaveBeenCalledWith(expect.objectContaining({
      articleId: 'article-1',
      sourceIds: ['https://example.com/source'],
      researchPosture: 'evergreen',
      recency: expect.objectContaining({ posture: 'evergreen', effective_days: null }),
    }))

    const persistApi = effects({
      research: {
        articleId: 'article-1',
        sourceIds: ['https://example.com/source'],
        researchPosture: 'evergreen',
      },
    })
    await handlers.research_topic!(context(
      'research_topic',
      'persist_article',
      { topic: 'Oil and the UAE', research_posture: 'evergreen' },
      persistApi,
    ))
    expect(caps.persistArticle).toHaveBeenCalledWith(expect.objectContaining({
      researchPosture: 'evergreen',
    }))
    expect(persistApi.markSucceeded).toHaveBeenCalledWith({
      articleId: 'article-1',
      researchPosture: 'evergreen',
    })
  })
})

describe('settleFailedPipelineRun', () => {
  function stubClient() {
    const runUpdates: Array<Record<string, unknown>> = []
    const runFilters: Array<Record<string, unknown>> = []
    const inserts: Array<Record<string, unknown>> = []
    const client = {
      from(table: string) {
        if (table === 'runs') {
          const filters: Record<string, unknown> = {}
          const chain = {
            update(values: Record<string, unknown>) {
              runUpdates.push(values)
              return chain
            },
            eq(column: string, value: unknown) {
              filters[column] = value
              runFilters.push({ ...filters })
              return chain
            },
            then(resolve: (v: unknown) => unknown) {
              return Promise.resolve({ error: null }).then(resolve)
            },
          }
          return chain
        }
        return {
          async insert(values: Record<string, unknown>) {
            inserts.push(values)
            return { error: null }
          },
        }
      },
    }
    return { client, runUpdates, runFilters, inserts }
  }

  it('marks the run failed, records the reason, and CASes on generating', async () => {
    const { client, runUpdates, runFilters, inserts } = stubClient()
    const api = effects({ prepare: { runId: RUN_ID } })

    await settleFailedPipelineRun(
      context('generate_full_pipeline', 'generate-content', {}, api),
      client as never,
      new Error('Final content contained an unverified Sources block; no content was saved.'),
    )

    expect(runUpdates).toEqual([{
      status: 'failed',
      skip_reason: 'Final content contained an unverified Sources block; no content was saved.',
    }])
    // CAS: do not overwrite a terminal status a success path already wrote.
    expect(runFilters.at(-1)).toEqual({ id: RUN_ID, status: 'generating' })

    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({
      role: 'agent',
      message_type: 'text',
      conversation_id: '70000000-0000-4000-8000-000000000007',
    })
    expect(String(inserts[0].content)).toContain('unverified Sources block')
    expect(String(inserts[0].content)).toContain('nothing was saved')
  })

  it('records a saved-piece notice when generate-content checkpoint exists', async () => {
    const { client, inserts } = stubClient()
    const api = effects({
      prepare: { runId: RUN_ID },
      'generate-content': { runId: RUN_ID, contentOutputId: 'output-1' },
    })

    await settleFailedPipelineRun(
      context('generate_full_pipeline', 'render-carousel', {}, api),
      client as never,
      new Error('Carousel render timed out'),
    )

    expect(inserts).toHaveLength(1)
    const content = String(inserts[0].content)
    expect(content).not.toContain('nothing was saved')
    expect(content).toContain('output-1')
    expect(content).toMatch(/Do NOT call generate_full_pipeline again/i)
    expect(content).toContain('Carousel render timed out')
    expect(inserts[0].metadata).toMatchObject({
      generation_failure: {
        run_id: RUN_ID,
        tool: 'generate_full_pipeline',
        content_output_id: 'output-1',
      },
    })
  })

  it('still records the reason when prepare itself failed and there is no run', async () => {
    const { client, runUpdates, inserts } = stubClient()
    const api = effects({})

    await settleFailedPipelineRun(
      context('generate_full_pipeline', 'prepare', {}, api),
      client as never,
      new Error('House Lens not found or archived'),
    )

    expect(runUpdates).toEqual([])
    expect(inserts).toHaveLength(1)
    expect(String(inserts[0].content)).toContain('House Lens not found or archived')
  })

  it('never throws its own error over the pipeline error the caller is about to rethrow', async () => {
    const api = effects({ prepare: { runId: RUN_ID } })
    const brokenClient = {
      from() {
        throw new Error('database is gone')
      },
    }

    await expect(settleFailedPipelineRun(
      context('generate_full_pipeline', 'generate-content', {}, api),
      brokenClient as never,
      new Error('the real failure'),
    )).resolves.toBeUndefined()
  })
})

describe('the carousel render is told its deadline (ENG-616)', () => {
  it('passes the operation deadline as deadlineAt, and nothing when there is none', async () => {
    const caps = capabilities()
    caps.renderCarousel = vi.fn(async () => ({ runId: RUN_ID, contentOutputId: OUTPUT_ID, skipped: true }))
    const api = effects({
      'generate-content': { runId: RUN_ID, contentOutputId: OUTPUT_ID },
    })
    const leased = context('generate_full_pipeline', 'render-carousel', { modality: 'carousel' }, api)
    const deadline = Date.parse('2026-09-18T01:30:00.000Z')
    await createContentEffectHandlers(caps).generate_full_pipeline!({
      ...leased,
      operation: { ...leased.operation, deadlineAt: deadline },
    })
    expect(caps.renderCarousel).toHaveBeenCalledWith(expect.objectContaining({ deadlineAt: deadline }))

    ;(caps.renderCarousel as ReturnType<typeof vi.fn>).mockClear()
    await createContentEffectHandlers(caps).generate_full_pipeline!(
      context('generate_full_pipeline', 'render-carousel', { modality: 'carousel' }, api),
    )
    expect(caps.renderCarousel).toHaveBeenCalledOnce()
    expect((caps.renderCarousel as ReturnType<typeof vi.fn>).mock.calls[0][0]).not.toHaveProperty('deadlineAt')
  })
})

describe('a failing pipeline operation routes through the settle path', () => {
  it('settles a carousel render exception against the saved draft without retrying the pipeline', async () => {
    const logged: string[] = []
    const errorSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '))
    })
    const caps = capabilities()
    caps.renderCarousel = vi.fn(async () => {
      throw new RangeError('Maximum call stack size exceeded')
    })
    const api = effects({
      'generate-content': { runId: RUN_ID, contentOutputId: OUTPUT_ID },
    })

    try {
      await expect(
        createContentEffectHandlers(caps).generate_full_pipeline!(
          context('generate_full_pipeline', 'render-carousel', {
            modality: 'carousel',
            target_slides: 5,
          }, api),
        ),
      ).resolves.toMatchObject({
        state: 'succeeded',
        result: {
          runId: RUN_ID,
          contentOutputId: OUTPUT_ID,
          skipped: true,
          qa: {
            status: 'failed',
            renderedCount: 0,
            expectedCount: 5,
            reasonCodes: ['render_failed'],
            safeSummary: expect.stringContaining('Maximum call stack size exceeded'),
          },
        },
      })

      expect(api.markSucceeded).toHaveBeenCalledOnce()
      expect(api.markFailed).not.toHaveBeenCalled()
      expect(logged).toEqual(expect.arrayContaining([
        expect.stringContaining('carousel render threw after the draft was saved'),
      ]))
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('clamps a non-numeric target_slides instead of writing NaN expectedCount', async () => {
    const caps = capabilities()
    caps.renderCarousel = vi.fn(async () => {
      throw new RangeError('Maximum call stack size exceeded')
    })
    const api = effects({
      'generate-content': { runId: RUN_ID, contentOutputId: OUTPUT_ID },
    })

    await expect(
      createContentEffectHandlers(caps).generate_full_pipeline!(
        context('generate_full_pipeline', 'render-carousel', {
          modality: 'carousel',
          target_slides: 'six',
        }, api),
      ),
    ).resolves.toMatchObject({
      state: 'succeeded',
      result: {
        qa: {
          status: 'failed',
          expectedCount: 0,
          reasonCodes: ['render_failed'],
        },
      },
    })
  })

  it('settles after generate-content throws, and still rethrows the pipeline error', async () => {
    const caps = capabilities()
    caps.generateContent = vi.fn(async () => {
      throw new Error('Final content contained an unverified Sources block; no content was saved.')
    })
    const api = effects({ prepare: { runId: RUN_ID } })

    await expect(
      createContentEffectHandlers(caps).generate_full_pipeline!(
        context('generate_full_pipeline', 'generate-content', {}, api),
      ),
    ).rejects.toThrow('unverified Sources block')

    expect(api.markFailed).toHaveBeenCalledOnce()
    const prepareLookups = (api.getPriorCheckpoint as ReturnType<typeof vi.fn>).mock.calls
      .filter(([key]) => key === 'prepare')
    // Own runId read + ENG-334 rescue read + settle read.
    expect(prepareLookups).toHaveLength(3)
  })

  it('leaves a failing research_topic alone — it owns no run to settle', async () => {
    const caps = capabilities()
    caps.research = vi.fn(async () => {
      throw new Error('research provider is down')
    })
    const api = effects({})

    await expect(
      createContentEffectHandlers(caps).research_topic!(
        context('research_topic', 'research', { topic: 'Oil and the UAE' }, api),
      ),
    ).rejects.toThrow('research provider is down')

    expect(api.markFailed).toHaveBeenCalledOnce()
    expect(api.getPriorCheckpoint).not.toHaveBeenCalled()
  })
})


describe('postGuidelineNotice', () => {
  function stubClient(failInsert = false) {
    const inserts: Array<Record<string, unknown>> = []
    const client = {
      from() {
        return {
          async insert(values: Record<string, unknown>) {
            inserts.push(values)
            if (failInsert) throw new Error('insert exploded')
            return { error: null }
          },
        }
      },
    }
    return { client, inserts }
  }

  const VIOLATED = {
    verdict: 'violated',
    violations: [
      { redLine: 'Never call anything a game-changer.', reason: 'It does, twice.', category: 'red_lines' },
      { redLine: 'Never name a minor.', reason: 'A 14-year-old is named.', category: 'things_we_never_do' },
    ],
    lengthViolations: [{ code: 'article_words_over', actual: 1100, max: 800 }],
    repair: { attempted: true, accepted: false, outcome: 'fidelity_refused' },
  }

  it('names every broken rule, its list, and what the repair did', async () => {
    const { client, inserts } = stubClient()
    await postGuidelineNotice(
      context('generate_full_pipeline', 'generate-content', {}, effects({})),
      client as never,
      VIOLATED,
    )
    expect(inserts).toHaveLength(1)
    const content = inserts[0].content as string
    expect(content).toContain('Never call anything a game-changer.')
    expect(content).toContain('Never name a minor.')
    expect(content).toContain('red lines')
    expect(content).toContain('things we never do')
    expect(content).toContain('1100 words')
    expect(content).toContain('800-word maximum')
    expect(content).toMatch(/rejected because it would have changed a fact/i)
    expect(content).toMatch(/saved/i)
    expect(inserts[0].workspace_id).toBeDefined()
    expect(inserts[0].task_id).toBeDefined()
  })

  it.each(['compliant', 'judge_failed', 'not_applicable'])('says NOTHING for a %s verdict', async (v) => {
    const { client, inserts } = stubClient()
    await postGuidelineNotice(
      context('generate_full_pipeline', 'generate-content', {}, effects({})),
      client as never,
      { ...VIOLATED, verdict: v },
    )
    expect(inserts).toEqual([])
  })

  it('says nothing when the check did not run at all', async () => {
    const { client, inserts } = stubClient()
    await postGuidelineNotice(
      context('generate_full_pipeline', 'generate-content', {}, effects({})),
      client as never,
      undefined,
    )
    expect(inserts).toEqual([])
  })

  it('SWALLOWS an insert failure — a lost notice never undoes a saved piece', async () => {
    const { client } = stubClient(true)
    await expect(postGuidelineNotice(
      context('generate_full_pipeline', 'generate-content', {}, effects({})),
      client as never,
      VIOLATED,
    )).resolves.toBeUndefined()
  })

  it('distinguishes "no correction was attempted" from "a correction did not stick"', async () => {
    const { client, inserts } = stubClient()
    await postGuidelineNotice(
      context('generate_full_pipeline', 'generate-content', {}, effects({})),
      client as never,
      { ...VIOLATED, repair: null },
    )
    expect(inserts[0].content as string).toMatch(/No correction was attempted/i)
  })
})

describe('referenceImageRefusal (ENG-1890)', () => {
  it('sends a pasted web link to read_image_url instead of asking for a re-attach', () => {
    const message = referenceImageRefusal('https://www.instagram.com/p/DYFTKlRiccW/?img_index=1')
    expect(message).toContain('was NOT generated')
    expect(message).toContain('Do NOT retry this generation without reference_images')
    expect(message).toContain('call read_image_url with that link first')
    expect(message).not.toContain('attach the image again')
  })

  it('keeps the attach-again remedy for a path that is not this workspace\'s', () => {
    const message = referenceImageRefusal('agent-chat-attachments/other-workspace/a.jpg')
    expect(message).toContain('attach the image again')
    expect(message).not.toContain('read_image_url')
  })
})

describe('ENG-1893 — style_example_set_id is checked against this workspace before a piece is made', () => {
  const WS = '50000000-0000-4000-8000-000000000005'
  const SET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const SLIDE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  /** Rows by table; eq / in filter them, as PostgREST would. */
  function db(tables: Record<string, Array<Record<string, unknown>>>, failing = false) {
    return {
      from(table: string) {
        const tests: Array<(row: Record<string, unknown>) => boolean> = []
        const rows = () => (tables[table] ?? []).filter((row) => tests.every((test) => test(row)))
        const b: Record<string, unknown> = {}
        b.select = () => b
        b.order = () => b
        b.eq = (col: string, val: unknown) => { tests.push((row) => row[col] === val); return b }
        b.in = (col: string, vals: unknown[]) => { tests.push((row) => vals.includes(row[col])); return b }
        b.maybeSingle = async () => (failing ? { data: null, error: { message: 'database offline' } } : { data: rows()[0] ?? null, error: null })
        b.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(resolve)
        return b
      },
    } as never
  }
  const world = (workspace = WS) => db({
    brand_kit_reference_sets: [{ id: SET, client_workspace_id: workspace, name: '@creator · example from chat', origin: 'chat_reference', source_post_url: null, ingest_run_id: null, created_at: 't', updated_at: 't' }],
    brand_kit_reference_set_items: [{ set_id: SET, asset_id: SLIDE, position: 0, role: null, enabled: true, restored_from_grader: false }],
    brand_kit_assets: [{ id: SLIDE, client_workspace_id: workspace, kind: 'image', is_usable: null }],
  })

  it('passes the set id on for this workspace\'s own example look; none given is nothing', async () => {
    await expect(exampleStyleSetFromArgs(world(), WS, SET, 'carousel')).resolves.toBe(SET)
    await expect(exampleStyleSetFromArgs(world(), WS, '', 'carousel')).resolves.toBeUndefined()
  })

  it('refuses another workspace\'s set and a non-carousel, and names the remedy', async () => {
    await expect(exampleStyleSetFromArgs(world('60000000-0000-4000-8000-000000000006'), WS, SET, 'carousel'))
      .rejects.toThrow(/not one of this client's style sets[\s\S]*read_image_url[\s\S]*Do NOT make the piece without the example/)
    await expect(exampleStyleSetFromArgs(world(), WS, SET, 'text')).rejects.toThrow(/only for a carousel/)
  })

  it('a failed read is a retryable read error, not a refusal', async () => {
    await expect(exampleStyleSetFromArgs(db({}, true), WS, SET, 'carousel')).rejects.toBeInstanceOf(PrepareRunReadError)
  })
})
