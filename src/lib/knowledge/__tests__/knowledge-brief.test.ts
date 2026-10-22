// @vitest-environment node
/**
 * ENG-1526 — building, rebuilding and editing the knowledge brief, and confirming the facts it found,
 * over an in-memory database.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const guideline = { version: null as null | { id: string; version: number; json_payload: unknown } }
const saves: Array<Record<string, unknown>> = []
const costs: Array<Record<string, unknown>> = []

vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({
  recordOpenRouterCost: vi.fn(async (_c: unknown, row: Record<string, unknown>) => { costs.push(row); return { recorded: true, costUsd: 0.07 } }),
}))
vi.mock('@/lib/clients/editorial-guideline-persistence', () => ({
  getCurrentGuidelineVersion: vi.fn(async () => guideline.version),
}))
vi.mock('@/lib/clients/editorial-guideline-saver', () => ({
  saveGuidelineInPlace: vi.fn(async (_c: unknown, params: Record<string, unknown>) => { saves.push(params); return { status: 'ok', newVersion: 2, jsonPayload: {}, droppedKeys: [] } }),
}))

import { buildBrief, decideBriefFact, rebuildWhenSettled, saveEditedBrief } from '../knowledge-brief'
import { factKey } from '../knowledge-brief-prompt'
import { ShelfError } from '../shelf-store'

type Row = Record<string, unknown>
const WS = '11111111-1111-4111-8111-111111111111'
let tables: Record<string, Row[]>
let rpcCalls: Array<Record<string, unknown>>
let rpcStale = false
/** Runs as a save starts: stands in for something happening while the model was writing. */
let onSave: (() => void) | null = null

function fakeClient() {
  return {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === 'set_knowledge_brief_fact_status') {
        const current = tables.workspace_knowledge_briefs.find((r) => r.is_current)
        const hit = current && (current.facts as Row[]).find((f) => f.id === args.p_fact_id)
        if (!current || !hit) return { data: null, error: null }
        current.facts = (current.facts as Row[]).map((f) => (f.id === args.p_fact_id ? { ...f, status: args.p_status } : f))
        return { data: { ...hit, status: args.p_status }, error: null }
      }
      rpcCalls.push(args)
      onSave?.()
      const currentVersion = (tables.workspace_knowledge_briefs.find((r) => r.is_current)?.version_number as number | undefined) ?? 0
      if (rpcStale || (args.p_expected_version !== null && args.p_expected_version !== currentVersion)) {
        return { data: [{ id: null, version_number: currentVersion, stale: true }], error: null }
      }
      const rows = tables.workspace_knowledge_briefs
      rows.forEach((r) => { r.is_current = false })
      const version = rows.length + 1
      rows.push({ id: `v${version}`, client_workspace_id: WS, version_number: version, body_md: args.p_body_md, facts: args.p_facts, origin: args.p_origin, source_item_ids: args.p_source_item_ids, shelf_changed_at: args.p_shelf_changed_at, is_current: true, created_at: '2026-10-21T10:00:00Z' })
      return { data: [{ id: `v${version}`, version_number: version, stale: false }], error: null }
    },
    from(table: string) {
      const rows = (tables[table] ??= [])
      const filters: Array<(r: Row) => boolean> = []
      let op: 'select' | 'update' | 'upsert' = 'select'
      let payload: Row = {}
      let head = false
      const matching = () => rows.filter((r) => filters.every((f) => f(r)))
      const run = () => {
        if (op === 'update') { const hit = matching(); hit.forEach((r) => Object.assign(r, payload)); return { data: hit, error: null } }
        if (op === 'upsert') {
          const existing = rows.find((r) => r.client_workspace_id === payload.client_workspace_id)
          if (existing) Object.assign(existing, payload); else rows.push({ ...payload })
          return { data: null, error: null }
        }
        return { data: matching(), error: null }
      }
      const b: Record<string, unknown> = {
        select: (_cols?: string, opts?: { head?: boolean }) => { if (opts?.head) head = true; return b },
        update: (vals: Row) => { op = 'update'; payload = vals; return b },
        upsert: (vals: Row, opts?: { ignoreDuplicates?: boolean }) => {
          op = 'upsert'
          payload = opts?.ignoreDuplicates && rows.some((r) => r.client_workspace_id === vals.client_workspace_id) ? {} : vals
          if (Object.keys(payload).length === 0) op = 'select'
          return b
        },
        eq: (col: string, val: unknown) => { filters.push((r) => r[col] === val); return b },
        gte: (col: string, val: string) => { filters.push((r) => String(r[col] ?? '') >= val); return b },
        or: (expr: string) => {
          const before = /lt\.(.+)$/.exec(expr)?.[1]
          filters.push((r) => r.build_started_at == null || (before !== undefined && Date.parse(String(r.build_started_at)) < Date.parse(before)))
          return b
        },
        order: () => b,
        limit: () => b,
        // A copy, as a real database returns: later writes must not reach a row already read.
        maybeSingle: async () => { const r = run(); const row = (r.data as Row[] | null)?.[0]; return { data: row ? structuredClone(row) : null, error: null } },
        then: (resolve: (v: unknown) => void) => { const r = run(); resolve(head ? { count: (r.data as Row[]).length, error: null } : r) },
      }
      return b
    },
  } as never
}

