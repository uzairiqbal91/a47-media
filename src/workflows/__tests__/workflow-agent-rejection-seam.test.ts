/**
 * ENG-343 — the ONE test in this repo that drives a real `WorkflowAgent`.
 *
 * Every other agent test mocks the workflow module, which is why the rejection recorder could ship,
 * pass 23 tests, and still record nothing in production. The scan keys on the error text the SDK
 * puts in the conversation messages, and no test ever produced that text: they all hand-wrote what
 * it was *believed* to be. It was wrong, and reading the SDK source did not reveal it — the value is
 * assembled by `getErrorMessage()`, which stringifies the error and so prepends the error CLASS NAME
 * that `.message` alone does not carry:
 *
 *   .message                     "Invalid input for tool X: AI_TypeValidationError: …"
 *   what lands in the messages   "AI_InvalidToolInputError: Invalid input for tool X: …"
 *
 * A `startsWith` on the first form silently matched nothing. Production wrote a `couldNotObserve`
 * row instead of a named one, which is the only reason anybody found out.
 *
 * So this file stops hand-writing the shape. It runs a real agent against a stub model that emits a
 * genuinely invalid tool call, and asserts on whatever the SDK actually produces.
 */
import { WorkflowAgent } from '@ai-sdk/workflow'
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test'
import { describe, expect, it } from 'vitest'

import { collectToolInputRejections } from '@/lib/agent/durable/tool-input-rejections'
import { getAgentToolRegistration } from '@/lib/agent/tool-registry'

const USAGE = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 4, text: 4, reasoning: 0 },
  totalTokens: 14,
}

/** A model that emits one tool call with the given raw JSON, then stops. */
function stubModel(rawInput: string) {
  let call = 0
  return new MockLanguageModelV4({
    doStream: async () => {
      call += 1
      const chunks = call === 1
        ? [
            { type: 'stream-start', warnings: [] },
            { type: 'response-metadata', id: 'r1', modelId: 'stub', timestamp: new Date(0) },
            {
              type: 'tool-call',
              toolCallId: 'call-1',
              toolName: 'generate_full_pipeline',
              input: rawInput,
            },
            { type: 'finish', finishReason: { unified: 'tool-calls' }, usage: USAGE },
          ]
        : [
            { type: 'stream-start', warnings: [] },
            { type: 'response-metadata', id: 'r2', modelId: 'stub', timestamp: new Date(0) },
            { type: 'text-start', id: 't1' },
            { type: 'text-delta', id: 't1', delta: 'done' },
            { type: 'text-end', id: 't1' },
            { type: 'finish', finishReason: { unified: 'stop' }, usage: USAGE },
          ]
      return { stream: simulateReadableStream({ chunks: chunks as never[], chunkDelayInMs: 0 }) }
    },
  })
}

/** The real tool, registered the way `agent-tool-adapters.ts` registers it. */
async function runTurn(rawInput: string) {
  const registration = getAgentToolRegistration('generate_full_pipeline')!
  // Cast at the boundary only. `WorkflowAgent`'s generics infer the tool set, and a stub model is
  // deliberately not a full provider implementation — neither affects what this test measures,
  // which is the string the SDK writes into the conversation messages.
  const options = {
    id: 'eng343-rejection-seam',
    model: stubModel(rawInput),
    instructions: 'test rig',
    tools: {
      generate_full_pipeline: {
        description: registration.description,
        inputSchema: registration.inputSchema,
        execute: async () => ({ success: true }),
      },
    },
  } as unknown as ConstructorParameters<typeof WorkflowAgent>[0]
  const agent = new WorkflowAgent(options)
  const steps: { finishReason: string; toolActivity: number }[] = []
  const result = await agent.stream({
    messages: [{ role: 'user', content: 'go' }],
    onStepEnd: async (step: { finishReason?: string; toolResults?: unknown[] }) => {
      steps.push({
        finishReason: String(step.finishReason ?? ''),
        toolActivity: (step.toolResults ?? []).length,
      })
    },
  } as never)
  return { messages: result.messages as unknown[], steps }
}

