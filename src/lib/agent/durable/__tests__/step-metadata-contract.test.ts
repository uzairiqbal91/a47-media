import { describe, expect, it } from 'vitest'

import { agentTaskEventMetadataSchema } from '@/lib/agent/durable/task-event-store'
import { agentMessageMetadataSchema } from '@/lib/agent/durable/message-store'

/**
 * The step-metadata contract, pinned from the CONSUMER's side.
 *
 * `agentTaskEventMetadataSchema` is a `strictObject` and `parseEvent` calls `.parse()`, so an
 * undeclared key throws. That throw escapes `persistWorkflowStep`, which the agent calls from
 * `onStepEnd` — the step never settles, the turn retries it forever, and the task sits at `running`
 * with zero completed steps and NOTHING recorded anywhere. It presents as a spinner, not an error.
 *
 * That is not hypothetical: shipping `toolActivityCount`, `toolSourceCounts` and `toolInputRepairs`
 * without declaring them took production chat down in every workspace. Every existing unit test
 * passed, because they all mock `appendEvent` and never run the real schema over a real payload.
 *
 * So this suite asserts the exact object `persistWorkflowStep` builds is ACCEPTED — and that an
 * undeclared key is still REJECTED, because the strictness is the point and a fix that loosened it
 * would trade a loud outage for silent, unqueryable telemetry.
 */

/** Byte-for-byte the shape `persistWorkflowStep` assembles for `agent_step_completed`. */
const STEP_METADATA = {
  taskId: '2bc7009a-cc65-49ec-8f16-f4ea9649c0ce',
  stepNumber: 5,
  finishReason: 'tool-calls',
  modelProvider: 'anthropic/claude-sonnet-4.5',
  modelId: 'anthropic/claude-sonnet-4.5',
  inputTokens: 17_607,
  outputTokens: 192,
  totalTokens: 17_799,
  toolActivityCount: 1,
  toolSourceCounts: { content: 2, toolCalls: 1, toolResults: 1 },
}

describe('agent_step_completed metadata', () => {
  it('ACCEPTS the object persistWorkflowStep actually builds', () => {
    expect(() => agentTaskEventMetadataSchema.parse(STEP_METADATA)).not.toThrow()
  })

  it('accepts the same object with the optional tool fields absent', () => {
    const { toolSourceCounts, toolActivityCount, ...rest } = STEP_METADATA
    expect(() => agentTaskEventMetadataSchema.parse(rest)).not.toThrow()
  })

  it('accepts the tool_step_result variant, which spreads the step metadata and adds three keys', () => {
    expect(() =>
      agentTaskEventMetadataSchema.parse({
        ...STEP_METADATA,
        toolName: 'generate_full_pipeline',
        toolCallId: 'toolu_bdrk_01HmkLr8fpTmS52s2Keavy4f',
        success: true,
      }),
    ).not.toThrow()
  })

  it('still REJECTS an undeclared key — the strictness is the contract, not the bug', () => {
    expect(() =>
      agentTaskEventMetadataSchema.parse({ ...STEP_METADATA, somethingNobodyDeclared: 1 }),
    ).toThrow()
  })

  it('REJECTS toolInputRepairs — the repair hook it described no longer exists', () => {
    // The key was removed with its producer. Re-adding it to the schema without a producer would
    // put a claim in the contract that no code can keep.
    expect(() =>
      agentTaskEventMetadataSchema.parse({
        ...STEP_METADATA,
        toolInputRepairs: [{ toolName: 'x', toolCallId: 'y', changedPaths: ['z'] }],
      }),
    ).toThrow()
  })
})

/**
 * The CHAT-MESSAGE half of the same contract.
 *
 * `persistWorkflowStep` writes to two stores with two independent `strictObject` schemas. Declaring
 * the new keys in the event schema alone fixed half the outage and left the other half live: the
 * same object still went to `upsertTaskMessage`, whose schema had never heard of them, and because
 * `persistAssistantText` is correctly NOT swallowed, the step failed and retried to exhaustion.
 *
 * So the fix is not "declare the keys twice" — a chat message has no use for tool counts. The two
 * objects are built separately, and this pins that separation from both directions.
 */
