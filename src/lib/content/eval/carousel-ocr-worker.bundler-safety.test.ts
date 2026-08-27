import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const SOURCE_PATH = join(process.cwd(), 'src/lib/content/eval/carousel-ocr-worker.ts')

/**
 * ENG-427 — the preflight must not ask the BUNDLER a question it will answer at build time.
 *
 * The first version of the runtime check used `createRequire(import.meta.url).resolve('tesseract.js')`.
 * Turbopack compiled that entire expression down to its own numeric module id: the built chunk read
 * `dirname(652552)`, which throws a TypeError that the function's own catch swallowed. The preflight
 * could therefore never return ok — in ANY environment — and reported a reason that pointed nowhere
 * near the truth. OCR was "correctly" disabled by pure accident.
 *
 * Its unit tests all passed, and could not have failed: Vitest runs the source unbundled, so the
 * construct that breaks is the one thing a unit test cannot observe. Only reading the built output
 * catches it, and building takes minutes.
 *
 * So the property is pinned on the SOURCE instead. Every construct below is one a bundler resolves
 * or rewrites at build time; none of them can appear in a file whose whole job is to answer a
 * question about the deployed filesystem. `existsSync` on a `join`ed string literal is invisible to
 * a bundler, which is exactly why the check is written that way.
 */
describe('carousel-ocr-worker is bundler-safe', () => {
  const source = readFileSync(SOURCE_PATH, 'utf8')

  it.each([
    ['import.meta.url', /import\.meta\.url/],
    ['createRequire', /createRequire/],
    ['require.resolve', /require\s*\.\s*resolve/],
    ['__dirname', /__dirname/],
    ['__filename', /__filename/],
  ])('does not resolve paths through %s', (_label, pattern) => {
    // Strip comments first: the docblock NAMES these constructs to explain why they are banned,
    // and a check that cannot tell an explanation from a use would forbid documenting the bug.
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1')
    expect(code).not.toMatch(pattern)
  })

  /**
   * The positive half. Banning constructs is only half a guard — without this, deleting the check
   * altogether would pass every assertion above.
   */
  it('still probes the real filesystem', () => {
    expect(source).toMatch(/existsSync\(/)
    expect(source).toMatch(/process\.cwd\(\)/)
  })
})