const item = (over: Row = {}): Row => ({
  id: 'item-1', client_workspace_id: WS, kind: 'file', title: 'Pitch deck.pptx', is_enabled: true, created_at: '2026-10-21T09:00:00Z',
  sections: [{ label: 'slide 1', text: 'We have lit 1,000 schools since 2019. Every lantern adds two hours of evening study.' }],
  ...over,
})

const modelReply = (over: Record<string, unknown> = {}) => vi.fn(async () => ({
  content: JSON.stringify({
    brief: '## What they stand for\nLight for every rural classroom [S1].',
    passages: [{ source: 'S1', text: 'Every lantern adds two hours of evening study.' }],
    facts: [{ claim: 'Torchlight has lit 1,000 schools since 2019.', kind: 'milestone', source: 'S1', quote: 'We have lit 1,000 schools since 2019.' }],
  }),
  finishReason: 'stop',
  costUsd: 0.07,
  requestId: 'req-1',
  ...over,
}))

beforeEach(() => {
  tables = { workspace_knowledge_items: [item()], workspace_knowledge_briefs: [], workspace_knowledge_brief_state: [] }
  rpcCalls = []
  rpcStale = false
  onSave = null
  saves.length = 0
  costs.length = 0
  guideline.version = { id: 'g1', version: 5, json_payload: { sections: { section_20: { fields: { 'section_20.milestones': { value: [] } } } } } }
})

describe('buildBrief', () => {
  it('writes a version from what is switched on, charges the workspace, and frees the slot', async () => {
    tables.workspace_knowledge_items.push(item({ id: 'item-off', is_enabled: false, title: 'Old deck' }))
    const callModel = modelReply()
    const outcome = await buildBrief(fakeClient(), { workspaceId: WS, actorUserId: 'u1', clientName: 'Torchlight' }, { callModel: callModel as never })
    expect(outcome).toMatchObject({ status: 'built', versionNumber: 1, facts: 1 })
    expect((callModel.mock.calls[0] as unknown[])[1]).not.toContain('Old deck')
    expect(costs).toEqual([expect.objectContaining({ workspaceId: WS, actorUserId: 'u1', operation: 'knowledge_brief' })])
    expect(rpcCalls[0]).toMatchObject({ p_origin: 'generated', p_source_item_ids: ['item-1'] })
    expect(String(rpcCalls[0].p_body_md)).toContain('> Every lantern adds two hours of evening study.')
    expect(tables.workspace_knowledge_brief_state[0]).toMatchObject({ build_started_at: null, build_error: null })
  })

  it('does not start while another build holds the slot', async () => {
    tables.workspace_knowledge_brief_state = [{ client_workspace_id: WS, build_started_at: new Date().toISOString() }]
    const callModel = modelReply()
    expect(await buildBrief(fakeClient(), { workspaceId: WS, actorUserId: 'u1', clientName: 'T' }, { callModel: callModel as never })).toEqual({ status: 'busy' })
    expect(callModel).not.toHaveBeenCalled()
  })

  it('a cut-off reply is recorded as a failure the panel can show, and no version is written', async () => {
    const outcome = await buildBrief(fakeClient(), { workspaceId: WS, actorUserId: 'u1', clientName: 'T' }, { callModel: modelReply({ finishReason: 'length' }) as never })
    expect(outcome.status).toBe('failed')
    expect(rpcCalls).toHaveLength(0)
    expect(costs).toHaveLength(1)
    expect(tables.workspace_knowledge_brief_state[0].build_error).toMatch(/cut off/)
  })

  it('an empty shelf writes an empty version without a model call', async () => {
    tables.workspace_knowledge_items = []
    const callModel = modelReply()
    expect(await buildBrief(fakeClient(), { workspaceId: WS, actorUserId: null, clientName: 'T' }, { callModel: callModel as never })).toMatchObject({ status: 'built' })
    expect(callModel).not.toHaveBeenCalled()
    expect(rpcCalls[0]).toMatchObject({ p_body_md: '', p_facts: [] })
  })
})

