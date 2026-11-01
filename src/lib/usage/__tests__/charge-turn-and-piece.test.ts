import { beforeEach, describe, expect, it, vi } from 'vitest'

import { BillingFakeDb, seedWorkspace } from './billing-fake-db'
import { chargeAgentTurn, sumTurnModelCostUsd } from '@/lib/usage/charge-agent-turn'
import {
  chargeFinishedPiece,
  chargePieceFoldingResearch,
  chargeStandaloneResearch,
  pieceModality,
  pieceUsageCents,
  returnResearchUsedByPiece,
} from '@/lib/usage/charge-piece'
import { recordStaffConfirmedTurn } from '@/lib/usage/workspace-billing'

const noWait = { wait: async () => {} }

function fund(db: BillingFakeDb, cents = 5000) {
  db.rows('credits').push({ publisher_id: 'client-1', balance: cents })
  db.left['client-1'] = cents
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('a chat turn is charged its exact model cost × 2.25, once', () => {
  function seedTurn(db: BillingFakeDb) {
    db.rows('ai_call_usage').push(
      { task_id: 'task-1', tag: 'agent.chat', run_id: null, cost_usd: 0.07 },
      { task_id: 'task-1', tag: 'agent.chat', run_id: null, cost_usd: '0.03' },
      { task_id: 'task-1', tag: 'agent.chat', run_id: null, cost_usd: null },
      // A piece's own calls carry its run id and are charged at the piece price instead.
      { task_id: 'task-1', tag: 'pipeline.writer', run_id: 'run-1', cost_usd: 0.4 },
      { task_id: 'task-2', tag: 'agent.chat', run_id: null, cost_usd: 1 },
      // ENG-1609 — a tool's own calls carry the turn's task from the cost scope; the tool is charged
      // at its own price, so they are never summed into the turn (even under an `agent.` tag).
      { task_id: 'task-1', tag: 'agent.scan-trending', run_id: null, cost_usd: 0.5 },
      { task_id: 'task-1', tag: 'agent.scan-trending.social', run_id: null, cost_usd: 0.5 },
      { task_id: 'task-1', tag: 'chat.read-image', run_id: null, cost_usd: 0.5 },
    )
  }

  it('sums only this turn’s model-loop calls', async () => {
    const db = new BillingFakeDb()
    seedTurn(db)
    expect(await sumTurnModelCostUsd(db as never, 'task-1')).toBeCloseTo(0.1)
  })

  it('charges ceil(cost × 225) cents to the client account, and a retried step charges nothing more', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    fund(db)
    seedTurn(db)
    const input = { taskId: 'task-1', workspaceId: 'ws-1', actorUserId: 'staff-actor', triggerType: 'chat', executionProfile: 'workspace' }

    const first = await chargeAgentTurn(db as never, input, noWait)
    const retry = await chargeAgentTurn(db as never, input, noWait)

    expect(first).toMatchObject({ status: 'ok', paidBy: 'client', chargedTo: 'client-1', cents: 23 })
    expect(retry).toMatchObject({ status: 'ok', alreadyCharged: true })
    expect(db.deducts).toHaveLength(1)
    expect(db.deducts[0]).toMatchObject({ publisherId: 'client-1', amount: 23, description: 'Mission Control message' })
    expect(db.rows('workspace_usage_events')[0]).toMatchObject({ kind: 'chat_turn', dedupe_key: 'turn:task-1', cost_usd: expect.closeTo(0.1, 5) })
  })

  it('a scheduled run is charged the same way, as an automation run', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    fund(db)
    seedTurn(db)
    await chargeAgentTurn(db as never, { taskId: 'task-1', workspaceId: 'ws-1', actorUserId: 'staff-owner', triggerType: 'automation', executionProfile: 'workspace' }, noWait)
    expect(db.rows('workspace_usage_events')[0]).toMatchObject({ kind: 'automation_run' })
    expect(db.deducts[0].description).toBe('Scheduled agent run')
  })

  it('a turn staff chose to run on A47 is not charged to the client', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    fund(db)
    seedTurn(db)
    await recordStaffConfirmedTurn(db as never, { workspaceId: 'ws-1', taskId: 'task-1', actorUserId: 'staff-actor', billingPublisherId: 'client-1' })

    const charge = await chargeAgentTurn(db as never, { taskId: 'task-1', workspaceId: 'ws-1', actorUserId: 'staff-actor', triggerType: 'chat', executionProfile: 'workspace' }, noWait)

    expect(charge).toMatchObject({ status: 'ok', paidBy: 'a47', a47Reason: 'staff_confirmed' })
    expect(db.left['client-1']).toBe(5000)
  })

  it('a preview turn is never charged', async () => {
    const db = new BillingFakeDb()
    const charge = await chargeAgentTurn(db as never, { taskId: 't', workspaceId: 'ws', actorUserId: 'u', triggerType: 'chat', executionProfile: 'mission_control_preview' }, noWait)
    expect(charge).toEqual({ status: 'skipped', reason: 'preview' })
  })
})

