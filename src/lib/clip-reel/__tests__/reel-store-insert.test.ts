// @vitest-environment node
/** ENG-2343 — a montage reel and a plain one in one upsert: the plain one's `montage_candidate_ids` is NOT NULL. */
import { describe, expect, it } from 'vitest'

import { insertReels } from '../reel-store'

describe('insertReels', () => {
  it('always sends montage_candidate_ids, [] when a reel has no other clips', async () => {
    let sent: Array<Record<string, unknown>> = []
    const service = {
      from: () => ({ upsert: (rows: Array<Record<string, unknown>>) => { sent = rows; return { select: async () => ({ data: [], error: null }) } } }),
    } as never
    const reel = { planItemId: 'item-1', planId: 'plan-1', workspaceId: 'ws-1', planDate: '2026-11-22', sourcePostUrl: 'https://x.com/1', platform: 'x', account: '@a', sourceCaption: null, sourceSeconds: 12, candidateId: 'a' }
    await insertReels(service, [
      { ...reel, montageCandidateIds: ['b'] },
      { ...reel, planItemId: 'item-2', candidateId: 'c', montageCandidateIds: [] },
      { ...reel, planItemId: 'item-3', candidateId: 'd' },
    ] as never)
    expect(sent.map((row) => row.montage_candidate_ids)).toEqual([['b'], [], []])
  })
})