describe('buildBrief — changes during a build, and edits saved during one', () => {
  it('a change that lands while the model is writing is built too, before the slot is freed', async () => {
    tables.workspace_knowledge_brief_state = [{ client_workspace_id: WS, shelf_changed_at: '2026-10-21T10:00:00Z' }]
    let rounds = 0
    onSave = () => {
      rounds++
      // The first save happens after someone added a note mid-build.
      if (rounds === 1) tables.workspace_knowledge_brief_state[0].shelf_changed_at = '2026-10-21T10:01:00Z'
    }
    const callModel = modelReply()
    const outcome = await buildBrief(fakeClient(), { workspaceId: WS, actorUserId: 'u1', clientName: 'T' }, { callModel: callModel as never })
    expect(outcome).toMatchObject({ status: 'built', versionNumber: 2 })
    expect(callModel).toHaveBeenCalledTimes(2)
    expect(tables.workspace_knowledge_briefs.find((r) => r.is_current)?.shelf_changed_at).toBe('2026-10-21T10:01:00Z')
  })

  it('a person\'s edit saved while an automatic build ran is never replaced by it', async () => {
    onSave = () => {
      if (tables.workspace_knowledge_briefs.length === 0) {
        tables.workspace_knowledge_briefs.push({ id: 'mine', client_workspace_id: WS, version_number: 1, origin: 'edited', is_current: true, body_md: 'my words', facts: [] })
      }
    }
    expect(await buildBrief(fakeClient(), { workspaceId: WS, actorUserId: 'u1', clientName: 'T' }, { callModel: modelReply() as never })).toEqual({ status: 'kept_edit' })
    expect(tables.workspace_knowledge_briefs).toEqual([expect.objectContaining({ id: 'mine', is_current: true })])
  })

  it('a person pressing Rebuild may replace an edit; it stays in the history', async () => {
    tables.workspace_knowledge_briefs = [{ id: 'mine', client_workspace_id: WS, version_number: 1, origin: 'edited', is_current: true, body_md: 'my words', facts: [] }]
    expect(await buildBrief(fakeClient(), { workspaceId: WS, actorUserId: 'u1', clientName: 'T', manual: true }, { callModel: modelReply() as never })).toMatchObject({ status: 'built', versionNumber: 2 })
    expect(tables.workspace_knowledge_briefs).toHaveLength(2)
  })
})

describe('buildBrief — the time budget and decisions made mid-build', () => {
  it('does not start a follow-up round it has no time to finish, and says a change is left over', async () => {
    tables.workspace_knowledge_brief_state = [{ client_workspace_id: WS, shelf_changed_at: '2026-10-21T10:00:00Z' }]
    onSave = () => { tables.workspace_knowledge_brief_state[0].shelf_changed_at = '2026-10-21T10:05:00Z' }
    const callModel = modelReply()
    const outcome = await buildBrief(fakeClient(), { workspaceId: WS, actorUserId: 'u1', clientName: 'T' }, { callModel: callModel as never, deadline: Date.now() + 60_000 })
    expect(outcome.status).toBe('built')
    expect(callModel).toHaveBeenCalledTimes(1)
    expect(tables.workspace_knowledge_brief_state[0]).toMatchObject({ build_started_at: null, build_error: expect.stringMatching(/Press Rebuild/) })
  })

  it('a fact dismissed while the model was writing stays dismissed on the new version', async () => {
    const claim = 'Torchlight has lit 1,000 schools since 2019.'
    tables.workspace_knowledge_briefs = [{ id: 'v1', client_workspace_id: WS, version_number: 1, origin: 'generated', is_current: true, body_md: 'x', facts: [{ id: factKey(claim), claim, kind: 'milestone', itemId: 'item-1', itemTitle: 'd', quote: 'q', status: 'open' }] }]
    // Dismissed on v1 after the round read it, before it saved.
    onSave = () => { (tables.workspace_knowledge_briefs[0].facts as Row[])[0].status = 'dismissed' }
    await buildBrief(fakeClient(), { workspaceId: WS, actorUserId: 'u1', clientName: 'T' }, { callModel: modelReply() as never })
    const current = tables.workspace_knowledge_briefs.find((r) => r.is_current)!
    expect(current.version_number).toBe(2)
    expect((current.facts as Row[])[0].status).toBe('dismissed')
  })
})

