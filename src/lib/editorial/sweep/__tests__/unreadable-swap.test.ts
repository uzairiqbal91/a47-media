/**
 * ENG-1131 — a pick that died because its article could not be opened is replaced by a backup that
 * waits for Approve. berita ks, 7 Oct: three picks on Berita Harian failed, five backups sat unused.
 */
import { describe, expect, it } from 'vitest'

import { HELD_REASONS } from '@/lib/editorial/types'

import { runSettlementWatch } from '../settlement-watch'
import { replacementCandidate } from '../unreadable-swap'
import { NOW, buildContext, buildDb, eventsOfType, itemRow, notifications, planRow } from './world'

const TASK = '55555555-5555-4555-8555-555555555555'
const BLOCKED = 'https://www.bharian.com.my/berita/nasional/2026/10/1658644/dewan-rakyat'

const confirmed = () => planRow({ status: 'confirmed', confirmation_kind: 'silence', confirmed_at: '2026-09-06T07:00:00.000Z' })

const failing = (overrides: Record<string, unknown> = {}) =>
  itemRow({
    execution_status: 'making',
    decision: 'keep',
    auto_approved: true,
    agent_task_id: TASK,
    headline: 'Dewan Rakyat bahas projek sakit',
    sources: [{ url: BLOCKED, title: 'Dewan Rakyat', publisher: 'Berita Harian' }],
    updated_at: new Date(NOW.getTime() - 5 * 60_000).toISOString(),
    ...overrides,
  } as never)

const backup = (id: string, position: number, url: string, overrides: Record<string, unknown> = {}) =>
  itemRow({
    id,
    kind: 'backup',
    position,
    headline: `Backup ${id}`,
    execution_status: 'cancelled',
    slot_time: null,
    slot_at: null,
    sources: [{ url, title: 'A story', publisher: 'Someone' }],
    ...overrides,
  } as never)

const refusedTask = (urls: { url: string; state: string; detail: string }[], overrides: Record<string, unknown> = {}) => ({
  id: TASK,
  status: 'completed',
  status_reason: null,
  last_error_message: null,
  error: null,
  output: { runtime: 'workflow-agent-v1', assistantMessageCount: 2 },
  input: { turnState: { urls: { urls } } },
  finished_at: NOW.toISOString(),
  updated_at: NOW.toISOString(),
  ...overrides,
})

const UNREADABLE = `I could not read this link:\n- ${BLOCKED} — the site blocked our reader, and the backup reader couldn’t open it either.`

describe('ENG-1131 — a backup replaces a story whose article could not be opened', () => {
  it('fails the pick, then puts the first backup from another site on the card, waiting for Approve', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [
        failing(),
        backup('b-same-site', 2, 'https://www.bharian.com.my/berita/other'),
        backup('b-good', 3, 'https://www.nst.com.my/news/nation/123'),
        backup('b-later', 4, 'https://www.malaymail.com/news/1'),
      ],
      agentTasks: [refusedTask([{ url: BLOCKED, state: 'refused', detail: UNREADABLE }])],
    })

    const summary = await runSettlementWatch(await buildContext(db))
    expect(summary).toMatchObject({ failed: 1 })
    expect(db.row('daily_plan_items', 'item-1')?.execution_status).toBe('failed')
    // ENG-1357 — the card names the site, not "the run finished without producing a piece".
    expect(String(db.row('daily_plan_items', 'item-1')?.failure_reason))
      .toBe('output_missing: the source link could not be read (bharian.com.my), so nothing was made from it')

    const replacement = db.rows('daily_plan_items').find((row) => (row.material as { replaces_unreadable?: unknown })?.replaces_unreadable)
    expect(replacement).toMatchObject({
      kind: 'pick',
      headline: 'Backup b-good',
      execution_status: 'held',
      held_reason: HELD_REASONS.refreshAwaitingApproval,
      slot_time: null,
      slot_at: null,
      decided_by: null,
    })
    expect((replacement?.material as { replaces_unreadable: { item_id: string; url: string } }).replaces_unreadable)
      .toMatchObject({ item_id: 'item-1', url: BLOCKED })
    // The backup it came from is marked used, so a second failure cannot take it too.
    expect((db.row('daily_plan_items', 'b-good')?.material as { used_as_replacement_for?: string }).used_as_replacement_for).toBe('item-1')
    expect(eventsOfType(db, 'replacement_proposed')).toHaveLength(1)
    expect(notifications(db).some((note) => String(note.title).includes('waiting for your Approve'))).toBe(true)
  })

  it('does nothing when the run failed for another reason (no refused planned link)', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [failing(), backup('b-good', 2, 'https://www.nst.com.my/news/nation/123')],
      agentTasks: [refusedTask([])],
    })
    await runSettlementWatch(await buildContext(db))
    expect(db.rows('daily_plan_items')).toHaveLength(2)
    expect(eventsOfType(db, 'replacement_proposed')).toHaveLength(0)
  })

  it('a refused link that is not one of the pick\'s planned sources is not a reason to swap', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [failing(), backup('b-good', 2, 'https://www.nst.com.my/news/nation/123')],
      agentTasks: [refusedTask([{ url: 'https://elsewhere.example/a', state: 'refused', detail: 'I could not read this link: …' }])],
    })
    await runSettlementWatch(await buildContext(db))
    expect(eventsOfType(db, 'replacement_proposed')).toHaveLength(0)
  })

  it('a replacement that fails is not replaced again', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [
        failing({ material: { replaces_unreadable: { item_id: 'item-0', headline: 'Earlier', url: BLOCKED, at: NOW.toISOString() } } }),
        backup('b-good', 2, 'https://www.nst.com.my/news/nation/123'),
      ],
      agentTasks: [refusedTask([{ url: BLOCKED, state: 'refused', detail: UNREADABLE }])],
    })
    await runSettlementWatch(await buildContext(db))
    expect(eventsOfType(db, 'replacement_proposed')).toHaveLength(0)
  })

  it('no usable backup: the failure stands and nothing is inserted', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [failing(), backup('b-same-site', 2, 'https://bharian.com.my/berita/other')],
      agentTasks: [refusedTask([{ url: BLOCKED, state: 'refused', detail: UNREADABLE }])],
    })
    await runSettlementWatch(await buildContext(db))
    expect(db.row('daily_plan_items', 'item-1')?.execution_status).toBe('failed')
    expect(db.rows('daily_plan_items')).toHaveLength(2)
  })
})

