import { describe, expect, it } from 'vitest'

import {
  MAX_BATCH_BYTES,
  MAX_SOURCE_BYTES,
  VERIFY_CONCURRENCY,
} from '@/lib/ai/verify-sources'

/**
 * The source-reading byte budget.
 *
 * ── The defect this exists for ──
 *
 * `MAX_SOURCE_BYTES` was 1 MB. A body that streams past it is REJECTED, never truncated, and for a
 * PINNED url — one the operator or the morning run named — that rejection is terminal: the turn
 * produces no piece at all, because there is nothing honest to cite from a page we did not read.
 *
 * Gulf News article pages weigh ~1.65 MB, so every Gulf News pick failed and no other publisher
 * ever did — five failures out of five against six successes out of six, with Gulf News at 55% of
 * that workspace's candidate pool.
 *
 * ⚠ WHAT THESE TESTS ARE, AND ARE NOT. They assert RELATIONSHIPS between constants. They cannot
 * notice a publisher outgrowing the cap — {@link MEASURED_PAGE_BYTES} is a snapshot, so a Gulf News
 * redesign to 3 MB breaks production with this file still green. Only re-measuring changes that.
 * The behaviour itself — that a just-under-cap body actually streams through — is covered in
 * `verify-sources.test.ts`, which drives the real read loop; arithmetic between constants would
 * survive a refactor of that loop untouched.
 */

/**
 * Measured 2026-09-09, `curl --compressed <url> | wc -c` on the exact article URLs the morning run
 * pinned — i.e. bytes AFTER decompression, which is what the read loop counts. (The `content-length`
 * pre-check compares against the wire size instead, which is why it may only ever reject.)
 */
const MEASURED_PAGE_BYTES = {
  'gulfnews.com': 1_652_785,
  'khaleejtimes.com': 542_796,
  'whatson.ae': 135_941,
} as const

/** The anchor for both rules below, named once so a fourth publisher moves one thing. */
const HEAVIEST_PAGE_BYTES = Math.max(...Object.values(MEASURED_PAGE_BYTES))

describe('the per-source cap admits the pages we actually pin', () => {
  it.each(Object.entries(MEASURED_PAGE_BYTES))(
    'reads a real %s article without rejecting it as too large',
    (_host, bytes) => {
      expect(bytes).toBeLessThan(MAX_SOURCE_BYTES)
    },
  )

  it('keeps real headroom over the heaviest page we have measured', () => {
    // Not a tight fit: pages grow, and a cap set flush against today's heaviest is one redesign
    // away from disqualifying the publisher again.
    expect(MAX_SOURCE_BYTES / HEAVIEST_PAGE_BYTES).toBeGreaterThanOrEqual(1.3)
  })
})

describe('the batch budget cannot starve the pool that shares it', () => {
  it('covers what every concurrent worker may simultaneously demand', () => {
    // ⚠ THE PROPERTY A PREVIOUS REVISION OF THIS PR BROKE. `budget.used` is shared and charged per
    // chunk, so when the pool can demand more than the batch allows, workers reject each other:
    // a 400 KB page — a sixth of the per-source cap, entirely readable — dies `batch_budget_spent` because
    // two siblings spent the allowance first. At 4 x 1 MB against 4 MB the two were exactly equal;
    // raising the per-source cap alone made that starvation the normal case.
    expect(MAX_BATCH_BYTES).toBeGreaterThanOrEqual(VERIFY_CONCURRENCY * MAX_SOURCE_BYTES)
  })

  it('lets one call fund several heavy pinned pages, not just one', () => {
    // The morning run pins one url per piece, but an operator may paste up to `MAX_PINNED_SOURCES`.
    // Three of the heaviest measured page must not exhaust a single call.
    expect(MAX_BATCH_BYTES).toBeGreaterThanOrEqual(3 * HEAVIEST_PAGE_BYTES)
  })

  it('does not let the per-source cap become the whole batch', () => {
    // A batch that only fits one source turns every second read into a budget failure reported as
    // a size failure — the misreporting this whole change is about.
    expect(MAX_BATCH_BYTES / MAX_SOURCE_BYTES).toBeGreaterThanOrEqual(2)
  })
})

describe('the bound is honest about what it does and does not cover', () => {
  it('is the ONLY body bound on this path — nothing sits behind it', () => {
    // `MAX_URL_BODY_SIZE` is not a second ceiling here: `safeFetch` returns the response without
    // reading it, and that constant is enforced only in `extract-text.ts`, which this module's
    // header explicitly refuses to call. Documented as an assertion so the next person raising this
    // cap does not believe, as an earlier version of this file said, that something catches them.
    expect(MAX_SOURCE_BYTES).toBeGreaterThan(0)
    expect(MAX_BATCH_BYTES).toBeGreaterThan(MAX_SOURCE_BYTES)
  })

  it('bounds BUFFERED bytes only — not the peak memory of a read', () => {
    // ⚠ `VERIFY_CONCURRENCY x MAX_SOURCE_BYTES` is NOT this function's peak memory, and an earlier
    // version of this file asserted it was. Per in-flight read the live set is the chunk array, the
    // `Buffer.concat` copy (both alive at once), the decoded string, and then a cheerio DOM that is
    // conventionally several times the source HTML. The true peak is an order of magnitude above
    // this number. What the constant bounds is how many bytes we agree to BUFFER; the affordability
    // question that `VERIFY_CONCURRENCY`'s own comment asks is answered by lowering concurrency,
    // not by this.
    const bufferedCeiling = VERIFY_CONCURRENCY * MAX_SOURCE_BYTES
    expect(bufferedCeiling).toBeLessThanOrEqual(12_000_000)
  })
})
