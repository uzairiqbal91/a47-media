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
