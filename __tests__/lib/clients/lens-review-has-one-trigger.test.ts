import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * ENG-477 — a lens review starts when a HUMAN asks for one. Nothing else starts it.
 *
 * ─── Why this is a whole-codebase assertion and not three edits ───
 *
 * The reported bug — *"why does the lens review screen come up again? I did not make any changes to
 * the lens"* — had **three** independent causes, and removing the two obvious ones did not fix it:
 *
 *   1. `onboarding-lens-chain.ts` queued a review after generating the first Master Lens.
 *   2. `master-lens/generate` queued one after every generation.
 *   3. `guideline-regen.ts` queued one after every rules rebuild — and the onboarding chain rebuilds
 *      the rules from that same first lens (R14), so this fired during onboarding too.
 *
 * The third survived the first two fixes and would have shipped the bug intact. Hence a test that
 * counts CALLERS across the whole source tree rather than asserting three specific files behave: the
 * defect was never one call site, it was that there was no rule about how many there should be.
 */

const ALLOWED_CALLERS = [
  // The operator's explicit "Review now" — the only way a review begins.
  'src/app/api/clients/[workspaceId]/lens-review/route.ts',
]

const ROOTS = ['src']
const SKIP = new Set(['node_modules', '.next', 'dist', '__tests__'])

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full)
  }
  return out
}

const sourceFiles = ROOTS.flatMap((r) => walk(join(process.cwd(), r))).map((f) =>
  f.slice(process.cwd().length + 1),
)

describe('exactly one thing starts a lens review', () => {
  it('the scan actually reaches the codebase', () => {
    // Guards the guard: an allowlist over an empty file set is vacuously true.
    expect(sourceFiles.length).toBeGreaterThan(500)
    for (const f of ALLOWED_CALLERS) {
      expect(sourceFiles, `${f} must be reachable by the scan`).toContain(f)
    }
  })

  it('only the operator-triggered route calls enqueueLensReview', () => {
    const callers = sourceFiles.filter((f) => {
      const src = readFileSync(join(process.cwd(), f), 'utf8')
      // The definition and the barrel that re-exports it are not callers.
      if (f === 'src/lib/clients/enqueue-lens-review.ts') return false
      return /enqueueLensReview\s*\(/.test(src)
    })

    expect(callers.sort()).toEqual([...ALLOWED_CALLERS].sort())
  })

  it('the three removed triggers stay removed', () => {
    // Named individually as well, so a failure says WHICH one came back rather than only that the
    // count moved. Each of these queued a review for a document no human had touched.
    for (const file of [
      'src/workflows/onboarding-lens-chain.ts',
      'src/workflows/guideline-regen.ts',
      'src/app/api/clients/[workspaceId]/master-lens/generate/route.ts',
    ]) {
      const src = readFileSync(join(process.cwd(), file), 'utf8')
      expect(/enqueueLensReview\s*\(/.test(src), `${file} must not start a review`).toBe(false)
    }
  })
})
