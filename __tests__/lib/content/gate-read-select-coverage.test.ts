/**
 * The backstop `verify-ownership.ts` has been telling people to use since it was written.
 *
 * That file opens with a warning worth quoting, because this suite exists to make it true:
 *
 *   ⚠ BOTH SELECTS BELOW ARE HAND-WRITTEN COLUMN LISTS BEHIND A DOUBLE CAST
 *   (`rest as unknown as ContentOutputDetails`). A gate column absent from a select arrives as
 *   `undefined`, reads as null, and PUBLISHES — with no type error and no failing test.
 *
 * …and then it says to "pin it in `__tests__/lib/content/gate-read-select-coverage.test.ts`".
 * **That file did not exist.** The instruction had been in the tree since the double cast went in,
 * naming a guard nobody had written, on the one seam whose failure mode is silent by construction:
 * the cast satisfies the compiler, the missing column reads as null, and null is the permissive
 * answer at every gate that reads these rows.
 *
 * ─── WHAT THIS PINS, AND WHY THESE ASSERTIONS AND NOT OTHERS ───
 *
 * The realistic failure is not "someone deletes `content_class`". It is **someone adds a column to
 * one of the two hand-written lists and not the other** — they are near-identical, sit 50 lines
 * apart, and are maintained by copy-paste. So the load-bearing assertion is the SET EQUALITY between
 * them; the named-column checks below only stop both from drifting together.
 *
 * Deliberately NOT asserted: that the publish route names `guideline_verdict`. It does not, and that
 * is correct today — PR #586 (the §15 publish block) was closed without merging, so nothing in the
 * running system refuses on that column. Asserting it here would pin a gate that does not exist and
 * fail the day someone reads this file for guidance. See
 * `docs/solutions/conventions/a-hash-that-binds-two-seams-must-be-tested-across-both.md`.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')

const VERIFY_OWNERSHIP = 'src/lib/social/verify-ownership.ts'
const PUBLISH_ROUTE = 'src/app/api/content-feed/[id]/publish/route.ts'

/**
 * The columns a gate on these rows actually reads today.
 *
 * `content_class` + `created_at` are the source-gate pair (the class predicate and the time-bounded
 * grandfather, which fails CLOSED without its timestamp); `sources` + `research_derived` are what
 * the grandfather branch falls back to; `review_status` is the approval gate's own column.
 */
const SOURCE_GATE_COLUMNS = [
  'content_class',
  'created_at',
  'sources',
  'research_derived',
  'review_status',
] as const

/** Additionally carried by the social selects, for the §15 gate whose block is not yet shipped. */
const GUIDELINE_COLUMNS = ['guideline_verdict', 'guideline_verdict_body_hash'] as const

describe('the hand-written gate-read selects stay in sync (the backstop verify-ownership.ts names)', () => {
  const src = read(VERIFY_OWNERSHIP)
  const blocks = [...src.matchAll(/\.select\(\s*`([^`]*)`/g)].map((m) => m[1])

  /** Column names in one select block. Embedded joins (`runs!inner(...)`) are not columns here. */
  const columnsOf = (block: string) =>
    block.split(/[\n,]+/).map((l) => l.trim()).filter((l) => l.length > 0 && !l.includes('('))

  it('finds exactly the two hand-written selects it is meant to guard', () => {
    // Non-vacuity: every assertion below reads these two blocks. If the parse returns nothing —
    // because the selects were reformatted, moved, or converted to a shared constant — the set
    // comparisons would trivially pass on two empty lists, and this suite would go quiet at the
    // exact moment it stopped covering anything.
    expect(blocks, `no template-literal selects found in ${VERIFY_OWNERSHIP}`).toHaveLength(2)
    for (const [index, block] of blocks.entries()) {
      expect(block, `select #${index + 1} parsed empty`).toContain('client_workspace_id')
    }
  })

  it('both selects name the SAME columns — the copy-paste drift this file exists to catch', () => {
    const [first, second] = blocks.map(columnsOf)
    // Sorted set comparison: order between the two lists is not meaningful, membership is.
    expect(
      [...new Set(second)].sort(),
      'the two hand-written selects in verify-ownership.ts have drifted apart — a column added to '
        + 'one and not the other reads as null at whichever gate uses the other, and publishes',
    ).toEqual([...new Set(first)].sort())
  })

  it.each([...SOURCE_GATE_COLUMNS, ...GUIDELINE_COLUMNS])(
    'both selects name %s',
    (column) => {
      for (const [index, block] of blocks.entries()) {
        expect(
          block,
          `select #${index + 1} in ${VERIFY_OWNERSHIP} omits ${column}; it would arrive undefined, `
            + 'read as null, and publish',
        ).toContain(column)
      }
    },
  )
})

describe('the publish route names the columns its own gate reads', () => {
  it('carries the full source-gate column set', () => {
    const src = read(PUBLISH_ROUTE)
    const gateSelect = src
      .split('\n')
      .find((line) => line.includes('.select(') && line.includes('research_derived'))

    expect(gateSelect, `no gate select found in ${PUBLISH_ROUTE}`).toBeTruthy()
    for (const column of SOURCE_GATE_COLUMNS) {
      expect(
        gateSelect,
        `${PUBLISH_ROUTE} gate select omits ${column} — a missing value reads as null, and for `
          + 'created_at the grandfather branch then fails OPEN on a row it should refuse',
      ).toContain(column)
    }
  })
})
