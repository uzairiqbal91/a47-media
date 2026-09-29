import { describe, expect, it, vi } from 'vitest'

import { createDefaultContentEffectCapabilities } from '../content'
import type { AgentEffectHandlerContext } from '../../executor'
import { getAgentToolRegistration } from '@/lib/agent/tool-registry'
import { TOOL_OPERATION_CHECKPOINT_SCHEMAS } from '@/lib/agent/tool-operation-checkpoints'
import { buildCarouselQaSnapshot } from '@/lib/content/carousel-qa-snapshot'

const ACTOR_ID = '60000000-0000-4000-8000-000000000006'
const NEWS_ID = 'c034f652-9a2c-422b-b484-aaedd1ca4658'
const RUN_ID = '30000000-0000-4000-8000-000000000003'
const OUTPUT_ID = '40000000-0000-4000-8000-000000000004'

/** A `news` row as `researchTopicToArticle` writes it: full survivor shape, excerpt and hash included. */
const PERSISTED_ARTICLE = {
  news_id: NEWS_ID,
  title: 'SpaceX Starship Booster Experiences Hard Splashdown',
  summary: 'The booster failed a controlled splashdown after five engines failed.',
  research_posture: 'evergreen',
  sources: [{
    url: 'https://www.example.com/starship',
    title: 'Starship test flight',
    source_name: 'Example',
    published_date: '2026-07-26',
    excerpt: 'Fetched page text that must not re-enter model context.',
    excerpt_hash: 'a1b2c3',
    excerpt_v: 2,
    final_url: 'https://www.example.com/starship',
  }],
}

function newsClient(row: Record<string, unknown> | null) {
  const filters: Record<string, unknown> = {}
  const builder = {
    eq(column: string, value: unknown) {
      filters[column] = value
      return builder
    },
    async single() {
      return row
        ? { data: row, error: null }
        : { data: null, error: { message: 'no rows returned' } }
    },
  }
  const client = {
    from(table: string) {
      if (table !== 'news') throw new Error(`unexpected table ${table}`)
      return { select: () => builder }
    },
  }
  return { client, filters }
}

function context(): AgentEffectHandlerContext {
  return { actorUserId: ACTOR_ID } as unknown as AgentEffectHandlerContext
}

describe('persistArticle', () => {
  it('resolves the article by news_id and returns citation-only sources', async () => {
    const { client, filters } = newsClient(PERSISTED_ARTICLE)

    const persisted = await createDefaultContentEffectCapabilities().persistArticle({
      articleId: NEWS_ID,
      sourceIds: [],
      researchPosture: 'evergreen',
      client: client as never,
      context: context(),
    })

    // `news.id` is an unrelated bigint — filtering on it matched nothing, so this operation could
    // never settle and every researched topic died as "Persisted research article could not be
    // loaded." (ENG-193).
    expect(filters).toEqual({ news_id: NEWS_ID, publisher_id: ACTOR_ID })
    // The identity handed back is the one `generate_full_pipeline` resolves on (`articleNewsId`).
    expect(persisted.checkpoint).toEqual({ articleId: NEWS_ID, researchPosture: 'evergreen' })
    // Exact equality is the point: the stored excerpt and its hash exist for the publish-time claim
    // check and must not ride back to the model (ENG-176 KTD24).
    expect(persisted.result).toEqual({
      success: true,
      data: {
        article_id: NEWS_ID,
        title: PERSISTED_ARTICLE.title,
        summary: PERSISTED_ARTICLE.summary,
        source_count: 1,
        sources: [{
          url: 'https://www.example.com/starship',
          title: 'Starship test flight',
          source_name: 'Example',
          published_date: '2026-07-26',
        }],
      },
    })
  })

  it('ENG-890 follow-up (PR #1247 round 3, findings 4 and 14) — the result tells the model what the article does not cover and what it replaced', async () => {
    const { client } = newsClient(PERSISTED_ARTICLE)
    const persisted = await createDefaultContentEffectCapabilities().persistArticle({
      articleId: NEWS_ID,
      sourceIds: [],
      researchPosture: 'current_news',
      backgroundNotResearched: [{ part: 'Top Glove founding history', reason: 'out_of_time' }],
      replacedArticle: { articleId: 'earlier', title: 'Top Glove origin' },
      client: client as never,
      context: context(),
    })
    const data = (persisted.result as { data: Record<string, unknown> }).data
    expect(data.background_not_researched).toMatchObject({ parts: [{ part: 'Top Glove founding history', reason: 'out_of_time' }] })
    expect(data.replaced_research).toMatchObject({ title: 'Top Glove origin' })
    expect(TOOL_OPERATION_CHECKPOINT_SCHEMAS.research_topic.persist_article.safeParse(persisted.checkpoint).success).toBe(true)
    // …and the model is shown both: the safe projection keeps them.
    const rendered = getAgentToolRegistration('research_topic')!.renderSafeResult(persisted.result) as { data: Record<string, unknown> }
    expect(rendered.data).toHaveProperty('background_not_researched')
    expect(rendered.data).toHaveProperty('replaced_research')
  })

  it('refuses a foreign or missing article instead of returning an empty piece', async () => {
    const { client } = newsClient(null)

    await expect(createDefaultContentEffectCapabilities().persistArticle({
      articleId: NEWS_ID,
      sourceIds: [],
      researchPosture: 'current_news',
      client: client as never,
      context: context(),
    })).rejects.toThrow('Persisted research article could not be loaded.')
  })
})

