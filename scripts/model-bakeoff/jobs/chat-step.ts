/**
 * Job: `chat-step` — one step of the newsroom assistant, replayed from real operator messages.
 *
 * What production does (`src/workflows/agent-turn.ts`): system prompt from
 * `buildAgentSystemPrompt`, the last 20 conversation messages, the operator's message, the
 * workspace's enabled tools, `temperature 0.7`, `maxOutputTokens 4096`, streamed. This job sends
 * exactly that as ONE streamed chat-completions request and stops after the first step — the
 * model either calls a tool or answers. Tools are not executed.
 *
 * What is measured: time-to-first-token (the latency an operator feels), total latency, tokens,
 * cost; whether every tool call parses and validates against the tool's own Zod schema; whether
 * the first tool chosen matches what Sonnet 4.5 actually did on that turn in production.
 *
 * Limitation, stated: the system prompt is rebuilt from TODAY's workspace state (it is not stored
 * per turn), so a workspace whose brand data changed since the turn gets a slightly different brief
 * than Sonnet saw. Every candidate sees the same rebuilt brief, so the comparison is still fair.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { AGENT_TOOL_REGISTRY } from '../../../src/lib/agent/tool-registry'
import { loadEnabledTools, toolDefinitionsFor } from '../../../src/lib/agent/tool-policy'
import { buildAgentSystemPrompt } from '../../../src/lib/agent/workspace-context'
import { historyToModelMessages } from '../../../src/lib/agent/durable/workflow-messages'

import {
  directCall,
  recordFromDirect,
  spread,
  type BakeoffItem,
  type BakeoffJob,
  type CallRecord,
  type JobContext,
} from '../lib'

interface TaskRow {
  id: string
  workspace_id: string
  triggered_by: string
  conversation_id: string | null
  created_at: string
  input: { message?: unknown } | null
}

interface ChatItemMeta extends Record<string, unknown> {
  workspaceId: string
  userId: string
  conversationId: string | null
  taskCreatedAt: string
  message: string
  history: Array<{ role: 'user' | 'assistant'; content: string }>
  productionFirstTool: string | null
  productionReply: string | null
  workspaceName: string | null
}

const SCHEMA_BY_NAME = new Map(AGENT_TOOL_REGISTRY.map((t) => [t.name as string, t.inputSchema]))

type Brief = { systemPrompt: string; tools: Array<{ type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }> }

/**
 * Built ONCE per (workspace, user) and reused by every model.
 *
 * Not merely a saving. The brief is read live from workspace rows, so rebuilding it per call would
 * let a mid-run edit hand two candidates different briefs and score the difference as model
 * quality. One build per workspace makes the model the only variable, which is the whole point.
 */
const briefCache = new Map<string, Promise<Brief>>()

function briefFor(ctx: JobContext, meta: ChatItemMeta): Promise<Brief> {
  const key = `${meta.workspaceId}|${meta.userId}`
  const hit = briefCache.get(key)
  if (hit) return hit
  const built = (async (): Promise<Brief> => {
    const [systemPrompt, enabled] = await Promise.all([
      buildAgentSystemPrompt(meta.workspaceId, meta.userId, ctx.sb),
      loadEnabledTools(meta.workspaceId, ctx.sb),
    ])
    return {
      systemPrompt,
      tools: toolDefinitionsFor(enabled).map((t) => ({
        type: 'function' as const,
        function: { name: t.function.name, description: t.function.description, parameters: t.function.parameters },
      })),
    }
  })()
  briefCache.set(key, built)
  return built
}

async function productionBehaviour(sb: SupabaseClient, taskId: string): Promise<{ firstTool: string | null; reply: string | null }> {
  const { data: events } = await sb
    .from('agent_task_events')
    .select('metadata, created_at')
    .eq('task_id', taskId)
    .eq('event_type', 'tool_step_result')
    .order('created_at', { ascending: true })
    .limit(1)
  const firstTool = (events?.[0] as { metadata?: { toolName?: unknown } } | undefined)?.metadata?.toolName
  const { data: replies } = await sb
    .from('agent_messages')
    .select('content, created_at')
    .eq('task_id', taskId)
    .eq('role', 'agent')
    .eq('message_type', 'text')
    .order('created_at', { ascending: true })
    .limit(1)
  const reply = (replies?.[0] as { content?: unknown } | undefined)?.content
  return {
    firstTool: typeof firstTool === 'string' ? firstTool : null,
    reply: typeof reply === 'string' ? reply : null,
  }
}

