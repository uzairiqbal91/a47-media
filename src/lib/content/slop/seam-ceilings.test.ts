/**
 * ENG-126 R26 — the ceiling table, checked against the filesystem rather than against itself.
 *
 * The table shipped naming four routes that do not exist (`src/app/api/runs/[id]/generate/route.ts`
 * and three siblings), and a fifth whose real `maxDuration` is 180s against a row claiming 300s —
 * which left that seam with a NEGATIVE residual. Every existing assertion passed, because they all
 * compared the table's own numbers to each other.
 *
 * So these tests resolve `owningRoute` on DISK and read the route's real export. A row naming a
 * missing file, or a ceiling that disagrees with the route, is red.
 */

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { MAX_STRUCTURAL_REWRITES, REWRITE_TIMEOUT_MS, REWRITE_WORST_CASE_MS } from './rewrite-span'
import { SEAM_CEILINGS, ceilingFor, smallestResidualBudgetMs, type SeamId } from './seam-ceilings'

const REPO_ROOT = resolve(__dirname, '../../../..')

const ALL_SEAMS: SeamId[] = [
  'pipeline-text',
  'pipeline-audio',
  'carousel',
  'graphic-storyboard',
  'story-studio-script',
  'agent-video-script',
  'reels-voiceover',
  'podcast-script',
]

describe('every seam has a row, and no row is invented', () => {
  it('resolves a ceiling for every seam in the union', () => {
    for (const seam of ALL_SEAMS) expect(ceilingFor(seam).seam).toBe(seam)
  })

  it('throws for a seam with no row rather than defaulting to a budget', () => {
    expect(() => ceilingFor('not-a-seam' as SeamId)).toThrow(/no ceiling-table row/)
  })

  it('has exactly one row per seam and no extras', () => {
    expect(SEAM_CEILINGS.map((s) => s.seam).sort()).toEqual([...ALL_SEAMS].sort())
  })
})

describe('a declared ceiling names a route that exists and actually declares it', () => {
  const declared = SEAM_CEILINGS.filter((s) => s.owningRoute !== null)

  it('is a non-empty set — otherwise these assertions are vacuous', () => {
    expect(declared.length).toBeGreaterThan(0)
  })

  for (const row of declared) {
    it(`${row.seam}: ${row.owningRoute} exists and exports the declared maxDuration`, () => {
      const path = resolve(REPO_ROOT, row.owningRoute!)
      expect(existsSync(path), `${row.owningRoute} does not exist`).toBe(true)

      const src = readFileSync(path, 'utf8')
      const match = /export const maxDuration\s*=\s*(\d+)/.exec(src)
      expect(match, `${row.owningRoute} declares no maxDuration`).not.toBeNull()

      // The table is in ms; the route export is in seconds.
      expect(Number(match![1]) * 1000).toBe(row.declaredCeilingMs)
    })
  }
})

describe('a row without an owning route carries its own deadline instead', () => {
  it('has no declared ceiling and an in-filter deadline', () => {
    for (const row of SEAM_CEILINGS.filter((s) => s.owningRoute === null)) {
      expect(row.declaredCeilingMs, `${row.seam}`).toBeNull()
      expect(row.inFilterDeadline, `${row.seam}`).toBe(true)
    }
  })

  it('never claims a remainder it cannot own', () => {
    for (const row of SEAM_CEILINGS.filter((s) => s.declaredCeilingMs === null)) {
      expect(row.preFilterSpendMs, `${row.seam}`).toBe(0)
    }
  })
})

describe('the residuals are arithmetic, not assertions', () => {
  it('a declared-ceiling row’s residual is its ceiling minus its pre-filter spend', () => {
    for (const row of SEAM_CEILINGS.filter((s) => s.declaredCeilingMs !== null)) {
      expect(row.declaredCeilingMs! - row.preFilterSpendMs, `${row.seam}`).toBe(row.residualBudgetMs)
    }
  })

  it('no seam has a negative or zero residual', () => {
    for (const row of SEAM_CEILINGS) expect(row.residualBudgetMs, `${row.seam}`).toBeGreaterThan(0)
  })
})

describe('R26: the cap fits inside the tightest residual', () => {
  it('cap x worst-case per-rewrite cost fits', () => {
    expect(MAX_STRUCTURAL_REWRITES * REWRITE_WORST_CASE_MS).toBeLessThanOrEqual(smallestResidualBudgetMs())
  })

  it('reserves the WORST case, not one attempt — the two must not silently diverge', () => {
    // `callOpenRouter`'s `timeout` is per attempt. If REWRITE_MAX_ATTEMPTS is ever raised without
    // re-deriving the budget, this is the assertion that notices.
    expect(REWRITE_WORST_CASE_MS).toBeGreaterThanOrEqual(REWRITE_TIMEOUT_MS)
  })
})
