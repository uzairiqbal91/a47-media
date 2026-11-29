// @vitest-environment node
/**
 * ENG-2006 — Ad review lessons stay in ads. The scope filter is applied once, in
 * `fetchActiveLessonRows`, and the merge path reads one scope. Without the `scope` column
 * (production before its migration) every general reader reads exactly as before, never ok:false.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/openrouter', () => ({
  callOpenRouterWithFinishReason: vi.fn(),
  HAIKU_MODEL: 'anthropic/claude-haiku-4.5',
  parseAIResponse: (raw: string) => JSON.parse(raw),
}))

import {
  adPlanLessonsFor,
  deliverWorkspaceLessons,
  fetchActiveLessonRows,
  loadActiveLessonIds,
  loadWorkspaceLessons,
} from './lessons'
import { loadOpenLessons, saveLesson } from './propose-rule'
import { lessonsInForce } from '@/lib/ads/ad-review-plan'
import type { WorkspaceLesson } from './types'

const WS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

type Row = Record<string, unknown>
const MISSING_SCOPE = { code: '42703', message: 'column workspace_learning_rules.scope does not exist' }

/**
 * A stub of `workspace_learning_rules`: answers a select with the rows matching its `eq`/`in`
 * filters. With `hasScope: false` a select that names `scope` fails as PostgREST does.
 */
function rulesTable(rows: Row[], opts: { hasScope?: boolean } = {}) {
  const hasScope = opts.hasScope ?? true
  const selects: string[] = []
  const inserts: Row[] = []
  const client = {
    from: () => {
      const filters: Array<[string, unknown, 'eq' | 'in']> = []
      let columns = ''
      const chain: Record<string, unknown> = {}
      const answer = () => {
        if (!hasScope && /\bscope\b/.test(columns)) return { data: null, error: MISSING_SCOPE }
        const matched = rows.filter((row) => filters.every(([col, val, op]) =>
          op === 'in' ? (val as unknown[]).includes(row[col]) : row[col] === val))
        const visible = hasScope ? matched : matched.map(({ scope: _s, ...rest }) => rest)
        return { data: visible, error: null }
      }
      chain.select = (cols: string) => { columns = cols; selects.push(cols); return chain }
      chain.eq = (col: string, val: unknown) => { filters.push([col, val, 'eq']); return chain }
      chain.in = (col: string, val: unknown) => { filters.push([col, val, 'in']); return chain }
      chain.order = () => chain
      chain.range = async () => answer()
      chain.maybeSingle = async () => ({ data: answer().data?.[0] ?? null, error: null })
      chain.insert = (row: Row) => {
        inserts.push(row)
        if (!hasScope && 'scope' in row) return { select: () => ({ single: async () => ({ data: null, error: MISSING_SCOPE }) }) }
        return { select: () => ({ single: async () => ({ data: { id: `new-${inserts.length}` }, error: null }) }) }
      }
      return chain
    },
  }
  return { client: client as unknown as SupabaseClient, selects, inserts }
}

const lessonRow = (n: number, scope: 'all' | 'ads', text: string, extra: Row = {}): Row => ({
  id: id(n),
  client_workspace_id: WS,
  status: 'applied',
  rule_text: text,
  failure_signature: 'rejection_feedback',
  targets: ['copy'],
  check_spec: { bans: [] },
  hit_count: 1,
  scope,
  ...extra,
})

const rows = [
  lessonRow(1, 'all', 'Keep carousel headlines under eight words.'),
  lessonRow(2, 'ads', 'Open the ad on the product, not on a face.', { targets: ['format'] }),
  lessonRow(3, 'ads', 'No emoji in ad captions.', { targets: ['caption'], check_spec: { bans: [{ field: 'caption', pattern: 'emoji' }] } }),
]

