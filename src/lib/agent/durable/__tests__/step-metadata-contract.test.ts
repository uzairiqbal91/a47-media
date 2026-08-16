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
  toolInputRepairs: [
    {
      toolName: 'generate_full_pipeline',
      toolCallId: 'toolu_bdrk_01HmkLr8fpTmS52s2Keavy4f',
      changedPaths: ['target_words'],
    },
  ],
}

describe('agent_step_completed metadata', () => {
  it('ACCEPTS the object persistWorkflowStep actually builds', () => {
    expect(() => agentTaskEventMetadataSchema.parse(STEP_METADATA)).not.toThrow()
  })

  it('accepts the same object with the optional tool fields absent', () => {
    const { toolInputRepairs, toolSourceCounts, toolActivityCount, ...rest } = STEP_METADATA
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

  it('rejects a repair record missing a field, so a half-built row cannot be stored', () => {
    expect(() =>
      agentTaskEventMetadataSchema.parse({
        ...STEP_METADATA,
        toolInputRepairs: [{ toolName: 'generate_full_pipeline' }],
      }),
    ).toThrow()
  })

  it('bounds the arrays and counts so one pathological turn cannot blow the 16KB row cap', () => {
    expect(() =>
      agentTaskEventMetadataSchema.parse({
        ...STEP_METADATA,
        toolInputRepairs: Array.from({ length: 21 }, () => ({
          toolName: 'x',
          toolCallId: 'y',
          changedPaths: ['z'],
        })),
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

  it('and the event schema accepts exactly what the message schema refuses', () => {
    // The two are deliberately different sets. Asserting both directions is what makes the split
    // legible rather than looking like an oversight in one of them.
    const withTelemetry = { ...MESSAGE_METADATA, toolActivityCount: 1 }
    expect(() => agentTaskEventMetadataSchema.parse(withTelemetry)).not.toThrow()
    expect(() => agentMessageMetadataSchema.parse(withTelemetry)).toThrow()
  })
})
