// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ brandName: vi.fn() }))
vi.mock('@/lib/ads/ad-review-brand', () => ({ loadAdReviewBrand: mocks.brandName }))

import { planAd, type AdPlan } from '@/lib/ads/plan-ad'
import { lessonsInForce } from '@/lib/ads/ad-review-plan'
import {
  adPlanLessonsFor,
  adVisualLessonsFor,
  loadAdLessons,
  loadUniversalAdLessons,
  mergeAdLessons,
  UNIVERSAL_AD_LESSON_CAP,
} from '@/lib/learning/lessons'
import type { WorkspaceLesson } from '@/lib/learning/types'
import {
  PLAN_AD_EXAMPLES_NOTE,
  PLAN_AD_LESSONS_NOTE,
  PLAN_AD_UNIVERSAL_NOTE,
  planWithAdLessons,
} from '@/lib/mcp/plan-ad-lessons'
import {
  approveUniversalLesson,
  canApproveUniversalLessons,
  closeUniversalLesson,
  namesIn,
  proposeUniversalLesson,
  rewriteNeutrally,
} from '../universal-ad-lessons'

const ANDRE = { id: 'andre-id', email: 'andre@a47.ae', email_confirmed_at: '2026-01-01T00:00:00Z' }
const KEN = { id: 'ken-id', email: 'ken@a47.ae', email_confirmed_at: '2026-01-01T00:00:00Z' }

const lesson = (id: string, text: string, targets: WorkspaceLesson['targets'], bans: WorkspaceLesson['bans'] = [], universal = false): WorkspaceLesson => ({
  id, text, targets, bans, realPhotosOnly: false, failureSignature: 'x', hitCount: 1, ...(universal ? { universal: true as const } : {}),
})
const NO_EMOJI = [{ field: 'caption' as const, pattern: 'emoji' as const }]

/**
 * A fake Supabase client over in-memory tables. Filters: eq, in. Updates apply to the matching rows
 * and return them. Inserts append. Every call is recorded.
 */
