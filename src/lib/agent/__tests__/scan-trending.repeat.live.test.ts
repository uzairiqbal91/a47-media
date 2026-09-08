/**
 * ENG-482 — does the shipped path still intermittently claim "nothing trending"?
 *
 * Before the fix this returned an empty result roughly 1 run in 6, because the model periodically
 * emits good topics with no `discussion_links`. Skipped unless RUN_LIVE_SCAN=1; costs ~$0.02/run.
 */
import { describe, expect, it } from 'vitest'

import { scanTrending } from '../scan-trending'

const live = process.env.RUN_LIVE_SCAN === '1' ? describe : describe.skip
const RUNS = Number(process.env.SCAN_REPEAT ?? 6)

live('scanTrending repeated against a live beat', () => {
  it(`never reports nothing_found for a busy beat across ${RUNS} runs`, async () => {
    const statuses: string[] = []

    for (let i = 0; i < RUNS; i++) {
      const r = await scanTrending({
        platform: 'x',
        subject: 'UAE banking and fintech regulation',
      })
      statuses.push(`${r.status}(${r.topics.length})`)
    }

    console.log('STATUSES:', statuses.join(' '))

    // The bug's signature: a busy beat reported as an empty world.
    expect(statuses.filter((s) => s.startsWith('nothing_found'))).toEqual([])
    // And at least most runs should produce real, corroborated leads.
    const found = statuses.filter((s) => s.startsWith('found')).length
    expect(found).toBeGreaterThanOrEqual(Math.ceil(RUNS * 0.6))
  }, 600_000)
})
