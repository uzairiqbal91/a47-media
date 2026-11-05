/**
 * ENG-848 — a GPT-6 Sol-shaped tool call, end to end, through the path it died on.
 *
 * Staging, 2026-09-26, task d0362e97: Sol called `research_topic` with every optional field filled,
 * `from_library_article_id: " "` among them. The SDK's AJV gate (which cannot see `.trim()`) let it
 * through, the effect executor's zod parse refused it (`INVALID_TOOL_ARGUMENTS`), no effect row was
 * created, and chat told the operator it could not research. The replay that approved the switch
 * only ran the model's FIRST step, so no tool call ever reached the executor.
 *
 * These tests run the whole chain a real turn runs, minus the network and the database:
 *
 *   the SDK's own gate (AJV over the serialised schema, exactly as `@ai-sdk/workflow` builds it)
 *   → the workflow tool adapter
 *   → `sendAgentEffectCommand` (the call inside `sendWorkflowEffectCommandFromStep`)
 *   → the real `executeAgentEffectCommand` validation
 *   → the effect ledger claim (the `agent_runtime.effects` row that never appeared on staging).
 */
import Ajv from 'ajv'
import { asSchema } from '@ai-sdk/provider-utils'
import { describe, expect, it, vi } from 'vitest'

// ENG-1182 — chat reels are offered only where switched on; this file exercises every offered tool.
vi.hoisted(() => { process.env.CHAT_REELS_ENABLED = 'true' })

vi.mock('workflow', () => ({
  getWorkflowMetadata: vi.fn(() => ({ workflowRunId: 'run-1' })),
  getWritable: vi.fn(),
  sleep: vi.fn(async () => undefined),
  RetryableError: class RetryableError extends Error {},
  FatalError: class FatalError extends Error {},
}))
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(async () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { execution_profile: 'workspace' }, error: null }) }) }) }) })),
}))

import { createWorkflowToolAdapters } from '../agent-tool-adapters'
import { hashEffectArgs } from '@/lib/agent/durable/canonical-effect-args'
import type { AgentEffectLedger } from '@/lib/agent/durable/effect-ledger'
import { sendAgentEffectCommand } from '@/lib/agent/effects/client'
import type { AgentEffectCommand } from '@/lib/agent/effects/command-contracts'
import {
  executeAgentEffectCommand,
  type AgentEffectExecutorDependencies,
} from '@/lib/agent/effects/executor'
import {
  AGENT_TOOL_REGISTRY,
  getAgentToolRegistration,
  type AgentToolName,
} from '@/lib/agent/tool-registry'

const TASK_ID = '10000000-0000-4000-8000-000000000001'
const WORKSPACE_ID = '20000000-0000-4000-8000-000000000002'
const ACTOR_ID = '30000000-0000-4000-8000-000000000003'
const EFFECT_ID = '40000000-0000-4000-8000-000000000004'
const UUID = '50000000-0000-4000-8000-000000000005'

/** Verbatim from the staging workflow run (wrun_01M3FHSSPKQ8KXZS1GJW7VKG67, step 1). */
const STAGING_SOL_RESEARCH_ARGS = {
  topic: 'latest news on Malaysia data-centre electricity tariffs',
  source_urls: [],
  from_library_article_id: ' ',
  research_posture: 'current_news',
  widen_search: 'week',
}

const ajv = new Ajv()
/** The SDK's gate, built the way `@ai-sdk/workflow` builds it (`resolveSerializableTools`). */
async function sdkGateAccepts(toolName: AgentToolName, args: unknown): Promise<boolean> {
  const registration = getAgentToolRegistration(toolName)!
  const jsonSchema = await asSchema(registration.inputSchema as never).jsonSchema
  return ajv.compile(jsonSchema as object)(args) as boolean
}

const task = {
  id: TASK_ID,
  workspaceId: WORKSPACE_ID,
  actorUserId: ACTOR_ID,
  conversationId: null,
  runtime: 'workflow-agent-v1',
  status: 'running',
  cancelRequestedAt: null,
}

/**
 * A ledger that records every claim and answers as a completed replay, so the adapter walks every
 * operation of the tool. The claim IS the effect row: reaching it is "accepted".
 */