describe('the rejection seam, against a real WorkflowAgent', () => {
  it('puts the invalid call AND its error result in the conversation messages', async () => {
    // The premise the whole recorder rests on, never once executed before this test.
    const { messages } = await runTurn(JSON.stringify({
      modality: 'text', text_kind: 'article', format_description: 'x', vibe: 'moody',
    }))

    const assistant = messages.find((message) =>
      (message as { role?: string }).role === 'assistant'
      && ((message as { content?: unknown[] }).content ?? []).some((part) =>
        (part as { type?: string }).type === 'tool-call'))
    const toolMessage = messages.find((message) => (message as { role?: string }).role === 'tool')

    expect(assistant, 'assistant message with the invalid tool call').toBeDefined()
    expect(toolMessage, 'paired tool message').toBeDefined()
  })

  it('prefixes the error text with the CLASS NAME — the detail that broke the scan', async () => {
    // Pinned from the SDK's real output rather than from its source. `getErrorMessage` stringifies
    // the error, so the text is `<ErrorName>: <message>` and never starts with the message template.
    const { messages } = await runTurn(JSON.stringify({
      modality: 'text', text_kind: 'article', format_description: 'x', vibe: 'moody',
    }))
    const toolMessage = messages.find((message) => (message as { role?: string }).role === 'tool')!
    const value = ((toolMessage as { content: { output: { value: string } }[] }).content[0].output.value)

    expect(value.startsWith('Invalid input for tool ')).toBe(false)
    expect(value).toContain('AI_InvalidToolInputError')
    expect(value).toContain('Invalid input for tool generate_full_pipeline:')
    expect(value).toContain('data must NOT have additional properties')
  })

  it('records the rejection, naming the invented key ajv refuses to name', async () => {
    const { messages } = await runTurn(JSON.stringify({
      modality: 'text', text_kind: 'article', format_description: 'x', vibe: 'moody',
    }))

    const rejections = collectToolInputRejections(messages)

    expect(rejections).toHaveLength(1)
    expect(rejections[0]).toMatchObject({
      toolName: 'generate_full_pipeline',
      toolCallId: 'call-1',
      attempt: 1,
      inputUnparsed: false,
    })
    expect(rejections[0].offendingKeys).toEqual(['vibe'])
  })

  it('records a missing declared field by name', async () => {
    const { messages } = await runTurn(JSON.stringify({ modality: 'text', format_description: 'x' }))

    const rejections = collectToolInputRejections(messages)

    expect(rejections).toHaveLength(1)
    expect(rejections[0].offendingKeys).toEqual(['text_kind'])
  })

  it('records a wrong enum value by name', async () => {
    const { messages } = await runTurn(JSON.stringify({ modality: 'article', format_description: 'x' }))

    const rejections = collectToolInputRejections(messages)

    expect(rejections[0].offendingKeys).toContain('modality')
  })

  it('records unparseable arguments as a fact, with no invented key list', async () => {
    const { messages } = await runTurn('{"modality": "text"')

    const rejections = collectToolInputRejections(messages)

    expect(rejections).toHaveLength(1)
    expect(rejections[0].inputUnparsed).toBe(true)
    expect(rejections[0].offendingKeys).toEqual([])
  })

  it('carries no operator text out of the error, only field names', async () => {
    // The error text embeds the ENTIRE rejected input. These rows are browser-readable, so the only
    // thing that may survive the scan is a key name.
    const { messages } = await runTurn(JSON.stringify({
      modality: 'text',
      text_kind: 'article',
      format_description: 'a confidential client briefing about the merger',
      vibe: 'moody',
    }))

    const serialized = JSON.stringify(collectToolInputRejections(messages))

    expect(serialized).not.toContain('confidential')
    expect(serialized).not.toContain('merger')
    expect(serialized).not.toContain('moody')
    expect(serialized).not.toContain('Invalid input for tool')
  })

  it('writes nothing for a call that VALIDATES — the ordinary turn', async () => {
    const { messages } = await runTurn(JSON.stringify({
      modality: 'text', text_kind: 'article', format_description: 'x',
    }))

    expect(collectToolInputRejections(messages)).toEqual([])
  })

  it('reproduces the rejection fingerprint the step telemetry sees', async () => {
    // The other half of the production evidence: `finishReason: 'tool-calls'` with no tool activity.
    // Asserted here so the fingerprint and the scan are known to describe the SAME event.
    const { steps } = await runTurn(JSON.stringify({
      modality: 'text', text_kind: 'article', format_description: 'x', vibe: 'moody',
    }))

    expect(steps[0]).toEqual({ finishReason: 'tool-calls', toolActivity: 0 })
  })
})
