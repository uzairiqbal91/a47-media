import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { createTaskStore, type AgentTaskStoreClient } from '@/lib/agent/durable/task-store'
import type { AgentTurnOutcome } from '@/lib/automation/agent-runner'
import { notifyFinishedAutomationTurn } from '@/lib/automation/finish-notify'
import { notifyAutomationOutcome } from '@/lib/automation/notify'

const TASK = '44444444-4444-4444-8444-444444444444'
const AUTO = '99999999-9999-4999-8999-999999999999'

function finishClient(input: {
  automationId?: string
  status: 'completed' | 'failed'
  draftId?: string
  messageAutomationId?: string
  output?: Record<string, unknown>
}) {
  const inserts: Array<Record<string, unknown>> = []
  const client = {
    from(table: string) {
      if (table === 'notifications') {
        return {
          insert: async (payload: Record<string, unknown>) => {
            inserts.push(payload)
            return { error: null }
          },
          select: () => ({
            eq: () => ({
              contains: (_column: string, value: { agentTaskId?: string }) => ({
                limit: async () => ({
                  data: inserts.some((row) => {
                    const preview = row.preview_data as { agentTaskId?: string } | undefined
                    return preview?.agentTaskId === value.agentTaskId
                  }) ? [{ id: 'already' }] : [],
                  error: null,
                }),
              }),
            }),
          }),
        }
      }
      if (table === 'agent_messages') {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: async () => ({
                  data: input.messageAutomationId
                    ? [{ metadata: { automationId: input.messageAutomationId, fromAutomation: true } }]
                    : [],
                  error: null,
                }),
              }),
            }),
          }),
        }
      }
      if (table === 'agent_tasks') {
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({
                data: {
                  input: input.automationId ? { automationId: input.automationId } : { message: 'hello' },
                  conversation_id: '55555555-5555-4555-8555-555555555555',
                  last_error_message: 'boom',
                  output: input.output ?? null,
                  status: input.status,
                },
                error: null,
              }),
            }),
          }),
        }
      }
      if (table === 'automations') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { name: 'Daily roundup', publisher_id: '22222222-2222-4222-8222-222222222222' },
                error: null,
              }),
            }),
          }),
        }
      }
      if (table === 'runs') {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: async () => ({
                  data: input.draftId ? [{ id: 'run-1' }] : [],
                  error: null,
                }),
              }),
            }),
          }),
        }
      }
      if (table === 'content_outputs') {
        return {
          select: () => ({
            in: () => ({
              eq: () => ({
                order: () => ({
                  limit: async () => ({
                    data: input.draftId ? [{ id: input.draftId }] : [],
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        }
      }
      throw new Error(`unexpected table ${table}`)
    },
  }
  return { client: client as unknown as SupabaseClient, inserts }
}

describe('automation finish bell', () => {
  it('writes one notification when a finished run produced a draft', async () => {
    const { client, inserts } = finishClient({
      automationId: AUTO,
      status: 'completed',
      draftId: 'draft-1',
    })
    await notifyFinishedAutomationTurn(client, TASK)
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({
      type: 'automation_complete',
      related_automation_id: AUTO,
    })
  })

  it('writes one failure notification when the turn failed', async () => {
    const { client, inserts } = finishClient({ automationId: AUTO, status: 'failed' })
    await notifyFinishedAutomationTurn(client, TASK)
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({ type: 'automation_failed' })
  })

  it('stays quiet when the task is not an automation', async () => {
    const { client, inserts } = finishClient({ status: 'completed', draftId: 'draft-1' })
    await notifyFinishedAutomationTurn(client, TASK)
    expect(inserts).toHaveLength(0)
  })

  it('rings once when the start parks the task, and stays quiet when that task is later marked failed', async () => {
    const { client, inserts } = finishClient({ automationId: AUTO, status: 'failed' })
    const early: AgentTurnOutcome = {
      ok: false,
      reason: 'infra_error',
      message: 'workflow unavailable',
      taskId: TASK,
    }
    await notifyAutomationOutcome(client, {
      automationId: AUTO,
      ownerUserId: '22222222-2222-4222-8222-222222222222',
      automationName: 'Daily roundup',
      outcome: early,
    })
    await notifyFinishedAutomationTurn(client, TASK)
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({
      type: 'automation_failed',
      related_automation_id: AUTO,
      preview_data: { agentTaskId: TASK },
    })
  })

  it('ENG-2185: a nothing-new run says why in the bell', async () => {
    const stopped = finishClient({
      automationId: AUTO,
      status: 'completed',
      output: { nothingNew: true, stopReason: 'Nothing new today on sourdough.' },
    })
    await notifyFinishedAutomationTurn(stopped.client, TASK)
    expect(stopped.inserts[0]).toMatchObject({
      type: 'automation_failed',
      message: '"Daily roundup" ran but did not produce a draft: Nothing new today on sourdough.',
    })

    // Cut off (step limit, failure guard): one earlier empty search is not why it ended.
    const cutOff = finishClient({ automationId: AUTO, status: 'completed', output: { nothingNew: true } })
    await notifyFinishedAutomationTurn(cutOff.client, TASK)
    expect(cutOff.inserts[0]).toMatchObject({
      message: '"Daily roundup" ran but did not produce a draft (completed). Review its instruction and try again.',
    })
  })

  it('finds the automation on the user message when the task input was not stamped', async () => {
    const { client, inserts } = finishClient({
      status: 'completed',
      draftId: 'draft-1',
      messageAutomationId: AUTO,
    })
    await notifyFinishedAutomationTurn(client, TASK)
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({ type: 'automation_complete', related_automation_id: AUTO })
  })

  it('writes the bell once when the terminal change wins, and not on a retry', async () => {
    const { client, inserts } = finishClient({
      automationId: AUTO,
      status: 'completed',
      draftId: 'draft-1',
    })
    let won = true
    const store = createTaskStore({
      rpc: async () => ({ data: won, error: null }),
      from: client.from.bind(client),
    } as unknown as AgentTaskStoreClient)
    await store.markTaskTerminal({ taskId: TASK, status: 'completed' })
    won = false
    await store.markTaskTerminal({ taskId: TASK, status: 'completed' })
    expect(inserts).toHaveLength(1)
  })
})
