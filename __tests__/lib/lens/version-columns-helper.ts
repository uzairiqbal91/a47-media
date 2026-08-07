/**
 * Shared reader for `approved-lens.ts`'s VERSION_COLUMNS literal (U12 review · ENG-256).
 *
 * Two suites pin properties of the resolver's shared column list — `writer-constraints.test.ts`
 * (every required writer column is named) and `fidelity-sample.test.ts` (the assembly's
 * `lens_type`/`json_payload` precondition rides the list). Each used to carry its own regex copy
 * of the extraction; a drift in one silently weakened that suite's pin while the other stayed
 * green. ONE parser, used by both, so the extraction can only break loudly and for everyone.
 *
 * Returns WHOLE column tokens (split on commas, trimmed) — the repo lesson stands: a substring
 * `toContain('id')` is satisfied from inside `writer_forbid_body_questions`, so callers must
 * compare tokens, never substrings. Throws when the literal can no longer be found, because a
 * helper returning `[]` would turn every caller's assertions vacuous at once.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export function readApprovedLensVersionColumns(): string[] {
  const src = readFileSync(join(process.cwd(), 'src/lib/lens/approved-lens.ts'), 'utf8')
  const match = src.match(/const VERSION_COLUMNS =\s*\n?\s*'([^']*)'/)
  if (!match) {
    throw new Error(
      'VERSION_COLUMNS is no longer a single string literal in approved-lens.ts — update version-columns-helper.ts alongside it',
    )
  }
  return match[1]
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean)
}
