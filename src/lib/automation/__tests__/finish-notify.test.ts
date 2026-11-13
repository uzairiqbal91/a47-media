import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { createTaskStore, type AgentTaskStoreClient } from '@/lib/agent/durable/task-store'
import { notifyFinishedAutomationTurn } from '@/lib/automation/finish-notify'

const TASK = '44444444-4444-4444-8444-444444444444'
const AUTO = '99999999-9999-4999-8999-999999999999'

function finishClient(input: {
  automationId?: string
  status: 'completed' | 'failed'
  draftId?: string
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
                  output: null,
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
