import { describe, expect, it } from 'vitest'

import { getAgentToolRegistration } from '@/lib/agent/tool-registry'
import {
  INTENTIONAL_CHECKPOINT_STRIP_KEYS,
  TOOL_OPERATION_CHECKPOINT_SCHEMAS,
} from '@/lib/agent/tool-operation-checkpoints'

/**
 * Real returns from `createDefaultContentPipelineOperations` — not the trimmed fixtures the
 * registry suite used. `.strict()` on these schemas rejected the extras and threw
 * `INVALID_HANDLER_RESULT`, so the pipeline never settled past `select-angle` (ENG-193).
 */
const REAL_PIPELINE_RETURNS: Record<string, Record<string, unknown>> = {
  prepare: { runId: 'run-1' },
  'generate-angles': { runId: 'run-1', angleIds: ['angle-1'] },
  'select-angle': { runId: 'run-1', selectedAngleId: 'angle-0' },
  'build-storyboard': {
    runId: 'run-1',
    storyboardId: 'storyboard-v1',
    storyboardData: { scenes: [{ id: 's1' }] },
  },
  'generate-content': {
    runId: 'run-1',
    contentOutputId: 'content-1',
    format: 'Text',
    isCarousel: false,
    isAudio: false,
    contentData: { body: '…' },
    isGraphicQueued: false,
    // ENG-549 review round 4 — these had drifted out of the fixture, and that is exactly why a
    // missing strip-list entry went unnoticed: this guard only sees keys the fixture states, so a
    // key absent here is a key the "declare every stripped field" rule never applies to.
    //
    // ⚠ COPIED FROM `GenerateContentOperationOutput` (orchestrator.ts), field for field. Round 5
    // caught the round-4 version writing `operatorWords` where the real field is `requested` — a
    // fixture drifted one field over, in the very commit whose thesis was that a drifted fixture
    // blinds this guard. Nothing catches that, because the key is stripped either way: the ONLY
    // thing keeping this honest is copying the type rather than recalling it.
    lengthOverride: { requested: 400, confirmedMin: 600, confirmedMax: 800 },
    guideline: { verdict: 'violated', violations: [], lengthViolations: [], repair: null },
  },
  'run-compliance': {
    runId: 'run-1',
    contentOutputId: 'content-1',
    compliancePieceId: null,
    gatedForApproval: true,
  },
  'render-carousel': { runId: 'run-1', contentOutputId: 'content-1', skipped: true },
  'synthesize-audio': { runId: 'run-1', contentOutputId: 'content-1', skipped: true },
  finalize: { runId: 'run-1', contentOutputId: 'content-1' },
}

