// @vitest-environment node
/**
 * ENG-1526 (part B) — accepting a suggestion applies it through the Voice or Rules saver, exactly as
 * the editors do; nothing else ever writes to either document.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const lens = { current: null as null | { lensId: string; versionId: string; versionNumber: number; jsonPayload: Record<string, unknown> } }
const guideline = { current: null as null | { id: string; version: number; json_payload: unknown } }
const lensSaves: Array<Record<string, unknown>> = []
const ruleSaves: Array<Record<string, unknown>> = []
const regens: Array<Record<string, unknown>> = []

vi.mock('@/lib/clients/lens-persistence', () => ({
  getCurrentLensVersion: vi.fn(async () => lens.current),
  getMasterLensMarkdown: (v: { json_payload?: { master_lens_md?: string } }) => v.json_payload?.master_lens_md ?? null,
}))
vi.mock('@/lib/clients/master-lens-saver', () => ({
  saveMasterLens: vi.fn(async (_c: unknown, p: Record<string, unknown>) => { lensSaves.push(p); return { status: 'ok', versionId: 'lv2', versionNumber: 8, masterLensMd: p.masterLensMd, isDefinitive: false } }),
}))
vi.mock('@/lib/clients/enqueue-guideline-regen', () => ({ enqueueGuidelineRegen: vi.fn(async (p: Record<string, unknown>) => { regens.push(p); return { started: true } }) }))
vi.mock('@/lib/clients/editorial-guideline-persistence', () => ({ getCurrentGuidelineVersion: vi.fn(async () => guideline.current) }))
vi.mock('@/lib/clients/editorial-guideline-saver', () => ({
  saveGuidelineInPlace: vi.fn(async (_c: unknown, p: Record<string, unknown>) => { ruleSaves.push(p); return { status: 'ok', newVersion: 4, jsonPayload: {}, droppedKeys: [] } }),
}))
vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: vi.fn(async () => ({ recorded: true, costUsd: 0.05 })) }))

import { decideSuggestion } from '../knowledge-suggestions'

type Row = Record<string, unknown>
const WS = '11111111-1111-4111-8111-111111111111'
let rows: Row[]

function fakeClient() {
  return {
    from() {
      const filters: Array<(r: Row) => boolean> = []
      let update: Row | null = null
      const run = () => {
        const hit = rows.filter((r) => filters.every((f) => f(r)))
        if (update) hit.forEach((r) => Object.assign(r, update))
        return { data: hit.map((r) => ({ ...r })), error: null }
      }
      const b: Record<string, unknown> = {
        select: () => b,
        update: (vals: Row) => { update = vals; return b },
        eq: (col: string, val: unknown) => { filters.push((r) => r[col] === val); return b },
        gte: (col: string, val: string) => { filters.push((r) => String(r[col] ?? '') >= val); return b },
        gt: (col: string, val: string) => { filters.push((r) => String(r[col] ?? '') > val); return b },
        limit: () => b,
        maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
        then: (resolve: (v: unknown) => void) => resolve(run()),
      }
      return b
    },
  } as never
}

const voiceRow = (over: Row = {}): Row => ({
  id: 's-voice', client_workspace_id: WS, target: 'voice', voice_passage: 'We lead with the technology.', field_key: null,
  proposed: 'We lead with one child and one evening of homework.', reason: 'The guide says so.', evidence_quote: 'q', evidence_item_title: 'Guide', status: 'open', created_at: 'now', ...over,
})
const rulesRow = (over: Row = {}): Row => ({
  id: 's-rules', client_workspace_id: WS, target: 'rules', voice_passage: null, field_key: 'section_15.things_we_never_do',
  proposed: ['Never start with the technology.'], reason: 'r', evidence_quote: 'q', evidence_item_title: 'Guide', status: 'open', created_at: 'now', ...over,
})
const decide = (id: string, live: boolean, extra: Record<string, unknown> = {}) =>
  decideSuggestion(fakeClient(), { workspaceId: WS, suggestionId: id, decision: 'accept', actorUserId: 'staff-1', actorName: 'Sam', live, clientName: 'T', ...extra })

beforeEach(() => {
  rows = [voiceRow(), rulesRow()]
  lensSaves.length = 0
  ruleSaves.length = 0
  regens.length = 0
  lens.current = { lensId: 'l1', versionId: 'lv1', versionNumber: 7, jsonPayload: { master_lens_md: '## Voice\n\nWe lead with the technology.\n\n## Structure\nShort.' } }
  guideline.current = { id: 'g1', version: 3, json_payload: { sections: { section_15: { fields: { 'section_15.things_we_never_do': { value: 'Never use exclamation marks.' } } } } } }
})

describe('accepting a Voice suggestion', () => {
  it('on a live client, saves a held draft (the Voice review still decides) and queues no rebuild', async () => {
    expect((await decide('s-voice', true)).status).toBe('accepted')
    expect(lensSaves[0]).toMatchObject({ lensId: 'l1', expectedVersion: 7, carryDefinitive: false, changedByUserId: 'staff-1' })
    expect(lensSaves[0].masterLensMd).toBe('## Voice\n\nWe lead with one child and one evening of homework.\n\n## Structure\nShort.')
    expect(regens).toHaveLength(0)
  })

  it('during onboarding, carries and queues the Rules rebuild, as the Voice save route does', async () => {
    await decide('s-voice', false)
    expect(lensSaves[0]).toMatchObject({ carryDefinitive: true })
    expect(regens).toEqual([expect.objectContaining({ lensId: 'l1', versionId: 'lv2', savedFromLiveWorkspace: false })])
  })

  it('a passage edited since is never written near; the card goes stale', async () => {
    lens.current!.jsonPayload = { master_lens_md: '## Voice\n\nWe lead with people now.' }
    await expect(decide('s-voice', true)).rejects.toMatchObject({ status: 409 })
    expect(lensSaves).toHaveLength(0)
    expect(rows[0].status).toBe('stale')
  })
})

describe('accepting a Rules suggestion', () => {
  it('adds the line through the Rules saver as an extractor apply, keeping what was there', async () => {
    await decide('s-rules', true)
    // A staffer's approval: recorded as an account manager's confirmation.
    expect(ruleSaves[0]).toMatchObject({ versionId: 'g1', expectedVersion: 3, editSource: 'am_inline', actor: { userId: 'staff-1', displayName: 'Sam' } })
    const value = (ruleSaves[0].jsonPayloadPatch as { sections: { section_15: { fields: Record<string, { value: string }> } } }).sections.section_15.fields['section_15.things_we_never_do'].value
    expect(value).toBe('Never use exclamation marks.\n\nNever start with the technology.')
  })

  it('accepts the staffer\'s own wording', async () => {
    await decide('s-rules', true, { edited: 'Never open with panels or watts.' })
    const value = (ruleSaves[0].jsonPayloadPatch as { sections: { section_15: { fields: Record<string, { value: string }> } } }).sections.section_15.fields['section_15.things_we_never_do'].value
    expect(value).toBe('Never use exclamation marks.\n\nNever open with panels or watts.')
  })
})

describe('the review fixes', () => {
  it('a Voice change that adds or drops a heading is refused, edited wording included', async () => {
    await expect(decide('s-voice', true, { edited: '## New section\nWe lead with one child.' })).rejects.toMatchObject({ status: 400 })
    expect(lensSaves).toHaveLength(0)
    expect(rows[0].status).toBe('open')
  })

  it('an accept retried after it wrote does not apply the change twice', async () => {
    lens.current!.jsonPayload = { master_lens_md: '## Voice\n\nWe lead with one child and one evening of homework.\n\n## Structure\nShort.' }
    await decide('s-voice', true)
    expect(lensSaves).toHaveLength(0)
    guideline.current = { id: 'g1', version: 3, json_payload: { sections: { section_15: { fields: { 'section_15.things_we_never_do': { value: 'Never use exclamation marks.\n\nNever start with the technology.' } } } } } }
    await decide('s-rules', true)
    const value = (ruleSaves[0].jsonPayloadPatch as { sections: { section_15: { fields: Record<string, { value: string }> } } }).sections.section_15.fields['section_15.things_we_never_do'].value
    expect(value).toBe('Never use exclamation marks.\n\nNever start with the technology.')
  })

  it('during onboarding, a Rules line waits while the Voice change just accepted rebuilds the Rules', async () => {
    rows[0].status = 'accepted'
    rows[0].decided_at = new Date().toISOString()
    await expect(decide('s-rules', false)).rejects.toMatchObject({ status: 409 })
    expect(ruleSaves).toHaveLength(0)
    expect(rows[1].status).toBe('open')
  })

  it('a failed accept on a card a newer check replaced goes stale, not open', async () => {
    rows.push({ ...voiceRow({ id: 'newer', created_at: 'zzz' }) })
    guideline.current = null
    await expect(decide('s-rules', true)).rejects.toMatchObject({ status: 409 })
    expect(rows[1].status).toBe('stale')
  })
})

describe('deciding', () => {
  it('a decided card cannot be accepted again', async () => {
    rows[1].status = 'dismissed'
    await expect(decide('s-rules', true)).rejects.toMatchObject({ status: 409 })
    expect(ruleSaves).toHaveLength(0)
  })

  it('a save that fails puts the card back to open', async () => {
    guideline.current = null
    await expect(decide('s-rules', true)).rejects.toMatchObject({ status: 409 })
    expect(rows[1].status).toBe('open')
  })

  it('dismissing writes nothing to either document', async () => {
    expect((await decide('s-voice', true, { decision: 'dismiss' })).status).toBe('dismissed')
    expect(lensSaves).toHaveLength(0)
    expect(ruleSaves).toHaveLength(0)
  })
})
