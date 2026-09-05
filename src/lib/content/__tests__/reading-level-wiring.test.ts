/**
 * ENG-391 — the reading-level measurement must be WIRED, at the RIGHT SEAM.
 *
 * `reading-level.test.ts` proves the measure is correct. This proves the pipeline calls it, and —
 * the part that can silently rot — that it measures the FINAL body rather than an earlier draft.
 *
 * That ordering is not a stylistic preference. `pipeline.ts` carries a standing warning at the
 * enforcement seam: the §15 verdict used to be taken there, and it was the wrong seam because the
 * article-requirements repair below rewrites the same body, so "a verdict taken here describes text
 * that never shipped". A reading level taken there would describe the same text that never shipped.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const SRC = readFileSync(resolve(process.cwd(), 'src/lib/automation/pipeline.ts'), 'utf8')

describe('the measurement is wired into the pipeline', () => {
  it('imports the measure', () => {
    expect(SRC).toMatch(/import\s*\{[^}]*\breadingLevel\b[^}]*\}\s*from\s*'@\/lib\/content\/reading-level'/)
  })

  it('CALLS it — an import alone measures nothing', () => {
    expect(SRC).toMatch(/shippedReadingLevel\s*=\s*judgedBody\s*\?\s*readingLevel\(judgedBody\)/)
  })

  it('measures `judgedBody`, the body §15 also judges — not an earlier draft', () => {
    // If this ever becomes `bodyForFilter` or `resolvedBody.body`, it is measuring pre-repair text.
    expect(SRC).toMatch(/readingLevel\(judgedBody\)/)
    expect(SRC).not.toMatch(/readingLevel\(bodyForFilter\)/)
  })

  it('runs AFTER the constraint-enforcement seam, which rewrites the body', () => {
    const enforcement = SRC.indexOf('const enforcement = await enforceConstraints({')
    const measure = SRC.indexOf('shippedReadingLevel = judgedBody')
    expect(enforcement).toBeGreaterThan(-1)
    expect(measure).toBeGreaterThan(-1)
    expect(measure, 'measuring before enforcement describes text that never shipped').toBeGreaterThan(enforcement)
  })

  it('the measured value reaches the persisted diagnostics', () => {
    expect(SRC).toMatch(/writer_diagnostics:\s*diagnosticsWithReadingLevel/)
    expect(SRC).toMatch(/readingLevel:\s*shippedReadingLevel/)
  })

  it('a run with no resolvable body persists no reading level, rather than a zero', () => {
    // A zero would read as "the simplest possible prose" and pollute any later study. The variable
    // starts null and the spread is conditional on it.
    expect(SRC).toMatch(/let shippedReadingLevel: ReadingLevel \| null = null/)
    expect(SRC).toMatch(/\.\.\.\(shippedReadingLevel \? \{ readingLevel: shippedReadingLevel \} : \{\}\)/)
  })

  it('nothing gates on it — it is recorded, never read as a precondition', () => {
    // `runs.metadata` is client-writable, so this must stay advisory. Any `if` on the value would
    // be a gate on forgeable data.
    expect(SRC).not.toMatch(/if\s*\([^)]*shippedReadingLevel[^)]*(charsPerWord|longWordShare)/)
  })
})