describe('the scope filter in fetchActiveLessonRows', () => {
  it('gives every general reader the general lessons only, and an ad reader the ad lessons only', async () => {
    const { client } = rulesTable(rows)
    const general = await loadWorkspaceLessons(client, WS)
    expect(general.ok && general.lessons.map((l) => l.id)).toEqual([id(1)])
    const ads = await loadWorkspaceLessons(client, WS, { scope: 'ads' })
    expect(ads.ok && ads.lessons.map((l) => l.id)).toEqual([id(2), id(3)])
    // The prompt block (chat, the automation run) and the lesson-check gates read the same set.
    const delivered = await deliverWorkspaceLessons(client, WS)
    expect(delivered.lessons.map((l) => l.id)).toEqual([id(1)])
    expect(delivered.block).not.toContain('Open the ad on the product')
    expect([...(await loadActiveLessonIds(client, WS)) ?? []]).toEqual([id(1)])
  })

  it('lists every scope for the lessons panel, so an ad lesson can still be undone', async () => {
    const { client } = rulesTable(rows)
    const any = await fetchActiveLessonRows(client, WS, 'id', 'full', 'any')
    expect(any.data.map((r) => r.id)).toEqual([id(1), id(2), id(3)])
  })

  it('without the scope column, reads every lesson as before for a general reader, and none for an ad reader — never ok:false', async () => {
    const { client, selects } = rulesTable(rows, { hasScope: false })
    const general = await loadWorkspaceLessons(client, WS)
    expect(general).toMatchObject({ ok: true })
    expect(general.ok && general.lessons.map((l) => l.id)).toEqual([id(1), id(2), id(3)])
    expect(selects.some((s) => /\bscope\b/.test(s))).toBe(true)
    const ads = await loadWorkspaceLessons(client, WS, { scope: 'ads' })
    expect(ads).toEqual({ ok: true, lessons: [] })
    const delivered = await deliverWorkspaceLessons(client, WS)
    expect(delivered.ok).toBe(true)
    expect(delivered.lessons).toHaveLength(3)
  })
})

describe('the merge path reads one scope', () => {
  it('an ad comment never merges into a carousel lesson, and is saved as an ad lesson', async () => {
    const carousel = lessonRow(1, 'all', 'Never use emoji in the caption.', {
      check_spec: { bans: [{ field: 'caption', pattern: 'emoji' }] },
      targets: ['caption'],
      evidence: [],
      rule_key: 'k1',
    })
    const { client, inserts } = rulesTable([carousel])
    const open = await loadOpenLessons(client, WS, 'ads')
    expect(open.rows).toEqual([])
    expect(open.scope).toBe('ads')
    const saved = await saveLesson(client, {
      workspaceId: WS,
      contentOutputId: null,
      reason: 'No emoji in the captions.',
      createdBy: 'staff-1',
      rejectionKey: 'ad-review:r1',
      lesson: { text: 'Never use emoji in the caption.', targets: ['caption'], bans: [{ field: 'caption', pattern: 'emoji' }], failure_signature: 'emoji' },
      open,
    })
    expect(saved).toEqual({ id: 'new-1', merged: false })
    expect(inserts[0]).toMatchObject({ scope: 'ads', rule_text: 'Never use emoji in the caption.' })

    const general = await loadOpenLessons(client, WS)
    expect(general.rows.map((r) => r.id)).toEqual([id(1)])
    expect(general.scope).toBe('all')
  })

  it('without the scope column, reads every open lesson and saves without a scope, as before', async () => {
    const { client, inserts } = rulesTable(rows, { hasScope: false })
    const open = await loadOpenLessons(client, WS, 'ads')
    expect(open.rows).toHaveLength(3)
    expect(open.scope).toBeNull()
    await saveLesson(client, {
      workspaceId: WS,
      contentOutputId: null,
      reason: 'Show the result.',
      createdBy: 'staff-1',
      rejectionKey: 'ad-review:r2',
      lesson: { text: 'Show the finished result before the call to action.', targets: ['format'], bans: [], failure_signature: 'payoff' },
      open,
    })
    expect(inserts[0]).not.toHaveProperty('scope')
  })
})

describe('adPlanLessonsFor', () => {
  const lesson = (n: number, text: string, targets: WorkspaceLesson['targets'], bans: WorkspaceLesson['bans'] = []): WorkspaceLesson => ({
    id: id(n), text, targets, bans, realPhotosOnly: false, failureSignature: 'x', hitCount: 1,
  })

  it('takes hook, caption, copy and format lessons as notes, every ban, and the ids used', () => {
    const picked = adPlanLessonsFor([
      lesson(1, 'Open on the product, not a face.', ['format']),
      lesson(2, 'Use warmer light.', ['visual']),
      lesson(3, 'No emoji.', ['visual'], [{ field: 'caption', pattern: 'emoji' }]),
    ])
    expect(picked.texts).toEqual(['Open on the product, not a face.'])
    expect(picked.ids).toEqual([id(1), id(3)])
    expect(picked.bans).toEqual([{ field: 'caption', pattern: 'emoji' }])
  })

  it('returns nothing for a brand with no ad lessons', () => {
    expect(adPlanLessonsFor([])).toEqual({ texts: [], ids: [], universalTexts: [], universalIds: [], bans: [], brandBans: [] })
  })

  it('gives the ad checker the ad lessons and bans, not the general ones (ENG-2264)', async () => {
    const { client } = rulesTable(rows)
    const inForce = await lessonsInForce(client, WS)
    expect(inForce.lessons).toEqual(['Open the ad on the product, not on a face.', 'No emoji in ad captions.'])
    expect(inForce.lessons).not.toContain('Keep carousel headlines under eight words.')
    expect(inForce.bans.length).toBe(1)
  })
})
