import { describe, expect, it } from 'vitest'

import { MAX_URL_BODY_SIZE } from '@/lib/net/safe-fetch'
import {
  MAX_BATCH_BYTES,
  MAX_SOURCE_BYTES,
  VERIFY_CONCURRENCY,
} from '@/lib/ai/verify-sources'

/**
 * The source-reading byte budget, asserted as ONE chain.
 *
 * ── The defect this exists for ──
 *
 * `MAX_SOURCE_BYTES` was 1 MB. A body that streams past it is REJECTED rather than truncated, and
 * for a PINNED url — one the operator or the morning run named — that rejection is terminal: the
 * turn produces no piece at all, because there is nothing honest to cite from a page we did not
 * read.
 *
 * Gulf News article pages weigh ~1.65 MB. So every Gulf News pick failed, always, and no other
 * publisher ever did: five failures out of five for Gulf News, six successes out of six for Khaleej
 * Times and What's On Dubai. Gulf News is 55% of that workspace's candidate pool.
 *
 * Nothing was red. The cap was only ever compared with itself, and the client-visible symptom —
 * "the run finished without producing a piece" — reads as a glitch rather than as a source that
 * could not be fetched. These assertions compare the cap with the two things that actually bound
 * it: real page weights, and the memory the pool can spend.
 */

/**
 * Measured 2026-09-09 with `curl --compressed` on the exact article URLs the morning run pinned.
 * These are the FACTS the cap has to clear, not a guess about what a page might weigh.
 */
const MEASURED_PAGE_BYTES = {
  'gulfnews.com': 1_652_785,
  'khaleejtimes.com': 542_796,
  'whatson.ae': 135_941,
} as const

describe('the per-source cap admits the pages we actually pin', () => {
  it.each(Object.entries(MEASURED_PAGE_BYTES))(
    'reads a real %s article without rejecting it as too large',
    (_host, bytes) => {
      expect(bytes).toBeLessThan(MAX_SOURCE_BYTES)
    },
  )

  it('keeps real headroom over the heaviest page we have measured', () => {
    // Not a tight fit: pages grow, and a cap set flush against today's heaviest page is one
    // redesign away from disqualifying the publisher again. 1.3x is the floor.
    const heaviest = Math.max(...Object.values(MEASURED_PAGE_BYTES))
    expect(MAX_SOURCE_BYTES / heaviest).toBeGreaterThanOrEqual(1.3)
  })
})

describe('the budget still bounds what one function can buffer', () => {
  it('stays well under the outer body limit, which is the real safety net', () => {
    // `safeFetch` refuses anything past `MAX_URL_BODY_SIZE` regardless; this cap exists to stop a
    // gzip bomb reaching that ceiling four times at once, not to replace it.
    expect(MAX_SOURCE_BYTES).toBeLessThan(MAX_URL_BODY_SIZE)
  })

  it('lets a single heaviest-known page fit inside one call’s whole budget', () => {
    // The floor, and the only relationship the two constants genuinely need: a page admitted by the
    // per-source cap must not be refused by the batch budget the moment it is the first thing read.
    expect(MAX_BATCH_BYTES).toBeGreaterThanOrEqual(MAX_SOURCE_BYTES)
    expect(MAX_BATCH_BYTES).toBeGreaterThanOrEqual(
      2 * Math.max(...Object.values(MEASURED_PAGE_BYTES)),
    )
  })

  it('does NOT scale the batch budget with the per-source cap', () => {
    // These bound different things and must not be tied together. The pool's peak MEMORY is
    // `VERIFY_CONCURRENCY × MAX_SOURCE_BYTES`; this budget bounds the total bytes ONE research call
    // downloads across every candidate. `research-topic.ts` keeps verifying search candidates while
    // `budget.used < MAX_BATCH_BYTES`, so raising it in step with the per-source cap silently makes
    // every search fetch proportionally more pages — a cost with no relation to the defect the
    // per-source cap was raised for.
    expect(MAX_BATCH_BYTES).toBeLessThan(VERIFY_CONCURRENCY * MAX_SOURCE_BYTES)
  })

  it('holds peak buffered bytes to something a lambda can carry beside an LLM client', () => {
    // The comment on VERIFY_CONCURRENCY is explicit that "eight concurrent 5MB buffers alongside an
    // LLM client in one lambda is not affordable". 10 MB is; 40 MB would not be.
    const peakBytes = VERIFY_CONCURRENCY * MAX_SOURCE_BYTES
    expect(peakBytes).toBeLessThanOrEqual(12_000_000)
  })
})