function fakeDb(tables: Record<string, Array<Record<string, unknown>>>) {
  const calls: Array<{ table: string; op: string; eq: Array<[string, unknown]>; values?: unknown }> = []
  const client = {
    from(table: string) {
      const call: { table: string; op: string; eq: Array<[string, unknown]>; values?: unknown } = { table, op: 'select', eq: [] }
      calls.push(call)
      const rows = () => (tables[table] ??= [])
      const match = () => rows().filter((row) => call.eq.every(([key, value]) => row[key] === value))
      const run = (single: boolean) => {
        if (!(table in tables)) return { data: null, error: { code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache` } }
        if (call.op === 'insert') {
          const row = { id: `new-${rows().length + 1}`, ...(call.values as object) }
          if (rows().some((r) => r.source_review_id && r.source_review_id === (row as Record<string, unknown>).source_review_id)) {
            return { data: null, error: { code: '23505', message: 'duplicate' } }
          }
          rows().push(row)
          return { data: row, error: null }
        }
        if (call.op === 'update') {
          const hit = match()
          for (const row of hit) Object.assign(row, call.values)
          return { data: single ? (hit[0] ?? null) : hit, error: null }
        }
        const hit = match()
        return { data: single ? (hit[0] ?? null) : hit, error: null }
      }
      const builder: Record<string, unknown> = {
        select: () => builder,
        insert: (values: unknown) => { call.op = 'insert'; call.values = values; return builder },
        update: (values: unknown) => { call.op = 'update'; call.values = values; return builder },
        eq: (key: string, value: unknown) => { call.eq.push([key, value]); return builder },
        in: () => builder,
        order: () => builder,
        limit: () => builder,
        range: () => builder,
        gte: () => builder,
        lte: () => builder,
        maybeSingle: () => Promise.resolve(run(true)),
        single: () => Promise.resolve(run(true)),
        then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(run(false)).then(resolve, reject),
      }
      return builder
    },
  }
  return { client: client as unknown as SupabaseClient, calls, tables }
}

function videoPlan(hook = 'Cold brew that hits different ☕'): AdPlan {
  const result = planAd({ template: 'motion', product: 'Cold brew can', offer: 'Free shipping', cta: 'Grab yours 🔥', hook })
  if (!result.ok || result.plan.medium !== 'video') throw new Error('expected a video plan')
  return result.plan
}

beforeEach(() => {
  mocks.brandName.mockReset()
  mocks.brandName.mockResolvedValue({ name: 'Ember Roast Coffee' })
})

describe('the approver rule', () => {
  it('only Andre’s confirmed accounts approve, never another staff member or an unconfirmed copy', () => {
    expect(canApproveUniversalLessons(ANDRE)).toBe(true)
    expect(canApproveUniversalLessons({ ...ANDRE, email: ' AndreTeow01@gmail.com ' })).toBe(true)
    expect(canApproveUniversalLessons(KEN)).toBe(false)
    expect(canApproveUniversalLessons({ ...ANDRE, email_confirmed_at: null })).toBe(false)
    expect(canApproveUniversalLessons(null)).toBe(false)
  })

  const pending = () => ({
    ad_universal_lessons: [{
      id: 'u-1', rule_text: 'Open on the product in the first second.', targets: ['format'], check_spec: { bans: [] },
      status: 'pending', proposed_by: 'andre-id', approved_by: null, approved_at: null, closed_by: null, closed_at: null,
      source_review_id: 'rev-1', created_at: '2026-11-29T00:00:00Z', updated_at: '2026-11-29T00:00:00Z',
    }],
    ad_reviews: [{ id: 'rev-1', client_workspace_id: 'ws-ember', ad_test_video_id: 'v-1' }],
    client_workspaces: [{ id: 'ws-ember', name: 'Ember Roast' }],
    ad_test_videos: [{ id: 'v-1', client_workspace_id: 'ws-ember', plan: { brief: { product: 'Midnight Cold Brew' } } }],
  })

  it('refuses another staff member before reading anything', async () => {
    const db = fakeDb(pending())
    expect(await approveUniversalLesson(db.client, { id: 'u-1', text: 'Open on the product.', approver: KEN })).toEqual({ ok: false, error: 'Only Andre can approve or edit a universal lesson.' })
    expect(db.calls).toEqual([])
    expect(db.tables.ad_universal_lessons[0].status).toBe('pending')
  })

  it('Andre approves his own proposal, as himself, with bans read from the saved text', async () => {
    const db = fakeDb(pending())
    const result = await approveUniversalLesson(db.client, { id: 'u-1', text: 'Open on the product in the first second. No emoji in captions.', approver: ANDRE }, () => new Date('2026-11-30T00:00:00Z'))
    expect(result).toEqual({ ok: true })
    expect(db.tables.ad_universal_lessons[0]).toMatchObject({
      status: 'approved', approved_by: 'andre-id', approved_at: '2026-11-30T00:00:00.000Z',
      check_spec: { bans: [{ field: 'caption', pattern: 'emoji' }] },
    })
  })

  it('refuses to approve text that still names the brand or product it came from', async () => {
    for (const text of ['Ember-style pours: open on the product.', 'Show the Midnight Cold Brew can first.', 'Like ember roast coffee, open on the product.']) {
      const db = fakeDb(pending())
      const result = await approveUniversalLesson(db.client, { id: 'u-1', text, approver: ANDRE })
      expect(result.ok).toBe(false)
      expect(db.tables.ad_universal_lessons[0].status).toBe('pending')
    }
  })

  it('an edit that changes the words reads its targets again; a stale page never overwrites a newer change', async () => {
    const db = fakeDb(pending())
    const row = db.tables.ad_universal_lessons[0]
    await approveUniversalLesson(db.client, { id: 'u-1', text: 'Use a plain background behind the product.', approver: ANDRE })
    expect(row.targets).toEqual(['visual'])
    const seen = String(row.updated_at)
    row.updated_at = '2026-12-01T00:00:00Z' // someone changed it since the page was loaded
    expect(await closeUniversalLesson(db.client, { id: 'u-1', by: 'ken-id', from: 'approved', seenAt: seen })).toEqual({ ok: false, error: 'This lesson changed in the meantime. Reload the page.' })
    expect(await approveUniversalLesson(db.client, { id: 'u-1', text: 'Old words.', seenAt: seen, approver: ANDRE })).toEqual({ ok: false, error: 'This lesson changed in the meantime. Reload the page.' })
    expect(row.status).toBe('approved')
  })

  it('an approved lesson can be edited by Andre and undone by any staff member; a changed row is never overwritten', async () => {
    const db = fakeDb(pending())
    await approveUniversalLesson(db.client, { id: 'u-1', text: 'Open on the product.', approver: ANDRE })
    const row = db.tables.ad_universal_lessons[0]
    expect(await approveUniversalLesson(db.client, { id: 'u-1', text: 'Open on the product within one second.', approver: ANDRE })).toEqual({ ok: true })
    expect(row.rule_text).toBe('Open on the product within one second.')
    expect(await closeUniversalLesson(db.client, { id: 'u-1', by: 'ken-id', from: 'approved' })).toEqual({ ok: true })
    expect(row).toMatchObject({ status: 'reverted', closed_by: 'ken-id' })
    expect((await closeUniversalLesson(db.client, { id: 'u-1', by: 'ken-id', from: 'approved' })).ok).toBe(false)
    expect((await approveUniversalLesson(db.client, { id: 'u-1', text: 'Open on the product.', approver: ANDRE })).ok).toBe(false)
  })
})

describe('no client text crosses brands', () => {
  it('namesIn finds a brand or product name, whole or by its words, in any case', () => {
    expect(namesIn('Open like ember roast does', ['Ember Roast'])).toEqual(['Ember Roast'])
    expect(namesIn('Ember-style pours first', ['Ember Roast'])).toEqual(['Ember'])
    // A product's plain words in lower case are not names: "Hydrating Face Serum" never blocks a talking face.
    expect(namesIn('Never open on a talking face with no caption.', ['Hydrating Face Serum'])).toEqual([])
    expect(namesIn('Open on the product.', ['Ember Roast', 'Midnight Cold Brew'])).toEqual([])
    // A short word inside another word never counts.
    expect(namesIn('Remembering the brand', ['Ember Roast'])).toEqual([])
  })

  const names = ['Ember Roast', 'Midnight Cold Brew']

  it('the rewrite is refused when it still names the brand or product, and when the model says it is not general', async () => {
    const named = vi.fn(async () => JSON.stringify({ lesson: 'Open on the Midnight can, not a face.', targets: ['format'], general: true }))
    expect(await rewriteNeutrally('Open on the Midnight Cold Brew can, not Sara’s face', names, named)).toBeNull()
    const notGeneral = vi.fn(async () => JSON.stringify({ lesson: '', general: false }))
    expect(await rewriteNeutrally('The Ember label is wrong', names, notGeneral)).toBeNull()
    const cutOff = vi.fn(async () => null)
    expect(await rewriteNeutrally('x', names, cutOff)).toBeNull()
    const neutral = vi.fn(async () => JSON.stringify({ lesson: 'Open on the product, not a face.', targets: ['format'], general: true }))
    expect(await rewriteNeutrally('Open on the Midnight Cold Brew can, not a face', names, neutral)).toEqual({ text: 'Open on the product, not a face.', targets: ['format'] })
    // The model is told the names to remove.
    expect(String((neutral.mock.calls[0] as unknown[])[1])).toContain('Names to remove: Ember Roast, Midnight Cold Brew')
  })

  it('a proposal saves only the neutral rewrite, pending, never the comment', async () => {
    const db = fakeDb({
      ad_universal_lessons: [],
      ad_reviews: [{ id: 'rev-1', client_workspace_id: 'ws-ember', ad_test_video_id: 'v-1' }],
      client_workspaces: [{ id: 'ws-ember', name: 'Ember Roast' }],
      ad_test_videos: [{ id: 'v-1', client_workspace_id: 'ws-ember', plan: { brief: { product: 'Midnight Cold Brew' } } }],
    })
    const complete = vi.fn(async () => JSON.stringify({ lesson: 'Never open on a talking head with no caption.', targets: ['format', 'caption'], general: true }))
    const out = await proposeUniversalLesson(db.client, { reviewId: 'rev-1', proposedBy: 'ken-id', comment: 'Ember Roast opened on Sara talking with no caption' }, complete)
    expect(out).toEqual({ proposed: 'new-1' })
    const [row] = db.tables.ad_universal_lessons
    expect(row).toMatchObject({ rule_text: 'Never open on a talking head with no caption.', status: 'pending', proposed_by: 'ken-id', source_review_id: 'rev-1' })
    expect(JSON.stringify(row)).not.toMatch(/Ember|Sara|Midnight/)
    // One proposal per review.
    expect(await proposeUniversalLesson(db.client, { reviewId: 'rev-1', proposedBy: 'ken-id', comment: 'again' }, complete)).toEqual({ skipped: 'already proposed from this review' })
    // A rewrite that keeps a name saves nothing.
    const leaky = vi.fn(async () => JSON.stringify({ lesson: 'Open on the Ember bag.', targets: ['format'], general: true }))
    const db2 = fakeDb({ ...db.tables, ad_universal_lessons: [] })
    expect('skipped' in await proposeUniversalLesson(db2.client, { reviewId: 'rev-1', proposedBy: 'ken-id', comment: 'Open on the Ember bag' }, leaky)).toBe(true)
    expect(db2.tables.ad_universal_lessons).toEqual([])
  })

  it('brand A’s own lessons never reach brand B: only universal rows are shared', async () => {
    const db = fakeDb({
      ad_universal_lessons: [{ id: 'u-1', rule_text: 'Open on the product in the first second.', targets: ['format'], check_spec: { bans: [] }, status: 'approved', approved_at: '2026-11-29T00:00:00Z' }],
      workspace_learning_rules: [
        { id: 'a-1', client_workspace_id: 'ws-a', status: 'applied', scope: 'ads', rule_text: 'Show the Ember Roast bag on the counter.', targets: ['format'], check_spec: { bans: [] }, hit_count: 1 },
        { id: 'b-1', client_workspace_id: 'ws-b', status: 'applied', scope: 'ads', rule_text: 'Use the Stride running track.', targets: ['format'], check_spec: { bans: [] }, hit_count: 1 },
      ],
    })
    const b = await loadAdLessons(db.client, 'ws-b')
    expect(b.ok && b.lessons.map((l) => l.id)).toEqual(['u-1', 'b-1'])
    expect(JSON.stringify(b)).not.toMatch(/Ember/)
  })
})

describe('precedence: universal, then the brand’s own, then good examples; the brand wins a clash', () => {
  const universal = [
    lesson('u-emoji', 'No emoji in captions.', ['caption'], NO_EMOJI, true),
    lesson('u-face', 'Never open on a talking head with no caption.', ['format'], [], true),
  ]

  it('orders universal first, then the brand’s own', () => {
    const brand = [lesson('b-1', 'Show the pour in slow motion.', ['format'])]
    expect(mergeAdLessons(universal, brand).map((l) => l.id)).toEqual(['u-emoji', 'u-face', 'b-1'])
  })

  it('drops a universal ban the brand’s own lesson speaks against, and keeps the brand’s lesson', () => {
    const brand = [lesson('b-emoji', 'Use one coffee emoji in the hook caption.', ['caption'])]
    const merged = mergeAdLessons(universal, brand)
    expect(merged.map((l) => l.id)).toEqual(['u-face', 'b-emoji'])
    expect(adPlanLessonsFor(merged).bans).toEqual([])
  })

  it('keeps the rest of a universal lesson when only its ban clashes', () => {
    const mixed = [lesson('u-mix', 'No emoji in captions, and open on the product in the first second.', ['caption', 'format'], NO_EMOJI, true)]
    const merged = mergeAdLessons(mixed, [lesson('b-emoji', 'Use one coffee emoji in the hook caption.', ['caption'])])
    expect(merged[0]).toMatchObject({ id: 'u-mix', bans: [] })
  })

  it('leaves out a universal lesson that says the same as a brand lesson', () => {
    const merged = mergeAdLessons(universal, [lesson('b-same', 'never open on a talking-head with no caption', ['format'])])
    expect(merged.map((l) => l.id)).toEqual(['u-emoji', 'b-same'])
  })

  it('each reader caps its own universal pick, and every universal ban counts, even past the cap', () => {
    const visual = Array.from({ length: UNIVERSAL_AD_LESSON_CAP + 2 }, (_, i) => lesson(`u-v${i}`, `Visual rule ${i} for every ad.`, ['visual'], [], true))
    const hashtags = lesson('u-hash', 'No hashtags in captions.', ['caption'], [{ field: 'caption', pattern: 'hashtags' }], true)
    const merged = mergeAdLessons([...visual, hashtags], [])
    const picked = adPlanLessonsFor(merged)
    expect(picked.universalTexts).toEqual(['No hashtags in captions.'])
    expect(picked.bans.map((b) => b.pattern)).toEqual(['hashtags'])
    expect(adVisualLessonsFor(merged).universal.ids).toHaveLength(UNIVERSAL_AD_LESSON_CAP)
  })

  it('keeps the other bans of a universal lesson when the brand allows only one of them', () => {
    const both = lesson('u-both', 'No emojis or hashtags in captions.', ['caption'], [...NO_EMOJI, { field: 'caption', pattern: 'hashtags' }], true)
    const merged = mergeAdLessons([both], [lesson('b-emoji', 'Use one coffee emoji in the hook caption.', ['caption'])])
    expect(merged[0]).toMatchObject({ id: 'u-both', bans: [{ field: 'caption', pattern: 'hashtags' }] })
  })

  it('plan notes: universal heading first, then the brand’s lessons, then its good examples; the brand’s emoji stays', async () => {
    const brand = [lesson('b-emoji', 'Use one coffee emoji in the hook caption.', ['caption'])]
    const loadLessons = vi.fn(async () => ({ ok: true as const, lessons: mergeAdLessons(universal, brand) }))
    const loadExamples = vi.fn(async () => [{ id: 'r-1', videoId: 'v', template: 'motion', hook: 'Pour it cold', comment: '', reviewedAt: '' }])
    const staff = vi.fn(async () => ({ ok: true, via: 'staff' }) as never)
    const out = await planWithAdLessons({} as SupabaseClient, 'user-1', videoPlan(), 'ws-brand', { resolveActor: staff, loadLessons, loadExamples })
    const at = (line: string) => out.notes.indexOf(line)
    expect(at(PLAN_AD_UNIVERSAL_NOTE)).toBeGreaterThan(-1)
    expect(at(PLAN_AD_UNIVERSAL_NOTE)).toBeLessThan(at(PLAN_AD_LESSONS_NOTE))
    expect(at(PLAN_AD_LESSONS_NOTE)).toBeLessThan(at(PLAN_AD_EXAMPLES_NOTE))
    expect(out.notes).toContain('- Use one coffee emoji in the hook caption.')
    expect(out.notes).toContain('- Never open on a talking head with no caption.')
    // The clashing universal emoji ban is gone, so the caption keeps its emoji.
    expect(out.captions.some((c) => c.text.includes('☕'))).toBe(true)
    expect('universalLessonIds' in out && out.universalLessonIds).toEqual(['u-face'])
    expect('lessonIds' in out && out.lessonIds).toEqual(['b-emoji'])
  })

  it('a universal ban with no brand lesson against it removes emoji from the captions', async () => {
    const loadLessons = vi.fn(async () => ({ ok: true as const, lessons: mergeAdLessons(universal, []) }))
    const owner = vi.fn(async () => ({ ok: true, via: 'owner' }) as never)
    const out = await planWithAdLessons({} as SupabaseClient, 'user-1', videoPlan(), 'ws-brand', { resolveActor: owner, loadLessons, loadExamples: async () => [] })
    expect(out.captions.every((c) => !/[☕🔥]/u.test(c.text))).toBe(true)
    expect(out.notes).toContain('Removed from the captions, as the lessons for every brand’s ads ask: emoji.')
  })
})

describe('customers’ own video ads (no brand workspace)', () => {
  const db = () => fakeDb({
    ad_universal_lessons: [
      { id: 'u-ban', rule_text: 'No emoji in captions.', targets: ['caption'], check_spec: { bans: NO_EMOJI }, status: 'approved', approved_at: '2026-11-29T00:00:00Z' },
      { id: 'u-style', rule_text: 'Never open on a talking head with no caption.', targets: ['format'], check_spec: { bans: [] }, status: 'approved', approved_at: '2026-11-29T00:00:00Z' },
      { id: 'u-wait', rule_text: 'No hashtags anywhere.', targets: ['caption'], check_spec: { bans: [{ field: 'all', pattern: 'hashtags' }] }, status: 'pending', approved_at: null },
    ],
    workspace_learning_rules: [],
  })

  it('get only the approved universal BANS, never style text; an unapproved lesson reaches no one', async () => {
    const { client, calls } = db()
    const loaded = await loadAdLessons(client, null)
    expect(loaded.ok && loaded.lessons.map((l) => l.id)).toEqual(['u-ban'])
    expect(calls.map((c) => c.table)).toEqual(['ad_universal_lessons'])
    const brand = await loadAdLessons(db().client, 'ws-x')
    expect(brand.ok && brand.lessons.map((l) => l.id)).toEqual(['u-ban', 'u-style'])
  })

  it('plan_ad with no workspace strips the banned emoji and lists no style text', async () => {
    const { client } = db()
    const out = await planWithAdLessons(client, 'user-1', videoPlan(), undefined)
    expect(out.captions.every((c) => !/[☕🔥]/u.test(c.text))).toBe(true)
    expect(out.notes.join('\n')).not.toMatch(/talking head|No emoji in captions/)
    expect(out.notes).not.toContain(PLAN_AD_UNIVERSAL_NOTE)
    expect(out.notes).toContain('Removed from the captions, as the lessons for every brand’s ads ask: emoji.')
    expect('universalLessonIds' in out && out.universalLessonIds).toEqual(['u-ban'])
  })

  it('the ad check gets the universal ban with no brand, and universal lessons first with one', async () => {
    expect(await lessonsInForce(db().client, null)).toEqual({ lessons: [], bans: ['No emoji in the on-screen text.'] })
    const withBrand = await lessonsInForce(db().client, 'ws-x')
    expect(withBrand.lessons).toEqual(['No emoji in captions.', 'Never open on a talking head with no caption.'])
  })

  it('a database without the table (production before the migration) reads none, quietly', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await loadUniversalAdLessons(fakeDb({}).client, { bansOnly: false })).toEqual([])
    expect(log).not.toHaveBeenCalled()
    log.mockRestore()
  })
})
