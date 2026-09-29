import { describe, it, expect } from 'vitest'
import { approveLearningRule, revertLearningRule } from '@/lib/learning/rule-actions'

/** Records the update and the filters it ran under; answers with `row`. */
function recordingClient(row: unknown) {
  const calls: Array<{ update: Record<string, unknown>; eq: Array<[string, unknown]> }> = []
  const client = {
    from: (table: string) => {
      expect(table).toBe('workspace_learning_rules')
      const call = { update: {} as Record<string, unknown>, eq: [] as Array<[string, unknown]> }
      calls.push(call)
      const chain: Record<string, unknown> = {}
      chain.update = (values: Record<string, unknown>) => { call.update = values; return chain }
      chain.eq = (col: string, val: unknown) => { call.eq.push([col, val]); return chain }
      chain.select = () => chain
      chain.maybeSingle = async () => ({ data: row, error: null })
      return chain
    },
  }
  return { client: client as never, calls }
}

describe('learning rule actions — the undo (ENG-892)', () => {
  it('reverts only an ACTIVE lesson of the named workspace', async () => {
    const { client, calls } = recordingClient({ id: 'rule-1' })
    const result = await revertLearningRule(client, { ruleId: 'rule-1', workspaceId: 'ws-a', actorUserId: 'owner-1' })

    expect(result).toEqual({ ok: true })
    expect(calls[0].update).toMatchObject({ status: 'reverted', resolved_by: 'owner-1' })
    expect(calls[0].eq).toEqual([['id', 'rule-1'], ['client_workspace_id', 'ws-a'], ['status', 'applied']])
  })

  it('says so when there is nothing active to undo', async () => {
    const { client } = recordingClient(null)
    await expect(
      revertLearningRule(client, { ruleId: 'rule-x', workspaceId: 'ws-a', actorUserId: 'owner-1' }),
    ).resolves.toEqual({ ok: false, error: 'Applied rule not found' })
  })

  it('activates a waiting pre-ENG-892 lesson within its workspace', async () => {
    const { client, calls } = recordingClient({ id: 'rule-2' })
    await approveLearningRule(client, { ruleId: 'rule-2', workspaceId: 'ws-a', actorUserId: 'staff-1' })
    expect(calls[0].update).toMatchObject({ status: 'applied' })
    expect(calls[0].eq).toContainEqual(['client_workspace_id', 'ws-a'])
    expect(calls[0].eq).toContainEqual(['status', 'proposed'])
  })
})