describe('pieces are charged at the price list', () => {
  it('prices each format', () => {
    expect(pieceUsageCents({ modality: 'text' })).toBe(54)
    expect(pieceUsageCents({ modality: 'image' })).toBe(68)
    expect(pieceUsageCents({ modality: 'carousel', slides: 5 })).toBe(65 + 5 * 23)
    // 55 + 2,000 characters of voiceover at 2.1¢ per 1,000 × 2.25 = 55 + 10.
    expect(pieceUsageCents({ modality: 'audio', voiceoverCharacters: 2000 })).toBe(55 + 10)
    expect(pieceModality('graphic')).toBe('image')
    expect(pieceModality('')).toBe('text')
  })

  it('charges a finished carousel once per run, to the client account', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    fund(db)
    const input = { workspaceId: 'ws-1', actorUserId: 'staff-actor', runId: 'run-1', contentOutputId: 'co-1', modality: 'carousel' as const, slides: 5 }

    await chargeFinishedPiece(db as never, input)
    await chargeFinishedPiece(db as never, input)

    expect(db.deducts).toEqual([expect.objectContaining({ publisherId: 'client-1', amount: 180 })])
  })

  it('an audio piece adds the voiceover the vendor ledger recorded', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    fund(db)
    db.rows('workspace_cost_ledger').push(
      { run_id: 'run-a', provider: 'dashscope', units: { characters: 1000 } },
      { run_id: 'run-a', provider: 'dashscope', units: { characters: 1000 } },
      // Another vendor's row on the same run (a picture, a search) is never voiceover.
      { run_id: 'run-a', provider: 'tavily', units: { characters: 5000 } },
    )
    await chargeFinishedPiece(db as never, { workspaceId: 'ws-1', actorUserId: 'staff-actor', runId: 'run-a', contentOutputId: 'co-a', modality: 'audio' })
    expect(db.deducts[0].amount).toBe(55 + 10)
  })

  it('ENG-1618 — an ILMU-voiced audio piece is charged its voiceover like a DashScope one', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    fund(db)
    db.rows('workspace_cost_ledger').push(
      { run_id: 'run-a', provider: 'ilmu', units: { characters: 1000 } },
      { run_id: 'run-a', provider: 'ilmu', units: { characters: 1000 } },
    )
    await chargeFinishedPiece(db as never, { workspaceId: 'ws-1', actorUserId: 'staff-actor', runId: 'run-a', contentOutputId: 'co-a', modality: 'audio' })
    expect(db.deducts[0].amount).toBe(55 + 10)
  })

  it('research asked for on its own stays charged; research a piece was made from is given back', async () => {
    const db = new BillingFakeDb()
    seedWorkspace(db)
    fund(db)
    await chargeStandaloneResearch(db as never, { workspaceId: 'ws-1', actorUserId: 'staff-actor', articleId: 'news-1' })
    await chargeStandaloneResearch(db as never, { workspaceId: 'ws-1', actorUserId: 'staff-actor', articleId: 'news-2' })
    expect(db.left['client-1']).toBe(5000 - 46)

    db.rows('runs').push({ id: 'run-1', news_id: 'news-1' })
    await returnResearchUsedByPiece(db as never, { workspaceId: 'ws-1', runId: 'run-1' })

    expect(db.refunds).toEqual([expect.objectContaining({ fn: 'refund_usage_difference', args: expect.objectContaining({ p_publisher_id: 'client-1', p_amount: 23 }) })])
    expect(db.left['client-1']).toBe(5000 - 23)
  })

  it('the research is given back only when the CLIENT paid for the piece', async () => {
    // Client pays: piece charged, research returned.
    const paid = new BillingFakeDb()
    seedWorkspace(paid)
    fund(paid)
    await chargeStandaloneResearch(paid as never, { workspaceId: 'ws-1', actorUserId: 'staff-actor', articleId: 'news-1' })
    paid.rows('runs').push({ id: 'run-1', news_id: 'news-1' })
    await chargePieceFoldingResearch(paid as never, { workspaceId: 'ws-1', actorUserId: 'staff-actor', runId: 'run-1', contentOutputId: 'co-1', modality: 'text' })
    expect(paid.refunds.filter((r) => r.fn === 'refund_usage_difference')).toHaveLength(1)

    // The client ran out before the piece finished: A47 paid for the piece, so the research stands.
    const short = new BillingFakeDb()
    seedWorkspace(short)
    fund(short, 30)
    await chargeStandaloneResearch(short as never, { workspaceId: 'ws-1', actorUserId: 'staff-actor', articleId: 'news-1' })
    short.rows('runs').push({ id: 'run-1', news_id: 'news-1' })
    const piece = await chargePieceFoldingResearch(short as never, { workspaceId: 'ws-1', actorUserId: 'staff-actor', runId: 'run-1', contentOutputId: 'co-1', modality: 'text' })
    expect(piece).toMatchObject({ status: 'ok', paidBy: 'a47', a47Reason: 'client_out_of_usage' })
    expect(short.refunds).toHaveLength(0)
  })
})