const MESSAGE_METADATA = {
  taskId: '2bc7009a-cc65-49ec-8f16-f4ea9649c0ce',
  stepNumber: 5,
  finishReason: 'tool-calls',
  modelProvider: 'anthropic/claude-sonnet-4.5',
  modelId: 'anthropic/claude-sonnet-4.5',
  inputTokens: 17_607,
  outputTokens: 192,
  totalTokens: 17_799,
}

describe('assistant-message metadata', () => {
  it('ACCEPTS the object persistAssistantText is handed for a step', () => {
    expect(() => agentMessageMetadataSchema.parse(MESSAGE_METADATA)).not.toThrow()
  })

  it('accepts it with the fields persistAssistantText adds itself', () => {
    expect(() =>
      agentMessageMetadataSchema.parse({ ...MESSAGE_METADATA, iteration: 5, done: true }),
    ).not.toThrow()
  })

  it('REJECTS the telemetry keys — which is why they must not be sent here', () => {
    // The live failure, reproduced. If someone merges the two objects again, this goes red before
    // production does.
    expect(() =>
      agentMessageMetadataSchema.parse({ ...MESSAGE_METADATA, toolActivityCount: 1 }),
    ).toThrow()
    expect(() =>
      agentMessageMetadataSchema.parse({
        ...MESSAGE_METADATA,
        toolSourceCounts: { content: 1, toolCalls: 1, toolResults: 0 },
      }),
    ).toThrow()
  })

  it('ACCEPTS the tool_call chip persistWorkflowStep writes for history', () => {
    expect(() =>
      agentMessageMetadataSchema.parse({
        taskId: '2bc7009a-cc65-49ec-8f16-f4ea9649c0ce',
        toolName: 'research_topic',
        toolCallId: 'toolu_bdrk_01HmkLr8fpTmS52s2Keavy4f',
        done: true,
      }),
    ).not.toThrow()
  })

  it('and the event schema accepts exactly what the message schema refuses', () => {
    // The two are deliberately different sets. Asserting both directions is what makes the split
    // legible rather than looking like an oversight in one of them.
    const withTelemetry = { ...MESSAGE_METADATA, toolActivityCount: 1 }
    expect(() => agentTaskEventMetadataSchema.parse(withTelemetry)).not.toThrow()
    expect(() => agentMessageMetadataSchema.parse(withTelemetry)).toThrow()
  })
})

/**
 * ENG-314's `articleShapeDetection`, through BOTH real schemas.
 *
 * This key goes the other way round from the telemetry ones: it is declared in the BASE message
 * schema, so the derived event schema inherits it through its spread. Declaring in the derived one
 * alone is the direction that caused the outage above, and a test that only ever parsed the base
 * would not tell the two apart — so both are asserted here on the same object.
 */
const ARTICLE_SHAPE_RECORD = {
  headingCount: 3,
  readerWords: 612,
  generationToolFailed: ['generate_full_pipeline'],
  generationToolsSeen: 1,
  detectedAt: '2026-08-17T09:12:44.512Z',
}

