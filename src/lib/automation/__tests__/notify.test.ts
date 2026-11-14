import { describe, it, expect } from 'vitest'
import { notifyAutomationOutcome } from '@/lib/automation/notify'
import type { AgentTurnOutcome } from '@/lib/automation/agent-runner'

/** A Supabase double that records `notifications` inserts and can simulate an insert error. */
function stubClient(insertError: unknown = null) {
  const inserts: Array<Record<string, unknown>> = []
  const client = {
    from: (table: string) => ({
      insert: async (payload: Record<string, unknown>) => {
        if (table === 'notifications') inserts.push(payload)
        return { error: insertError }
      },
    }),
  }
  return { client: client as never, inserts }
}

const okBase = { taskId: 't1', conversationId: 'c1' }

describe('notifyAutomationOutcome', () => {
  it('notifies automation_complete when a draft was produced', async () => {
    const { client, inserts } = stubClient()
    await notifyAutomationOutcome(client, {
      automationId: 'a1',
      ownerUserId: 'owner1',
      automationName: 'Daily roundup',
      outcome: { ok: true, status: 'completed', draftProduced: true, ...okBase } as AgentTurnOutcome,
    })
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({
      type: 'automation_complete',
      publisher_id: 'owner1',
      related_automation_id: 'a1',
    })
  })

  it('notifies automation_failed when the run produced no draft', async () => {
    for (const status of ['incomplete', 'paused', 'cancelled'] as const) {
      const { client, inserts } = stubClient()
      await notifyAutomationOutcome(client, {
        automationId: 'a1',
        ownerUserId: 'owner1',
        automationName: 'Daily roundup',
        outcome: { ok: true, status, draftProduced: false, ...okBase } as AgentTurnOutcome,
      })
      expect(inserts[0]).toMatchObject({ type: 'automation_failed', publisher_id: 'owner1' })
    }
  })

  it('notifies automation_failed on an infra_error that never created a task', async () => {
    const { client, inserts } = stubClient()
    await notifyAutomationOutcome(client, {
      automationId: 'a1',
      ownerUserId: 'owner1',
      automationName: 'Daily roundup',
      outcome: { ok: false, reason: 'infra_error', message: 'boom' } as AgentTurnOutcome,
    })
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({ type: 'automation_failed' })
    expect(inserts[0].preview_data).toBeUndefined()
  })

  it('rings the parked-start bell and tags the task so a later finish can see it', async () => {
    const { client, inserts } = stubClient()
    await notifyAutomationOutcome(client, {
      automationId: 'a1',
      ownerUserId: 'owner1',
      automationName: 'Daily roundup',
      outcome: {
        ok: false,
        reason: 'task_needs_attention',
        message: 'needs a person',
        taskId: 't1',
      } as AgentTurnOutcome,
    })
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({
      type: 'automation_failed',
      preview_data: { agentTaskId: 't1' },
    })
  })

  it('U6: surfaces the task failure reason in the automation_failed message (e.g. no-survivors)', async () => {
    const { client, inserts } = stubClient()
    await notifyAutomationOutcome(client, {
      automationId: 'a1',
      ownerUserId: 'owner1',
      automationName: 'Daily roundup',
      outcome: {
        ok: true,
        status: 'incomplete',
        draftProduced: false,
        failureReason: 'Could not verify any sources for the topic.',
        ...okBase,
      } as AgentTurnOutcome,
    })
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({ type: 'automation_failed', publisher_id: 'owner1' })
    expect(inserts[0].message).toContain('Could not verify any sources for the topic.')
  })

  it('does NOT notify on benign non-runs (expected/transient)', async () => {
    for (const reason of ['not_onboarded', 'concurrency_limit', 'no_instruction', 'workspace_not_found'] as const) {
      const { client, inserts } = stubClient()
      await notifyAutomationOutcome(client, {
        automationId: 'a1',
        ownerUserId: 'owner1',
        automationName: 'Daily roundup',
        outcome: { ok: false, reason, message: 'x' } as AgentTurnOutcome,
      })
      expect(inserts).toHaveLength(0)
    }
  })

  it('never throws when the notification insert fails (best-effort)', async () => {
    const { client } = stubClient({ message: 'db down' })
    await expect(
      notifyAutomationOutcome(client, {
        automationId: 'a1',
        ownerUserId: 'owner1',
        automationName: 'Daily roundup',
        outcome: { ok: true, status: 'completed', draftProduced: true, ...okBase } as AgentTurnOutcome,
      }),
    ).resolves.toBeUndefined()
  })
})