function recordingLedger(results: Record<string, { checkpoint: unknown; final: unknown }>) {
  const claims: Array<{ toolName: string; operationKey: string; args: Record<string, unknown>; toolVersion: number }> = []
  const now = new Date().toISOString()
  const ledger = {
    claimEffectOperationCommand: vi.fn(async (input: {
      toolName: string
      operationKey: string
      operationPlan: string[]
      args: Record<string, unknown>
      toolVersion: number
    }) => {
      claims.push({ toolName: input.toolName, operationKey: input.operationKey, args: input.args, toolVersion: input.toolVersion })
      const final = input.operationPlan.at(-1) === input.operationKey
      const expected = results[input.toolName]
      return {
        kind: 'replay_succeeded',
        effect: {
          id: EFFECT_ID,
          taskId: TASK_ID,
          toolName: input.toolName,
          toolVersion: input.toolVersion,
          canonicalArgsHash: hashEffectArgs(input.args, input.toolVersion),
          state: final ? 'succeeded' : 'claimed',
          safeResult: final ? expected?.final : null,
        },
        operation: {
          id: `op-${input.operationKey}`,
          effectId: EFFECT_ID,
          operationKey: input.operationKey,
          state: 'succeeded',
          claimAttempts: 1,
          externalId: null,
          safeResult: final ? null : expected?.checkpoint,
          safeError: null,
          leaseExpiresAt: null,
          submissionStartedAt: now,
          createdAt: now,
          updatedAt: now,
        },
      }
    }),
  } as unknown as AgentEffectLedger
  return { ledger, claims }
}

function executorDeps(overrides: Partial<AgentEffectExecutorDependencies> = {}): AgentEffectExecutorDependencies {
  return {
    client: {} as never,
    loadTask: vi.fn(async () => task),
    resolveActor: vi.fn(async () => ({
      ok: true,
      workspace: { agent_config: { enabledTools: [] } },
      client: {},
      workspaceId: WORKSPACE_ID,
      actorUserId: ACTOR_ID,
      via: 'owner',
    }) as never),
    assertToolEnabled: vi.fn(async () => undefined),
    loadApproval: vi.fn(async () => null),
    claimOwner: 'executor',
    now: () => new Date('2026-09-26T19:07:00.000Z'),
    ...overrides,
  }
}

/** The adapter a real turn builds, with its effect command sent through the real client + executor. */
function adaptersThroughExecutor(deps: AgentEffectExecutorDependencies) {
  const commands: AgentEffectCommand[] = []
  const localCalls: Array<{ toolName: AgentToolName; args: Record<string, unknown> }> = []
  const adapters = createWorkflowToolAdapters({
    task: { id: TASK_ID, workspaceId: WORKSPACE_ID, actorUserId: ACTOR_ID, conversationId: null },
    executeLocalTool: vi.fn(async (input) => {
      localCalls.push({ toolName: input.toolName, args: input.args })
      return { success: true, data: {} }
    }),
    sendEffectCommand: async (command) => {
      commands.push(command)
      return await sendAgentEffectCommand(command, {
        env: {},
        localExecute: (input) => executeAgentEffectCommand(input, deps),
      })
    },
    prepareApproval: vi.fn(async () => ({
      actionType: 'test',
      safeSummary: 'test',
      actionHash: 'hash',
      resourceVersions: {},
      platform: null,
      accountId: null,
      quotedMaxCredits: 0,
    })),
    requestApproval: vi.fn(async () => ({ outcome: 'approved' as const })),
    askOperator: vi.fn(async () => ({ success: true as const, data: { answers: '', skipped: false } })),
  })
  return { adapters, commands, localCalls }
}

describe('the staging research_topic call from GPT-6 Sol', () => {
  it('passes the SDK gate but was refused by the executor as sent — the bug, pinned', async () => {
    expect(await sdkGateAccepts('research_topic', STAGING_SOL_RESEARCH_ARGS)).toBe(true)
    await expect(executeAgentEffectCommand({
      version: 1,
      taskId: TASK_ID,
      toolCallId: 'call_Qr0b7rCfsEBpxziNthn45kca',
      toolName: 'research_topic',
      toolVersion: 1,
      operationKey: 'research',
      args: STAGING_SOL_RESEARCH_ARGS,
    }, executorDeps())).rejects.toMatchObject({ code: 'INVALID_TOOL_ARGUMENTS' })
  })

  it('now reaches the effect ledger through the real adapter, client and executor, and returns the research', async () => {
    const { ledger, claims } = recordingLedger({
      research_topic: {
        checkpoint: { articleId: 'article-1', sourceIds: ['source-1'] },
        final: {
          success: true,
          data: { article_id: 'article-1', title: 'Tariffs', summary: 'Summary', source_count: 1, sources: [] },
        },
      },
    })
    const { adapters, commands } = adaptersThroughExecutor(executorDeps({ ledger, handlers: { research_topic: vi.fn() } }))

    const result = await adapters.research_topic.execute(STAGING_SOL_RESEARCH_ARGS, {
      toolCallId: 'call_Qr0b7rCfsEBpxziNthn45kca',
    })

    expect(result).toMatchObject({ success: true, data: { article_id: 'article-1' } })
    const expectedArgs = {
      topic: 'latest news on Malaysia data-centre electricity tariffs',
      source_urls: [],
      research_posture: 'current_news',
      widen_search: 'week',
    }
    expect(commands.map((c) => c.operationKey)).toEqual(['research', 'persist_article'])
    expect(commands[0]!.args).toEqual(expectedArgs)
    expect(claims.map((c) => c.operationKey)).toEqual(['research', 'persist_article'])
    expect(claims[0]!.args).toEqual(expectedArgs)
    // `widen_search` is untouched here: it is valid, and the server-side guard (ENG-848, #1194)
    // decides whether it may widen anything.
  })
})