describe('articleShapeDetection metadata', () => {
  it('round-trips through the BASE message schema on a real reply payload', () => {
    const parsed = agentMessageMetadataSchema.parse({
      ...MESSAGE_METADATA,
      iteration: 5,
      done: true,
      articleShapeDetection: ARTICLE_SHAPE_RECORD,
    })

    expect(parsed.articleShapeDetection).toEqual(ARTICLE_SHAPE_RECORD)
  })

  it('reaches the derived event schema through its spread, with no second declaration', () => {
    expect(() =>
      agentTaskEventMetadataSchema.parse({
        ...STEP_METADATA,
        articleShapeDetection: ARTICLE_SHAPE_RECORD,
      }),
    ).not.toThrow()
  })

  it('accepts the blind-detector record: no failed tools, zero generation tools seen', () => {
    // Production hands `onStepEnd` a tool NAME but no outcome (measured 2026-08-18), so this is
    // the common shape, not an edge case. It has to parse.
    expect(() =>
      agentMessageMetadataSchema.parse({
        ...MESSAGE_METADATA,
        articleShapeDetection: {
          ...ARTICLE_SHAPE_RECORD,
          generationToolFailed: [],
          generationToolsSeen: 0,
        },
      }),
    ).not.toThrow()
  })

  it('REJECTS a tool name outside the generation set — the field is a closed enum for a reason', () => {
    // The record lands on a browser-readable row. An open string field would persist whatever the
    // model happened to name, verbatim.
    expect(() =>
      agentMessageMetadataSchema.parse({
        ...MESSAGE_METADATA,
        articleShapeDetection: { ...ARTICLE_SHAPE_RECORD, generationToolFailed: ['research_topic'] },
      }),
    ).toThrow()
  })

  it('REJECTS an undeclared key inside the record — it is strict too, not just the outer object', () => {
    expect(() =>
      agentMessageMetadataSchema.parse({
        ...MESSAGE_METADATA,
        articleShapeDetection: { ...ARTICLE_SHAPE_RECORD, replyExcerpt: 'the first 200 chars' },
      }),
    ).toThrow()
  })

  it('REJECTS a partial record — every field is required once the key is present', () => {
    const { readerWords, ...withoutCounts } = ARTICLE_SHAPE_RECORD
    expect(() =>
      agentMessageMetadataSchema.parse({
        ...MESSAGE_METADATA,
        articleShapeDetection: withoutCounts,
      }),
    ).toThrow()
  })

  it('leaves a reply WITHOUT the key parsing exactly as before', () => {
    expect(() => agentMessageMetadataSchema.parse(MESSAGE_METADATA)).not.toThrow()
    expect(agentMessageMetadataSchema.parse(MESSAGE_METADATA)).not.toHaveProperty(
      'articleShapeDetection',
    )
  })
})

/**
 * ENG-334's `articleIdRescue`, through BOTH real schemas — same direction as `articleShapeDetection`
 * above: declared in the BASE, inherited by the event schema through its spread.
 *
 * The object below is byte-for-byte what the shared rescue helper hands `appendTaskEvent`. That is
 * the point: this is the only channel that makes the "how often does the model mistype the article
 * id" question answerable, and a record the schema rejects is a record nobody ever writes.
 */
const ARTICLE_ID_RESCUE_EVENT = {
  taskId: '2bc7009a-cc65-49ec-8f16-f4ea9649c0ce',
  toolName: 'generate_full_pipeline',
  toolCallId: 'toolu_bdrk_01HmkLr8fpTmS52s2Keavy4f',
  articleIdRescue: {
    suppliedArticleId: '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f22',
    recordedArticleId: '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21',
    rescuedTool: 'generate_full_pipeline',
    reason: 'wrong_id',
  },
}