describe('ENG-1131 review — which link failed, and when not to swap', () => {
  const NST = 'https://www.nst.com.my/news/nation/2026/10/a'
  const twoLinkRefusal = `I did read: ${NST}. I could not read this link:\n- ${BLOCKED} — the site blocked our reader, and the backup reader couldn’t open it either.`

  it('a pick with two sources blames the one that failed, and never takes a backup from it', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [
        failing({ sources: [{ url: NST, title: 'A', publisher: 'NST' }, { url: BLOCKED, title: 'B', publisher: 'Berita Harian' }] }),
        backup('b-bh', 2, 'https://www.bharian.com.my/berita/other'),
        backup('b-nst', 3, 'https://www.nst.com.my/news/other'),
      ],
      // Every link of a failed research call is marked refused with the same text.
      agentTasks: [refusedTask([{ url: NST, state: 'refused', detail: twoLinkRefusal }, { url: BLOCKED, state: 'refused', detail: twoLinkRefusal }])],
    })
    await runSettlementWatch(await buildContext(db))
    const replacement = db.rows('daily_plan_items').find((row) => (row.material as { replaces_unreadable?: unknown })?.replaces_unreadable)
    expect(replacement?.headline).toBe('Backup b-nst')
    expect((replacement?.material as { replaces_unreadable: { url: string } }).replaces_unreadable.url).toBe(BLOCKED)
  })

  it('a page that was fine (reading allowance spent) or slow is not a reason to swap', async () => {
    for (const why of ['I ran out of reading allowance on the other sources in this request before I finished that one — the page itself is fine.', 'the site did not respond in time.']) {
      const db = buildDb({
        plans: [confirmed()],
        items: [failing(), backup('b-good', 2, 'https://www.nst.com.my/news/nation/123')],
        agentTasks: [refusedTask([{ url: BLOCKED, state: 'refused', detail: `I could not read this link:\n- ${BLOCKED} — ${why}` }])],
      })
      await runSettlementWatch(await buildContext(db))
      expect(eventsOfType(db, 'replacement_proposed')).toHaveLength(0)
    }
  })

  it('never swaps onto a card whose day has ended (Approve would refuse it)', async () => {
    const db = buildDb({
      plans: [planRow({ status: 'confirmed', confirmation_kind: 'silence', confirmed_at: '2026-09-05T07:00:00.000Z', plan_date: '2026-09-05' })],
      items: [failing(), backup('b-good', 2, 'https://www.nst.com.my/news/nation/123')],
      agentTasks: [refusedTask([{ url: BLOCKED, state: 'refused', detail: UNREADABLE }])],
    })
    await runSettlementWatch(await buildContext(db))
    expect(eventsOfType(db, 'replacement_proposed')).toHaveLength(0)
  })

  it('skips a backup behind a website the owner refused, and a video backup', () => {
    const rows = [
      backup('refused-site', 1, 'https://a.example/1', { material: { outlet_refused: [{ host: 'a.example' }] } }),
      backup('video', 2, 'https://a.example/2', { format: 'clip_reel' }),
      backup('ok', 3, 'https://a.example/3'),
    ]
    expect(replacementCandidate(rows as never, new Set())?.id).toBe('ok')
  })
})

describe('replacementCandidate', () => {
  it('skips made, swapped-in, used and refresh-replaced backups, and keeps card order', () => {
    const rows = [
      backup('made', 1, 'https://a.example/1', { content_output_id: 'out-1' }),
      backup('swapped', 2, 'https://a.example/2', { swapped_from_item_id: 'item-9' }),
      backup('used', 3, 'https://a.example/3', { material: { used_as_replacement_for: 'item-8' } }),
      backup('refreshed-away', 4, 'https://a.example/4', { material: { replaced_by_refresh_at: NOW.toISOString() } }),
      backup('ok-late', 6, 'https://a.example/6'),
      backup('ok', 5, 'https://a.example/5'),
    ]
    expect(replacementCandidate(rows as never, new Set(['bharian.com.my']))?.id).toBe('ok')
  })
})