describe('generate_full_pipeline checkpoint contracts vs real handler returns', () => {
  const registration = getAgentToolRegistration('generate_full_pipeline')!
  const schemas = TOOL_OPERATION_CHECKPOINT_SCHEMAS.generate_full_pipeline

  it('accepts every real orchestrator return and strips working payloads from the ledger', () => {
    for (const operationKey of registration.operationKeys) {
      const value = REAL_PIPELINE_RETURNS[operationKey]
      expect(value, operationKey).toBeDefined()

      const parsed = schemas[operationKey]!.safeParse(value)
      expect(parsed.success, `${operationKey}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true)

      expect(parsed.data).not.toHaveProperty('storyboardData')
      expect(parsed.data).not.toHaveProperty('contentData')
      expect(parsed.data).not.toHaveProperty('gatedForApproval')
      expect(parsed.data).not.toHaveProperty('format')
      expect(parsed.data).not.toHaveProperty('isCarousel')
      expect(parsed.data).not.toHaveProperty('isAudio')
      expect(parsed.data).not.toHaveProperty('isGraphicQueued')

      const kept = new Set(Object.keys(parsed.data as Record<string, unknown>))
      for (const key of Object.keys(value)) {
        if (kept.has(key)) continue
        // Any key the real return strips must be declared intentional, or ENG-218
        // will treat it as unexpected provider junk and warn on every happy path.
        expect(
          INTENTIONAL_CHECKPOINT_STRIP_KEYS.has(key),
          `${operationKey} strips undeclared key ${key}`,
        ).toBe(true)
      }

      expect(() => registration.operationCheckpoints[operationKey]!.renderSafeCheckpoint(value))
        .not.toThrow()
      const rendered = registration.operationCheckpoints[operationKey]!.renderSafeCheckpoint(value)
      expect(Object.keys(rendered).length).toBeGreaterThan(0)
    }
  })

  /**
   * ENG-334 — the rescue rides from `prepare` to `finalize` on the checkpoint, and the default parse
   * DELETES anything it does not declare. `content.test.ts` mocks this seam entirely, so a strip here
   * would surface as "the model was never told which article the piece came from" in production and
   * nowhere in the suite. This is the un-mocked round trip.
   */
  it('carries the article-id rescue through the real prepare checkpoint projection', () => {
    const value = {
      runId: 'run-1',
      articleIdRescue: {
        reason: 'wrong_id',
        suppliedArticleId: '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f22',
        articleId: '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21',
      },
    }

    const parsed = TOOL_OPERATION_CHECKPOINT_SCHEMAS.generate_full_pipeline.prepare!.parse(value)
    expect(parsed).toEqual(value)

    const rendered = registration.operationCheckpoints.prepare!.renderSafeCheckpoint(value)
    expect(rendered).toMatchObject({ articleIdRescue: { articleId: value.articleIdRescue.articleId } })
  })

  it('still accepts a prepare checkpoint recorded before the rescue existed', () => {
    const parsed = TOOL_OPERATION_CHECKPOINT_SCHEMAS.generate_full_pipeline.prepare!.parse({
      runId: 'run-1',
    })
    expect(parsed).toEqual({ runId: 'run-1' })
  })

  it('retains bounded carousel QA evidence in the render checkpoint', () => {
    const value = {
      runId: 'run-1',
      contentOutputId: 'content-1',
      artifactId: 'content-1',
      qa: {
        status: 'needs_review',
        renderedCount: 3,
        expectedCount: 3,
        reasonCodes: ['ai_fallback_used'],
        safeSummary: 'Rendered 3/3 slides; review required for: ai_fallback_used.',
      },
      unboundedWorkingPayload: { slides: Array.from({ length: 100 }, () => 'discarded') },
    }

    const parsed = TOOL_OPERATION_CHECKPOINT_SCHEMAS.generate_full_pipeline['render-carousel']!.parse(value)
    expect(parsed).toEqual({
      runId: 'run-1',
      contentOutputId: 'content-1',
      artifactId: 'content-1',
      qa: value.qa,
    })
  })

  it('accepts a render-carousel checkpoint with qa omitted', () => {
    const parsed = TOOL_OPERATION_CHECKPOINT_SCHEMAS.generate_full_pipeline['render-carousel']!.safeParse({
      runId: 'run-1',
      contentOutputId: 'content-1',
      artifactId: 'content-1',
    })
    expect(parsed.success).toBe(true)
    expect(parsed.data).toEqual({
      runId: 'run-1',
      contentOutputId: 'content-1',
      artifactId: 'content-1',
    })
  })

})

/**
 * ENG-578 — the same class of failure as ENG-193 above, one tool along, found in production.
 *
 * `research_topic`'s checkpoints are `.strict()`, and ENG-568 taught BOTH durable operations to emit
 * `unverifiedReason` without declaring it on either schema. `.strict()` does not strip an undeclared
 * key — it rejects the whole checkpoint as `INVALID_HANDLER_RESULT`, which fails an operation whose
 * real work already succeeded and was already paid for. The next claim against that effect then
 * returns `terminal_failure` and the turn dies with `EFFECT_TERMINAL`.
 *
 * It fired only on a social-only cited set, which is why it looked intermittent — and why the case
 * it broke is exactly the one ENG-568 exists to serve: a piece sourced to a pasted video. Measured
 * in production 2026-09-08: the `news` row was written at 22:33:48.15 and the operation was marked
 * failed 250ms later.
 *
 * ⚠ These fixtures are COPIED from the real returns in `handlers/content.ts` (`research` builds one
 * at the end of `capabilities.research`; `persistArticle` returns `checkpoint`). Recall them and
 * this guard goes blind the same way ENG-549 round 5 describes.
 */
describe('research_topic checkpoint contracts vs real handler returns', () => {
  const schemas = TOOL_OPERATION_CHECKPOINT_SCHEMAS.research_topic

  const RESEARCH_RETURN = {
    articleId: '382db1fa-33ee-4460-ae70-a717dcb059a8',
    sourceIds: ['https://www.instagram.com/p/Dc-80U3DBoN/'],
    researchPosture: 'current_news',
    recency: {
      requested_days: 7,
      effective_days: 7,
      widened: false,
      newest_source_date: null,
      posture: 'current_news',
      forced_news: false,
    },
    sourceQuality: {
      dropped_count: 0,
      reasons: [],
      refill_ran: false,
      refill_skipped_no_budget: false,
      final_searched_count: 0,
    },
    searchFillTarget: 4,
  }

  it('accepts the research return for a SOCIAL-ONLY set, which carries unverifiedReason', () => {
    const parsed = schemas.research!.safeParse({
      ...RESEARCH_RETURN,
      unverifiedReason: 'social_only',
    })
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true)
    // Declared, therefore KEPT — `persist_article` reads it back out of this checkpoint, so a strip
    // here would lose the operator's only warning that the piece cannot be published.
    expect(parsed.data).toMatchObject({ unverifiedReason: 'social_only' })
  })

  it('accepts the research return for a corroborated set, which carries none', () => {
    const parsed = schemas.research!.safeParse(RESEARCH_RETURN)
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true)
    expect(parsed.data).not.toHaveProperty('unverifiedReason')
  })

  it('accepts the persist_article return with and without the reason', () => {
    const base = { articleId: RESEARCH_RETURN.articleId, researchPosture: 'current_news' }
    expect(schemas.persist_article!.safeParse(base).success).toBe(true)
    const withReason = schemas.persist_article!.safeParse({
      ...base,
      unverifiedReason: 'social_only',
    })
    expect(withReason.success, JSON.stringify(withReason.error?.issues)).toBe(true)
    expect(withReason.data).toMatchObject({ unverifiedReason: 'social_only' })
  })

  /**
   * The reason the field is a bounded string rather than `z.enum(['social_only'])`: an enum would
   * make the next reason anyone adds an undeclared VALUE, and a `.strict()` parse would reject it
   * exactly as it rejected the undeclared KEY — the same production failure, one release later.
   */
  it('accepts a reason it has never seen, rather than failing the paid operation', () => {
    const parsed = schemas.research!.safeParse({
      ...RESEARCH_RETURN,
      unverifiedReason: 'some_reason_added_after_this_test_was_written',
    })
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true)
  })

  it('still accepts a legacy checkpoint recorded before the field existed', () => {
    const parsed = schemas.research!.safeParse({
      articleId: RESEARCH_RETURN.articleId,
      sourceIds: RESEARCH_RETURN.sourceIds,
    })
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true)
  })
})