describe('articleIdRescue metadata', () => {
  it('ACCEPTS the exact object the rescue helper writes', () => {
    expect(() => agentTaskEventMetadataSchema.parse(ARTICLE_ID_RESCUE_EVENT)).not.toThrow()
  })

  it('round-trips through the BASE message schema, which is where it is declared', () => {
    const parsed = agentMessageMetadataSchema.parse(ARTICLE_ID_RESCUE_EVENT)
    expect(parsed.articleIdRescue).toEqual(ARTICLE_ID_RESCUE_EVENT.articleIdRescue)
  })

  it('accepts the omitted-id fill, whose supplied id is null', () => {
    expect(() =>
      agentTaskEventMetadataSchema.parse({
        ...ARTICLE_ID_RESCUE_EVENT,
        articleIdRescue: {
          ...ARTICLE_ID_RESCUE_EVENT.articleIdRescue,
          suppliedArticleId: null,
          reason: 'omitted_id',
        },
      }),
    ).not.toThrow()
  })

  it('accepts every tool that can rescue, and REJECTS one that cannot', () => {
    for (const rescuedTool of ['generate_full_pipeline', 'generate_video', 'generate_avatar']) {
      expect(() =>
        agentTaskEventMetadataSchema.parse({
          ...ARTICLE_ID_RESCUE_EVENT,
          articleIdRescue: { ...ARTICLE_ID_RESCUE_EVENT.articleIdRescue, rescuedTool },
        }),
      ).not.toThrow()
    }
    // The row is browser-readable; the field is a closed enum so nothing else can persist to it.
    expect(() =>
      agentTaskEventMetadataSchema.parse({
        ...ARTICLE_ID_RESCUE_EVENT,
        articleIdRescue: { ...ARTICLE_ID_RESCUE_EVENT.articleIdRescue, rescuedTool: 'research_topic' },
      }),
    ).toThrow()
  })

  it('REJECTS an unknown reason — the two are counted separately and must stay a closed set', () => {
    expect(() =>
      agentTaskEventMetadataSchema.parse({
        ...ARTICLE_ID_RESCUE_EVENT,
        articleIdRescue: { ...ARTICLE_ID_RESCUE_EVENT.articleIdRescue, reason: 'because' },
      }),
    ).toThrow()
  })

  it('REJECTS an undeclared key inside the record, and a partial one', () => {
    expect(() =>
      agentTaskEventMetadataSchema.parse({
        ...ARTICLE_ID_RESCUE_EVENT,
        articleIdRescue: { ...ARTICLE_ID_RESCUE_EVENT.articleIdRescue, operatorMessage: 'hi' },
      }),
    ).toThrow()
    const { recordedArticleId, ...partial } = ARTICLE_ID_RESCUE_EVENT.articleIdRescue
    expect(() =>
      agentTaskEventMetadataSchema.parse({ ...ARTICLE_ID_RESCUE_EVENT, articleIdRescue: partial }),
    ).toThrow()
  })
})

/**
 * ENG-335's `researchRecency`, through BOTH real schemas.
 *
 * Third key in a row declared in the BASE message schema rather than only in the event schema, and
 * the reason has not changed: `agentTaskEventMetadataSchema` SPREADS the base, so a key added only to
 * the event schema reaches only the event store — the direction that took production chat down when
 * `toolActivityCount` shipped, because `parseEvent` calls `.parse()` inside `onStepEnd` and an
 * unknown key throws where nothing settles the step.
 *
 * The object below is byte-for-byte what `recordRecencyWidening` hands `appendTaskEvent`.
 */
const RESEARCH_RECENCY_EVENT = {
  taskId: '2bc7009a-cc65-49ec-8f16-f4ea9649c0ce',
  toolCallId: 'toolu_bdrk_01HmkLr8fpTmS52s2Keavy4f',
  researchRecency: {
    requestedDays: 2,
    effectiveDays: 30,
    newestSourceDate: '2026-08-01',
    posture: 'current_news',
    forcedNews: true,
  },
}

describe('researchRecency metadata (ENG-335)', () => {
  it('ACCEPTS the exact object the widening recorder writes', () => {
    expect(() => agentTaskEventMetadataSchema.parse(RESEARCH_RECENCY_EVENT)).not.toThrow()
  })

  it('round-trips through the BASE message schema, which is where it is declared', () => {
    const parsed = agentMessageMetadataSchema.parse(RESEARCH_RECENCY_EVENT)
    expect(parsed.researchRecency).toEqual(RESEARCH_RECENCY_EVENT.researchRecency)
  })

  it('accepts an UNBOUNDED effective window and an unknown newest date', () => {
    expect(() =>
      agentTaskEventMetadataSchema.parse({
        ...RESEARCH_RECENCY_EVENT,
        researchRecency: {
          ...RESEARCH_RECENCY_EVENT.researchRecency,
          effectiveDays: null,
          newestSourceDate: null,
        },
      }),
    ).not.toThrow()
  })

  it('REJECTS an undeclared sibling key inside the record', () => {
    expect(() =>
      agentTaskEventMetadataSchema.parse({
        ...RESEARCH_RECENCY_EVENT,
        researchRecency: { ...RESEARCH_RECENCY_EVENT.researchRecency, operatorMessage: 'the latest X' },
      }),
    ).toThrow()
  })

  it('REJECTS an unknown posture — the field is a closed set and the row is browser-readable', () => {
    expect(() =>
      agentTaskEventMetadataSchema.parse({
        ...RESEARCH_RECENCY_EVENT,
        researchRecency: { ...RESEARCH_RECENCY_EVENT.researchRecency, posture: 'breaking' },
      }),
    ).toThrow()
  })
})