describe('rebuildWhenSettled', () => {
  const sleep = async () => undefined
  it('leaves the work to a newer change', async () => {
    tables.workspace_knowledge_brief_state = [{ client_workspace_id: WS, shelf_changed_at: '2026-10-21T10:00:05Z' }]
    const callModel = modelReply()
    expect(await rebuildWhenSettled(fakeClient(), { workspaceId: WS, actorUserId: 'u1', clientName: 'T', changedAt: '2026-10-21T10:00:00Z' }, { sleep, callModel: callModel as never })).toEqual({ status: 'superseded' })
    expect(callModel).not.toHaveBeenCalled()
  })

  it('stops after the hour\'s automatic rebuilds and says so', async () => {
    tables.workspace_knowledge_brief_state = [{ client_workspace_id: WS, shelf_changed_at: '2026-10-21T10:00:00Z' }]
    const recent = new Date().toISOString()
    // Counted from the cost ledger: every paid call, used or not.
    tables.workspace_cost_ledger = Array.from({ length: 15 }, (_, n) => ({ id: `c${n}`, client_workspace_id: WS, operation: 'knowledge_brief', created_at: recent }))
    const callModel = modelReply()
    expect(await rebuildWhenSettled(fakeClient(), { workspaceId: WS, actorUserId: 'u1', clientName: 'T', changedAt: '2026-10-21T10:00:00Z' }, { sleep, callModel: callModel as never })).toEqual({ status: 'capped' })
    expect(callModel).not.toHaveBeenCalled()
    expect(tables.workspace_knowledge_brief_state[0].build_error).toMatch(/15 times/)
  })

  it('never replaces a person\'s edit on its own', async () => {
    tables.workspace_knowledge_brief_state = [{ client_workspace_id: WS, shelf_changed_at: '2026-10-21T10:00:00Z' }]
    tables.workspace_knowledge_briefs = [{ id: 'v1', client_workspace_id: WS, version_number: 1, origin: 'edited', is_current: true, body_md: 'mine', facts: [] }]
    expect(await rebuildWhenSettled(fakeClient(), { workspaceId: WS, actorUserId: 'u1', clientName: 'T', changedAt: '2026-10-21T10:00:00Z' }, { sleep, callModel: modelReply() as never })).toEqual({ status: 'kept_edit' })
  })
})

describe('saveEditedBrief', () => {
  it('refuses a save over a version that moved on', async () => {
    rpcStale = true
    await expect(saveEditedBrief(fakeClient(), { workspaceId: WS, actorUserId: 'u1', bodyMd: 'new words', basedOnVersion: 2 })).rejects.toMatchObject({ status: 409 })
  })
})

describe('decideBriefFact', () => {
  const claim = 'Torchlight has lit 1,000 schools since 2019.'
  beforeEach(() => {
    tables.workspace_knowledge_briefs = [{
      id: 'v1', client_workspace_id: WS, version_number: 1, origin: 'generated', is_current: true, body_md: 'x',
      facts: [{ id: factKey(claim), claim, kind: 'milestone', itemId: 'item-1', itemTitle: 'Pitch deck.pptx', quote: 'q', status: 'open' }],
    }]
  })

  it('only staff may add a fact to Confirmed facts', async () => {
    await expect(decideBriefFact(fakeClient(), { workspaceId: WS, factId: factKey(claim), decision: 'confirm', actor: { userId: 'owner', displayName: 'O', isStaff: false } })).rejects.toBeInstanceOf(ShelfError)
    expect(saves).toHaveLength(0)
  })

  it('staff confirm writes a confirmed fact into the Rules document, stamped by the saver', async () => {
    const fact = await decideBriefFact(fakeClient(), { workspaceId: WS, factId: factKey(claim), decision: 'confirm', actor: { userId: 'staff-1', displayName: 'Sam', isStaff: true } })
    expect(fact.status).toBe('added')
    expect(saves[0]).toMatchObject({ versionId: 'g1', expectedVersion: 5, editSource: 'am_inline', actor: { userId: 'staff-1', displayName: 'Sam' } })
    const written = (saves[0].jsonPayloadPatch as { sections: { section_20: { fields: Record<string, { value: Row[] }> } } }).sections.section_20.fields['section_20.milestones'].value
    expect(written).toEqual([{ id: `shelf-${factKey(claim)}`, value: claim, sourceUrl: `/w/${WS}/brand?screen=knowledge`, marker: 'confirmed by AM' }])
    expect((tables.workspace_knowledge_briefs[0].facts as Row[])[0].status).toBe('added')
  })

  it('anyone on the shelf may dismiss one', async () => {
    const fact = await decideBriefFact(fakeClient(), { workspaceId: WS, factId: factKey(claim), decision: 'dismiss', actor: { userId: 'owner', displayName: null, isStaff: false } })
    expect(fact.status).toBe('dismissed')
  })
})
