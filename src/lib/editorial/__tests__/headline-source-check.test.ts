/**
 * ENG-1580 — a morning pick whose headline tells a different story from its own source (berita ks,
 * 19 Oct: a homestay cleaning bill headlined as a fine for alcohol) is passed over with its reason,
 * and a backup takes its slot. No answer from the check changes nothing.
 */
import { describe, expect, it, vi } from 'vitest'

import {
  HEADLINE_CHECK_LATEST_START_MS,
  HEADLINE_MISMATCH_REASON,
  HEADLINE_SOURCE_GATE,
  aiHeadlineSourceJudge,
  enforceHeadlineMatchesSource,
  parseHeadlineCheckAnswer,
} from '../headline-source-check'
import { RELEVANCE_JUDGE_MODEL } from '@/lib/ai/text-models'
import type { ValidatedPlan } from '../morning-validate'
import type { PlanItemDraft } from '../types'

const item = (headline: string, url: string, slot: string | null = null) => ({
  headline,
  slot_time: slot,
  sources: [{ title: `Source for ${headline}`, url }],
  reason: 'r',
}) as unknown as PlanItemDraft
const plan = (picks: PlanItemDraft[], backups: PlanItemDraft[] = []): ValidatedPlan => ({ picks, backups, rejected: [], parked: [], thinDay: false, thinDayReason: null, notes: [] })
const pack = { candidates: [{ url: 'https://hmetro.com.my/bil', summary: 'Pengusaha homestay kenakan bil pembersihan RM1,500.' }] } as never

describe('enforceHeadlineMatchesSource', () => {
  it('passes over a mismatched pick with its reason and promotes the first backup into its slot', async () => {
    const wrong = item('Denda RM1,500 kerana bawa alkohol', 'https://hmetro.com.my/bil', '09:00')
    const fine = item('Banjir kilat di Kuala Lumpur', 'https://bh.com.my/banjir', '13:00')
    const spare = item('Harga minyak turun', 'https://bh.com.my/minyak')
    const judge = vi.fn(async () => new Set(['p1']))
    const { plan: out, dropped } = await enforceHeadlineMatchesSource(plan([wrong, fine], [spare]), pack, { judge })

    expect(dropped).toBe(1)
    // The backup takes the freed slot, in its place: first, at 09:00.
    expect(out.picks.map((pick) => pick.headline)).toEqual(['Harga minyak turun', 'Banjir kilat di Kuala Lumpur'])
    expect(out.picks[0].slot_time).toBe('09:00')
    expect(out.backups).toEqual([])
    expect(out.rejected).toEqual([expect.objectContaining({ headline: wrong.headline, slot_time: null, rejection_gate: HEADLINE_SOURCE_GATE, rejection_reason: HEADLINE_MISMATCH_REASON })])
    // The judge reads each headline with its sources, and the pack's summary for a source it carried.
    expect(judge).toHaveBeenCalledWith([
      { key: 'p1', headline: wrong.headline, sources: [{ title: 'Source for Denda RM1,500 kerana bawa alkohol', summary: 'Pengusaha homestay kenakan bil pembersihan RM1,500.' }] },
      { key: 'p2', headline: fine.headline, sources: [{ title: 'Source for Banjir kilat di Kuala Lumpur', summary: undefined }] },
      { key: 'p3', headline: spare.headline, sources: [{ title: 'Source for Harga minyak turun', summary: undefined }] },
    ], undefined)
  })

  it('a mismatched backup is passed over too; nothing found or a failed check changes nothing', async () => {
    const picks = [item('A', 'https://a.com/1')]
    const backups = [item('B', 'https://b.com/1')]
    const flagged = await enforceHeadlineMatchesSource(plan(picks, backups), pack, { judge: async () => new Set(['p2']) })
    expect(flagged.plan.backups).toEqual([])
    expect(flagged.plan.rejected[0]).toMatchObject({ headline: 'B', rejection_gate: HEADLINE_SOURCE_GATE })
    const same = plan(picks, backups)
    expect((await enforceHeadlineMatchesSource(same, pack, { judge: async () => new Set() })).plan).toBe(same)
  })

  it('review — no pick, no call; the latest start leaves the video pick and the writes their time', async () => {
    const judge = vi.fn(async () => new Set<string>())
    await enforceHeadlineMatchesSource(plan([], [item('B', 'https://b.com/1')]), pack, { judge })
    expect(judge).not.toHaveBeenCalled()
    expect(HEADLINE_CHECK_LATEST_START_MS).toBe(225_000)
  })

  it('the last pick passed over with no backup is a thin day that says why', async () => {
    const { plan: out } = await enforceHeadlineMatchesSource(plan([item('A', 'https://a.com/1')]), pack, { judge: async () => new Set(['p1']) })
    expect(out).toMatchObject({ picks: [], thinDay: true })
    expect(out.thinDayReason).toMatch(/could not be matched to their own source articles/)
  })
})

describe('aiHeadlineSourceJudge', () => {
  it('asks once for every pick, and keeps only the asked keys it names', async () => {
    const call = vi.fn(async () => '{"different": ["p1", "p9"]}')
    const judge = aiHeadlineSourceJudge({ call: call as never })
    const out = await judge([
      { key: 'p1', headline: 'Denda RM1,500 kerana bawa alkohol', sources: [{ title: 'Bil cecah RM1,500', summary: 'Bil pembersihan homestay.' }] },
      { key: 'p2', headline: 'No sources', sources: [] },
    ])
    expect(out).toEqual(new Set(['p1']))
    expect(call).toHaveBeenCalledTimes(1)
    const [, prompt, options] = call.mock.calls[0] as unknown as [string, string, { tag: string; maxRetries: number; model: string }]
    expect(prompt).toContain('HEADLINE: Denda RM1,500 kerana bawa alkohol')
    expect(prompt).toContain('SOURCE 1: Bil cecah RM1,500 — Bil pembersihan homestay.')
    expect(prompt).not.toContain('No sources')
    expect(options).toMatchObject({ tag: 'editorial.headline-source-check', maxRetries: 1, model: RELEVANCE_JUDGE_MODEL })
  })

  it('fails open: an error or an unreadable answer flags nothing', async () => {
    const question = [{ key: 'p1', headline: 'h', sources: [{ title: 't' }] }]
    expect(await aiHeadlineSourceJudge({ call: (async () => { throw new Error('down') }) as never })(question)).toEqual(new Set())
    expect(await aiHeadlineSourceJudge({ call: (async () => 'not json') as never })(question)).toEqual(new Set())
    expect(parseHeadlineCheckAnswer('```json\n{"different": []}\n```', new Set(['p1']))).toEqual(new Set())
    expect(parseHeadlineCheckAnswer('{"other": 1}', new Set(['p1']))).toBeNull()
  })
})