/**
 * ENG-343's `tool_input_rejected` keys — declared in the DERIVED event schema only, and the first
 * key here for which that is the CORRECT direction rather than the outage.
 *
 * The distinction the three blocks above teach is "which store receives this payload", not "always
 * declare in the base". A step's metadata goes to both stores, so its keys belong in the base. A
 * schema rejection has no chat surface at all — no message carries it — so widening a
 * browser-readable chat schema for it would be the mistake in the other direction: a claim the chat
 * store makes that nothing will ever fill.
 *
 * So this block asserts BOTH directions on the same object, exactly as the split above does.
 */
const TOOL_INPUT_REJECTED_EVENT = {
  taskId: '2bc7009a-cc65-49ec-8f16-f4ea9649c0ce',
  toolName: 'generate_full_pipeline',
  toolCallId: 'toolu_bdrk_01HmkLr8fpTmS52s2Keavy4f',
  offendingKeys: ['text_kind', 'angle_instructions'],
  attempt: 3,
}

describe('tool_input_rejected metadata (ENG-343)', () => {
  it('ACCEPTS the exact object the rejection recorder writes', () => {
    expect(() => agentTaskEventMetadataSchema.parse(TOOL_INPUT_REJECTED_EVENT)).not.toThrow()
  })

  it('is REFUSED by the chat schema — the keys are telemetry with no message surface', () => {
    expect(() => agentMessageMetadataSchema.parse(TOOL_INPUT_REJECTED_EVENT)).toThrow()
    // Each new key on its own, so a future partial re-declaration cannot pass this by accident.
    for (const key of ['offendingKeys', 'attempt', 'inputUnparsed', 'keysTruncated', 'couldNotObserve']) {
      expect(() => agentMessageMetadataSchema.parse({
        taskId: TOOL_INPUT_REJECTED_EVENT.taskId,
        [key]: key === 'offendingKeys' ? ['x'] : key === 'attempt' ? 1 : true,
      }), key).toThrow()
    }
  })

  it('accepts the unparseable-input variant, which carries no key list at all', () => {
    expect(() =>
      agentTaskEventMetadataSchema.parse({
        taskId: TOOL_INPUT_REJECTED_EVENT.taskId,
        toolName: 'generate_full_pipeline',
        toolCallId: TOOL_INPUT_REJECTED_EVENT.toolCallId,
        attempt: 1,
        inputUnparsed: true,
      }),
    ).not.toThrow()
  })

  it('accepts the could-not-observe variant, which names no tool', () => {
    expect(() =>
      agentTaskEventMetadataSchema.parse({ couldNotObserve: true, fingerprintSteps: 2 }),
    ).not.toThrow()
  })

  it('REFUSES a key name past 64 chars, and more than 20 of them', () => {
    // The bounds are the contract, not a courtesy the emitter extends. A model-INVENTED key name is
    // model-authored text arriving in a row the workspace can read, so the schema is the backstop if
    // the emitter's own clamp is ever dropped.
    expect(() =>
      agentTaskEventMetadataSchema.parse({
        ...TOOL_INPUT_REJECTED_EVENT,
        offendingKeys: ['k'.repeat(65)],
      }),
    ).toThrow()
    expect(() =>
      agentTaskEventMetadataSchema.parse({
        ...TOOL_INPUT_REJECTED_EVENT,
        offendingKeys: Array.from({ length: 21 }, (_unused, index) => `k${index}`),
      }),
    ).toThrow()
  })

  it('REFUSES an undeclared sibling — no error text may ride along under a new name', () => {
    expect(() =>
      agentTaskEventMetadataSchema.parse({ ...TOOL_INPUT_REJECTED_EVENT, errorText: 'data must NOT…' }),
    ).toThrow()
  })
})
