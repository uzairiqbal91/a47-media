import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

/**
 * ENG-429 review round 6, finding 1 — every local review decision must bump the review epoch.
 *
 * `onPublished` wrote `reviewStatus` straight into `items`, skipping `applyReviewResult` and so
 * skipping the epoch bump. An in-flight image-status snapshot could then revert a just-published
 * card to `approved` — round 4's race surviving in the one door left open. It is reachable:
 * `carouselRequiresQaEvidence` returns false while `render_metadata.renderer` is unset, which is
 * exactly the state of an imageless carousel, so one CAN be approved and published before its
 * pictures land.
 *
 * Driving Publish through its Radix dialog is the one thing that has flaked repeatedly in this
 * worktree, and a flaky test on a race guard teaches people to re-run rather than read. So the
 * CLASS is guarded at the source instead of that single instance: `applyReviewResult` is the only
 * place allowed to write the field, which is what makes the epoch bump unskippable rather than
 * merely remembered.
 *
 * Resolved from THIS FILE, not `process.cwd()` — the previous version could not run under any
 * runner whose working directory was not the repo root (round 7, finding 11).
 */
const SOURCE = join(dirname(fileURLToPath(import.meta.url)), '..', 'ContentFeed.tsx')

/**
 * Read this before changing a number below.
 *
 * A red here does NOT mean "someone wrote the field directly" — it means the shape of the file
 * stopped matching what was verified. If you added a legitimate write, the fix is to route it
 * through `applyReviewResult` (which is the whole point), NOT to raise the count. If you added
 * something that merely mentions the name — a local type, a destructure — update the count AND the
 * inventory comment beside it, so the next reader can still tell the two cases apart. Silently
 * bumping the number is exactly how a guard stops guarding (round 7, finding 11).
 */
const GUIDANCE = 'route it through applyReviewResult rather than raising this count — see the file header'

describe('feed review state has exactly one writer', () => {
  const code = readFileSync(SOURCE, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')

  it('assigns reviewStatus only where the epoch is bumped or guarded', () => {
    // Not preceded by a dot: `landedStatus.reviewStatus` is a READ of the server's answer, and
    // counting it as a write is how a source-level guard becomes noise nobody trusts.
    const writes = [...code.matchAll(/(?<![.\w])reviewStatus\s*[,:]/g)].length
    /**
     * Three, and each is accounted for:
     *   1. `applyReviewResult`'s parameter — the single sanctioned entry point;
     *   2. its shorthand assignment into the item, which bumps the epoch on the line above;
     *   3. the image-status patch, which is gated by the per-item epoch and covered by
     *      "does not let an in-flight snapshot revert a review made while it was pending".
     */
    expect(writes, GUIDANCE).toBe(3)
  })

  it('bumps the epoch inside applyReviewResult, not at its call sites', () => {
    // The bump belongs to the writer. Leaving it to callers is the same defect one level up.
    // applyRetractResult (ENG-147) is the second sanctioned writer: it does not touch
    // reviewStatus, but it does patch sociallyPublished / compliancePieceStatus and must
    // invalidate an in-flight image-status snapshot the same way.
    const bumps = [...code.matchAll(/reviewEpochRef\.current\.set\(/g)].length
    expect(bumps, GUIDANCE).toBe(2)
  })

  /**
   * Round 7, finding 12 — routing publish through `applyReviewResult` also started stamping a
   * BROWSER-clock `reviewedAt` that the server never wrote.
   *
   * Approve and reject both set `reviewed_at`; `content-feed/[id]/publish/route.ts` updates
   * `review_status` alone. The card renders `reviewedAt` only on its rejected branch, so this is
   * cosmetically inert today — and it is a fabricated timestamp waiting for the next surface that
   * reads one, which the epoch guard would then actively prevent a poll from correcting.
   *
   * Asserted here rather than through the DOM because the field is unobservable on a published
   * card, which is the same reason it survived being introduced.
   */
  it('does not stamp a client timestamp on publish, which the server does not write', () => {
    const publish = code.match(/applyReviewResult\(publishingId[^)]*\)/)
    expect(publish?.[0], 'onPublished must go through applyReviewResult').toBeTruthy()
    expect(publish![0]).toContain('stampsReviewedAt: false')
  })
})