/**
 * Minimal valid arguments for every tool. Each is checked against the tool's own schema first, so
 * a fixture that drifts from its schema fails loudly instead of testing nothing.
 */
const MINIMAL_ARGS: Partial<Record<AgentToolName, Record<string, unknown>>> = {
  research_topic: { topic: 'Malaysia data-centre electricity tariffs' },
  scan_trending: { platform: 'x' },
  read_social_account: { account: '@tnb_official' },
  search_articles: { keywords: 'Malaysia data centre tariffs' },
  generate_full_pipeline: { modality: 'carousel', format_description: 'A 5-slide carousel', target_slides: 5 },
  edit_carousel_image: {
    content_output_id: 'output-1', variant_id: UUID, slide_number: 1,
    instruction: 'Make the headline larger', selection: { type: 'point', x: 10, y: 10 },
  },
  decompose_carousel_image: { content_output_id: 'output-1', variant_id: UUID, slide_number: 1 },
  resolve_no_photo_slides: { content_output_id: UUID, variant_id: UUID, slides: [2], choice: 'artwork' },
  change_carousel_slides: { content_output_id: UUID, action: 'add', new_slides: [{ headline: 'One more', body: 'The closing point.' }], operator_words: 'add one slide at the end saying One more: the closing point.' },
  get_carousel_layer_decompositions: { content_output_id: 'output-1', variant_id: UUID, slide_number: 1 },
  get_workspace_status: {},
  get_writer_inputs: {},
  search_knowledge: { query: 'LAMP method' },
  review_content: { content_output_id: 'output-1', action: 'approve' },
  list_content_feed: {},
  publish_content: { content_output_id: 'output-1', platforms: ['instagram'] },
  get_video_assembly: { content_output_id: 'output-1' },
  reorder_video_scenes: { assemblyId: UUID, expectedVersion: 1, orderedSceneIds: [UUID] },
  render_video: { content_output_id: 'output-1' },
  generate_video: { prompt: 'A short explainer on data-centre tariffs' },
  resolve_partial_video: { content_output_id: 'output-1', action: 'retry_failed', confirm: true },
  reframe_as_opinion: { confirm: true },
  read_image_url: { url: 'https://example.com/chart.png' },
  read_social_post: { url: 'https://x.com/someone/status/1' },
  read_attachment: { path: 'workspace/attachments/chart.png' },
  watch_video: { url: 'https://www.youtube.com/watch?v=abc' },
  find_video_stills: { url: 'https://www.youtube.com/watch?v=abc' },
  make_reel: { story: 'Rain floods a Dubai Mall car park' },
  reel_status: {},
  make_slideshow: { content_output_id: '11111111-1111-4111-8111-111111111111' },
  remember_desk_habit: { candidate: 'Always lead with the tariff number' },
  ask_operator: { questions: [{ question: 'Which angle?', options: ['Cost', 'Policy'] }] },
  complete_task: { summary: 'Made the carousel' },
}

/**
 * What Sol does to a call: every optional field it has no value for gets filled anyway. For each
 * optional top-level field we try the blank shapes a model uses and keep the one the SDK's gate
 * lets through — a shape the gate refuses never reaches `execute`, so it cannot fail there.
 */
async function solShaped(toolName: AgentToolName, minimal: Record<string, unknown>) {
  const registration = getAgentToolRegistration(toolName)!
  const jsonSchema = await asSchema(registration.inputSchema as never).jsonSchema as {
    properties?: Record<string, unknown>
    required?: string[]
  }
  const shaped: Record<string, unknown> = { ...minimal }
  const filled: string[] = []
  for (const key of Object.keys(jsonSchema.properties ?? {})) {
    if (jsonSchema.required?.includes(key) || Object.hasOwn(minimal, key)) continue
    for (const blank of [' ', '', [' '], [], null]) {
      const candidate = { ...shaped, [key]: blank }
      if (await sdkGateAccepts(toolName, candidate)) {
        shaped[key] = blank
        filled.push(key)
        break
      }
    }
  }
  return { shaped, filled }
}

const EXECUTOR_EFFECT_CLASSES = new Set(['external_effect', 'async_effect'])

