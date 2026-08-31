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
/** Comments name the banned constructs on purpose; only real code may be judged. */
function strip(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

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
    expect(strip(source)).not.toMatch(pattern)
  })

  /**
   * ENG-427 review round 2, finding 4. A STATIC value import of `tesseract.js` runs at module load,
   * and `prepare-carousel-editable-export.ts` imports this file statically — so a lambda missing the
   * package entry would die with MODULE_NOT_FOUND at import, a 500, before the preflight could
   * produce its degrade. It would also make the "no node_modules" branch unreachable: a guard for a
   * case that could never arrive. The package must be pulled in dynamically, after the check passes.
   */
  it('imports tesseract.js only as a type, and loads it dynamically', () => {
    const code = strip(source)
    // Round 3, finding 2: the previous shape iterated regex matches and asserted INSIDE the loop,
    // so zero matches meant zero assertions — a static import written with double quotes, indented,
    // as `export … from`, or as `require('tesseract.js')` sailed through green. A guard that passes
    // by not matching is the third vacuous assertion this PR has produced.
    //
    // The specifier also appears as a filesystem PATH here (`join(nodeModules, 'tesseract.js')`,
    // and the runtime file list), which is legitimate — so only import POSITIONS are judged.
    const quoted = String.raw`['"]tesseract\.js['"]`
    const staticFrom = [...code.matchAll(new RegExp(String.raw`^([^\n]*?)\bfrom\s+${quoted}`, 'gm'))]
    expect(staticFrom.length).toBeGreaterThan(0)
    for (const [, statement] of staticFrom) {
      expect(
        /^\s*import\s+type\s/.test(statement),
        `only 'import type' may name tesseract.js statically, got: ${statement.trim()}`,
      ).toBe(true)
    }
    expect(code).not.toMatch(new RegExp(String.raw`require\(\s*${quoted}`))

    // And at least one of them must actually be the dynamic load.
    expect(code).toMatch(/import\(\s*'tesseract\.js'\s*\)/)
  })

  /**
   * The positive half. Banning constructs is only half a guard — without this, deleting the check
   * altogether would pass every assertion above.
   */
  it('still probes the real filesystem', () => {
    // Against the STRIPPED code, not the raw source. Review round 2 caught this assertion passing
    // vacuously: `process.cwd()` appears in the docblock explaining the ban, so deleting the entire
    // node_modules walk left it green — precisely the failure this test exists to prevent, inside
    // the test itself.
    const code = strip(source)
    expect(code).toMatch(/existsSync\(/)
    expect(code).toMatch(/process\.cwd\(\)/)
    expect(code).toMatch(/join\(/)
  })
})