function finalizeClient(runStatus: string, rowOverride: Record<string, unknown> = {}) {
  const updates: Array<Record<string, unknown>> = []
  const row = {
    content: { headline: 'Port fees' },
    review_status: 'draft',
    runs: {
      status: runStatus,
      news: { title: 'Port fees rise' },
      format_specs: { spec_name: 'Single-page carousel' },
    },
    ...rowOverride,
  }
  const builder = {
    eq() {
      return builder
    },
    async single() {
      return { data: row, error: null }
    },
    async then(resolve: (value: { data: null; error: null }) => unknown) {
      return resolve({ data: null, error: null })
    },
  }
  const client = {
    from(table: string) {
      if (table !== 'content_outputs') throw new Error(`unexpected table ${table}`)
      return {
        select: () => builder,
        update: (payload: Record<string, unknown>) => {
          updates.push(payload)
          return builder
        },
      }
    },
  }
  return { client, updates }
}

describe('finalize — result shape (live external_effect path)', () => {
  it('does not attach queued markers when the run already completed', async () => {
    const { client } = finalizeClient('completed')

    const finalized = await createDefaultContentEffectCapabilities().finalize({
      runId: RUN_ID,
      contentOutputId: OUTPUT_ID,
      client: client as never,
      context: context(),
    })

    const data = (finalized.result as { success: true; data: Record<string, unknown> }).data
    expect(data.queued).toBeUndefined()
    expect(data.queuedWork).toBeUndefined()
    expect(data.note).toBeUndefined()
    expect(data.runId).toBe(RUN_ID)
    expect(data.format).toBe('Single-page carousel')
  })

  it('ENG-708 — names the piece it finalized, and the selected variant only when one can be read', async () => {
    // The double models only content_outputs; the variant read is best effort and simply absent.
    const { client } = finalizeClient('completed')

    const finalized = await createDefaultContentEffectCapabilities().finalize({
      runId: RUN_ID,
      contentOutputId: OUTPUT_ID,
      client: client as never,
      context: context(),
    })

    const data = (finalized.result as { success: true; data: Record<string, unknown> }).data
    expect(data.contentOutputId).toBe(OUTPUT_ID)
    expect(data.variantId).toBeUndefined()

    // Both contract layers keep the id — a stripped field is how a follow-up edit loses its target.
    const registration = getAgentToolRegistration('generate_full_pipeline')!
    const safe = registration.renderSafeResult(finalized.result) as { success: true; data: Record<string, unknown> }
    expect(safe.data.contentOutputId).toBe(OUTPUT_ID)
  })

  it('persists review status and nothing else', async () => {
    const { client, updates } = finalizeClient('completed')

    await createDefaultContentEffectCapabilities().finalize({
      runId: RUN_ID,
      contentOutputId: OUTPUT_ID,
      client: client as never,
      context: context(),
    })

    // ENG-267 — `pending_review` is a CONSTANT, not the output of a scorer-and-threshold
    // decision. A score of 88 used to clear a threshold of 90 only by luck of the default; the
    // status no longer depends on any score, which is the point.
    //
    // ENG-365 — and the payload is now EXACTLY this one key. A second key here is how a future
    // scorer gets wired back to the row a human is supposed to own.
    expect(updates).toEqual([{ review_status: 'pending_review' }])
  })

  // ENG-365 — the finalize used to read `content` only to feed the scorer. With the scorer gone
  // nothing here depends on the body at all, so a row with no content still lands the same status.
  it('still lands pending_review when the row carries no content object', async () => {
    const { client, updates } = finalizeClient('completed', { content: null })

    const finalized = await createDefaultContentEffectCapabilities().finalize({
      runId: RUN_ID,
      contentOutputId: OUTPUT_ID,
      client: client as never,
      context: context(),
    })

    expect(updates).toEqual([{ review_status: 'pending_review' }])
    expect(finalized.result).toMatchObject({ success: true, data: { reviewStatus: 'pending_review' } })
  })
})