describe('every tool accepts a Sol-shaped call (every optional field filled with a blank)', () => {
  it('has a minimal fixture for every registered tool', () => {
    expect(AGENT_TOOL_REGISTRY.map((r) => r.name).filter((name) => !MINIMAL_ARGS[name])).toEqual([])
  })

  // Only tools the model is offered get an adapter; hidden / retired ones (ENG-1217's agent video)
  // stay registered for replay but can never be called by the model.
  for (const registration of AGENT_TOOL_REGISTRY.filter((r) => r.catalogStatus === 'active')) {
    it(`${registration.name}: through the adapter and the ${EXECUTOR_EFFECT_CLASSES.has(registration.executionClass) ? 'effect executor' : 'local tool path'}`, async () => {
      const minimal = MINIMAL_ARGS[registration.name]!
      expect(registration.inputSchema.safeParse(minimal).success).toBe(true)
      const { shaped } = await solShaped(registration.name, minimal)
      expect(await sdkGateAccepts(registration.name, shaped)).toBe(true)

      // No handler: the executor's first check after argument validation is the handler lookup,
      // so HANDLER_NOT_IMPLEMENTED is "the arguments were accepted".
      const { adapters, commands, localCalls } = adaptersThroughExecutor(executorDeps({ handlers: {} }))
      const run = adapters[registration.name].execute(shaped, { toolCallId: `call-${registration.name}` })

      if (EXECUTOR_EFFECT_CLASSES.has(registration.executionClass)) {
        await expect(run).rejects.toMatchObject({ code: 'HANDLER_NOT_IMPLEMENTED' })
        expect(commands).toHaveLength(1)
        expect(registration.inputSchema.safeParse(commands[0]!.args).success).toBe(true)
      } else if (registration.name === 'ask_operator') {
        await expect(run).resolves.toMatchObject({ success: true })
      } else {
        await run
        expect(localCalls).toHaveLength(1)
        // The local path (`executeAgentTool`) parses with the same registration schema.
        expect(registration.inputSchema.safeParse(localCalls[0]!.args).success).toBe(true)
      }
    })
  }

  it('fills the optional fields that used to die at the executor', async () => {
    // Guard against the sweep silently testing nothing: these are the fields where a blank passes
    // the SDK gate and fails the zod parse.
    const research = await solShaped('research_topic', MINIMAL_ARGS.research_topic!)
    expect(research.shaped.from_library_article_id).toBe(' ')
    const pipeline = await solShaped('generate_full_pipeline', MINIMAL_ARGS.generate_full_pipeline!)
    expect(pipeline.shaped.article_id).toBe(' ')
    const watch = await solShaped('watch_video', MINIMAL_ARGS.watch_video!)
    expect(watch.shaped.path).toBe(' ')
  })
})

describe('a genuinely invalid argument is still refused', () => {
  async function refusedThroughAdapter(toolName: AgentToolName, args: Record<string, unknown>) {
    expect(await sdkGateAccepts(toolName, args)).toBe(true)
    const { adapters, commands } = adaptersThroughExecutor(executorDeps({ handlers: {} }))
    const error = await adapters[toolName].execute(args, { toolCallId: `call-${toolName}` })
      .then(() => null, (caught: unknown) => caught)
    // Refused either by the adapter's own re-parse (generate_full_pipeline, before any command is
    // sent) or by the executor's validation — never accepted (HANDLER_NOT_IMPLEMENTED).
    if (commands.length === 0) {
      expect(error).toMatchObject({ name: 'ZodError' })
    } else {
      expect(error).toMatchObject({ code: 'INVALID_TOOL_ARGUMENTS' })
    }
  }

  it('a blank REQUIRED field is never read as omitted', async () => {
    await refusedThroughAdapter('generate_full_pipeline', {
      modality: 'carousel', format_description: '   ', article_id: ' ',
    })
    await refusedThroughAdapter('make_slideshow', { content_output_id: ' ' })
  })

  it('a blank optional field does not rescue a call that is wrong elsewhere', async () => {
    // "  x  " passes the gate's minLength but trims to one character.
    await refusedThroughAdapter('research_topic', { topic: '  x  ', from_library_article_id: ' ' })
  })

  it('an optional path list mixing a real path with a blank one is refused, not guessed at', async () => {
    await refusedThroughAdapter('generate_full_pipeline', {
      modality: 'carousel',
      format_description: 'A 5-slide carousel',
      slide_photos: ['workspace/attachments/a.png', ' '],
    })
  })

  it('a bad enum or a null never gets past the SDK gate at all', async () => {
    expect(await sdkGateAccepts('research_topic', { topic: 'Tariffs', widen_search: 'forever' })).toBe(false)
    expect(await sdkGateAccepts('research_topic', { topic: 'Tariffs', from_library_article_id: null })).toBe(false)
  })
})