export const chatStepJob: BakeoffJob = {
  name: 'chat-step',
  tier: 'general',
  supportsReasoning: true,
  baseline: 'anthropic/claude-sonnet-4.5',
  description: 'One streamed step of the newsroom assistant on a real operator message, with the real tool set.',

  async loadItems(ctx: JobContext, limit: number): Promise<BakeoffItem[]> {
    const { data, error } = await ctx.sb
      .from('agent_tasks')
      .select('id, workspace_id, triggered_by, conversation_id, created_at, input')
      .eq('trigger_type', 'chat')
      .eq('status', 'completed')
      .gte('created_at', new Date(Date.now() - 45 * 86_400_000).toISOString())
      .order('created_at', { ascending: false })
      .limit(limit * 20)
    if (error) throw new Error(error.message)
    const rows = (data as unknown as TaskRow[]).filter((t) => {
      const msg = t.input?.message
      const attachments = (t.input as { attachments?: unknown[] } | null)?.attachments
      return typeof msg === 'string' && msg.trim().length >= 12 && msg.length <= 4_000
        && (!Array.isArray(attachments) || attachments.length === 0)
    })
    // Two per workspace: chat volume is concentrated in a few test workspaces, and a corpus that is
    // 80% one workspace measures that workspace's brief rather than the assistant.
    const chosen = spread(rows, (t) => t.workspace_id, 2, limit)

    const items: BakeoffItem[] = []
    for (const task of chosen) {
      const { data: ws } = await ctx.sb.from('client_workspaces').select('name').eq('id', task.workspace_id).single()
      let history: ChatItemMeta['history'] = []
      if (task.conversation_id) {
        const { data: rows } = await ctx.sb
          .from('agent_messages')
          .select('role, content, message_type, created_at')
          .eq('conversation_id', task.conversation_id)
          .lt('created_at', task.created_at)
          .order('created_at', { ascending: false })
          .limit(20)
        const ordered = ((rows ?? []) as Array<{ role: string; content: string; message_type: string }>).reverse()
        history = historyToModelMessages(ordered)
          .filter((m): m is { role: 'user' | 'assistant'; content: string } => typeof m.content === 'string')
          .map((m) => ({ role: m.role, content: m.content }))
      }
      const production = await productionBehaviour(ctx.sb, task.id)
      const meta: ChatItemMeta = {
        workspaceId: task.workspace_id,
        userId: task.triggered_by,
        conversationId: task.conversation_id,
        taskCreatedAt: task.created_at,
        message: task.input!.message as string,
        history,
        productionFirstTool: production.firstTool,
        productionReply: production.reply,
        workspaceName: (ws as { name?: string } | null)?.name ?? null,
      }
      items.push({ id: task.id, meta })
    }
    return items
  },

  async run(item: BakeoffItem, model: string, ctx: JobContext): Promise<CallRecord> {
    const meta = item.meta as ChatItemMeta
    const { systemPrompt, tools } = await briefFor(ctx, meta)
    const result = await directCall({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        ...meta.history,
        { role: 'user', content: meta.message },
      ],
      tools,
      temperature: 0.7,
      maxTokens: 4_096,
      timeoutMs: 180_000,
      stream: true,
      reasoning: ctx.reasoning,
    })
    const variant = ctx.reasoning ? `${model}@reasoning=${ctx.reasoning.effort}` : model
    const firstTool = result.toolCalls[0]?.name ?? null
    const allValid = result.toolCalls.every((tc) => {
      if (!tc.parsed) return false
      const schema = SCHEMA_BY_NAME.get(tc.name)
      return schema ? schema.safeParse(tc.arguments).success : false
    })
    const offered = new Set(tools.map((t) => t.function.name))
    const allOffered = result.toolCalls.every((tc) => offered.has(tc.name as never))
    return recordFromDirect('chat-step', item, model, variant, result, {
      toolCallCount: result.toolCalls.length,
      firstTool,
      toolArgsValid: result.toolCalls.length === 0 ? null : allValid,
      toolNamesOffered: result.toolCalls.length === 0 ? null : allOffered,
      matchesProductionFirstTool: meta.productionFirstTool === null && firstTool === null
        ? true
        : meta.productionFirstTool === firstTool,
      productionFirstTool: meta.productionFirstTool,
      replyChars: result.content.length,
    })
  },

  pairwiseRubric: [
    'You are comparing two candidate FIRST STEPS by a newsroom assistant replying to an operator.',
    'A step is either a tool call (name + arguments) or a direct text reply.',
    'Prefer the step a skilled newsroom colleague would take next: the right tool for the ask with',
    'sensible, complete arguments; or, when no tool is needed, a direct, specific, correct reply.',
    'Penalise: calling a tool the ask did not need, asking for information already in the brief or',
    'history, vague or generic replies, refusing reasonable requests, and arguments that ignore the',
    'operator\'s stated specifics. Length is not a virtue.',
  ].join(' '),

  briefFor(item: BakeoffItem): string {
    const meta = item.meta as ChatItemMeta
    const tail = meta.history.slice(-3).map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 600)}`).join('\n')
    return [
      `Workspace: ${meta.workspaceName ?? meta.workspaceId}`,
      tail ? `Recent conversation:\n${tail}` : 'No prior conversation.',
      `Operator's message:\n${meta.message}`,
      meta.productionFirstTool
        ? `(For reference only, do not treat as ground truth: in production the assistant's first step was the tool "${meta.productionFirstTool}".)`
        : '(For reference only: in production the assistant answered without calling a tool first.)',
    ].join('\n\n')
  },
}

/** How a record's output is rendered for the judge. */
export function renderChatStep(record: CallRecord): string {
  const calls = (record.toolCalls ?? []).map((tc) => `TOOL CALL ${tc.name}(${tc.argumentsRaw.slice(0, 1_500)})`)
  const text = record.output && record.output.trim() ? `TEXT REPLY:\n${record.output.slice(0, 3_000)}` : ''
  return [...calls, text].filter(Boolean).join('\n\n') || '(empty step)'
}