describe('finalize carousel QA gate', () => {
  it('forces manual review when runtime QA needs review even if auto-approval would pass', async () => {
    const qaSnapshot = buildCarouselQaSnapshot({
      runId: 'run-1',
      contentOutputId: 'content-1',
      phase: 'complete',
      expectedSlideCount: 1,
      imageUrls: ['https://example.com/slide.png'],
      renderMetadata: {
        palette_analysis: { status: 'pass' },
        resolved_theme: { heading_font: 'Bebas Neue', font_provenance: {} },
        layout_metrics: [{
          position: 1,
          headingFontLoaded: true,
          bodyFontLoaded: true,
          fitScale: 1,
          headlineLines: 1,
          bodyLines: 0,
          headlineOverflow: false,
          bodyOverflow: false,
          copyFitStatus: 'pass',
          copyFitReasons: [],
          copyRewriteAttempts: 0,
        }],
        asset_decisions: [{
          position: 1,
          asset_type: 'ai_fallback',
          reason_code: 'no_eligible_real_image',
          image_assigned: true,
          image_rendered: true,
        }],
      },
    })
    const updates: Record<string, unknown>[] = []
    const selectBuilder = {
      eq: vi.fn(() => selectBuilder),
      single: vi.fn(async () => ({
        data: {
          content: { headline: 'A complete carousel' },
          carousel_copy: {
            slides: [{ content: { headline: 'Slide one' } }],
            render_metadata: { qa_snapshot: qaSnapshot },
          },
          review_status: 'draft',
          runs: {
            news: { title: 'Article' },
            format_specs: { spec_name: 'Instagram Carousel' },
            client_workspaces: {
              agent_config: { autoApproveEnabled: true, autoApproveThreshold: 90 },
            },
          },
        },
        error: null,
      })),
    }
    const updateBuilder = { eq: vi.fn(async () => ({ data: null, error: null })) }
    const client = {
      from: vi.fn(() => ({
        select: vi.fn(() => selectBuilder),
        update: vi.fn((value: Record<string, unknown>) => {
          updates.push(value)
          return updateBuilder
        }),
      })),
    }

    const finalized = await createDefaultContentEffectCapabilities().finalize({
      runId: 'run-1',
      contentOutputId: 'content-1',
      client: client as never,
      context: context(),
    })

    expect(updates).toContainEqual({ review_status: 'pending_review' })
    expect(finalized.result).toMatchObject({
      success: true,
      data: {
        reviewStatus: 'pending_review',
        carouselQa: { status: 'needs_review', reasonCodes: expect.arrayContaining(['ai_fallback_used']) },
      },
    })
  })

  it('prefers render-carousel checkpoint QA when carousel_copy has no qa_snapshot', async () => {
    const checkpointQa = {
      status: 'pass' as const,
      renderedCount: 4,
      expectedCount: 4,
      reasonCodes: [] as string[],
      safeSummary: 'All 4 slides rendered and passed QA.',
    }
    const updates: Record<string, unknown>[] = []
    const selectBuilder = {
      eq: vi.fn(() => selectBuilder),
      single: vi.fn(async () => ({
        data: {
          content: { headline: 'AI carousel' },
          carousel_copy: {
            slides: [
              { content: { headline: 'Slide one' } },
              { content: { headline: 'Slide two' } },
              { content: { headline: 'Slide three' } },
              { content: { headline: 'Slide four' } },
            ],
          },
          review_status: 'draft',
          runs: {
            news: { title: 'Article' },
            format_specs: { spec_name: 'Instagram Carousel' },
          },
        },
        error: null,
      })),
    }
    const updateBuilder = { eq: vi.fn(async () => ({ data: null, error: null })) }
    const client = {
      from: vi.fn(() => ({
        select: vi.fn(() => selectBuilder),
        update: vi.fn((value: Record<string, unknown>) => {
          updates.push(value)
          return updateBuilder
        }),
      })),
    }

    const finalized = await createDefaultContentEffectCapabilities().finalize({
      runId: 'run-1',
      contentOutputId: 'content-1',
      client: client as never,
      context: {
        actorUserId: ACTOR_ID,
        effects: {
          getPriorCheckpoint: vi.fn(async (key: string) => {
            if (key === 'render-carousel') {
              return { runId: 'run-1', contentOutputId: 'content-1', qa: checkpointQa }
            }
            return {}
          }),
        },
      } as unknown as AgentEffectHandlerContext,
    })

    expect(updates).toEqual([{ review_status: 'pending_review' }])
    expect(finalized.result).toMatchObject({
      success: true,
      data: {
        reviewStatus: 'pending_review',
        carouselQa: checkpointQa,
      },
    })
    expect(
      (finalized.result as { success: true; data: { carouselQa: { reasonCodes: string[] } } }).data
        .carouselQa.reasonCodes,
    ).not.toContain('qa_snapshot_unavailable')
  })

  it('REFUSES checkpoint QA stamped with a version it does not understand (ENG-526)', async () => {
    // This read was the third spelling of the five-field projection and the one PR #791 missed:
    // it parsed `carouselQaSummarySchema` directly, and that schema carries no `version` field, so
    // a v2 checkpoint degraded silently to five fields and was judged under v1 semantics. Routing
    // it through `readCarouselQaSummary` makes it fail CLOSED like the other two call sites.
    const futureCheckpointQa = {
      version: 2,
      status: 'pass' as const,
      renderedCount: 4,
      expectedCount: 4,
      reasonCodes: [] as string[],
      safeSummary: 'All 4 slides rendered and passed QA.',
    }
    const selectBuilder = {
      eq: vi.fn(() => selectBuilder),
      single: vi.fn(async () => ({
        data: {
          content: { headline: 'AI carousel' },
          carousel_copy: { slides: [{ content: { headline: 'Slide one' } }] },
          review_status: 'draft',
          runs: {
            news: { title: 'Article' },
            format_specs: { spec_name: 'Instagram Carousel' },
          },
        },
        error: null,
      })),
    }
    const updateBuilder = { eq: vi.fn(async () => ({ data: null, error: null })) }
    const client = {
      from: vi.fn(() => ({
        select: vi.fn(() => selectBuilder),
        update: vi.fn(() => updateBuilder),
      })),
    }

    const finalized = await createDefaultContentEffectCapabilities().finalize({
      runId: 'run-1',
      contentOutputId: 'content-1',
      client: client as never,
      context: {
        actorUserId: ACTOR_ID,
        effects: {
          getPriorCheckpoint: vi.fn(async (key: string) => {
            if (key === 'render-carousel') {
              return { runId: 'run-1', contentOutputId: 'content-1', qa: futureCheckpointQa }
            }
            return {}
          }),
        },
      } as unknown as AgentEffectHandlerContext,
    })

    const carouselQa = (
      finalized.result as { success: true; data: { carouselQa: { status: string; reasonCodes: string[] } } }
    ).data.carouselQa
    // Not read under v1 semantics: the unknown version is refused and the piece falls through to
    // the synthetic "no usable evidence" summary rather than inheriting a `pass` we cannot vouch for.
    expect(carouselQa.status).not.toBe('pass')
    expect(carouselQa.reasonCodes).toContain('qa_snapshot_unavailable')
  })

  it('emits synthetic unavailable QA when copy and checkpoint both lack evidence', async () => {
    const { client } = finalizeClient('completed', {
      carousel_copy: {
        slides: [{ content: { headline: 'Slide one' } }],
      },
    })

    const finalized = await createDefaultContentEffectCapabilities().finalize({
      runId: RUN_ID,
      contentOutputId: OUTPUT_ID,
      client: client as never,
      context: context(),
    })

    expect(finalized.result).toMatchObject({
      success: true,
      data: {
        reviewStatus: 'pending_review',
        carouselQa: {
          status: 'unknown',
          renderedCount: 0,
          expectedCount: 1,
          reasonCodes: ['qa_snapshot_unavailable'],
        },
      },
    })
  })
})
