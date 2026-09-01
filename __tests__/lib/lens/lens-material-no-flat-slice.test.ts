/**
 * STRUCTURAL GUARD (U13 · ENG-257 / D7, KTD12): no fixed-length slice of lens material exists
 * in the files this unit converged.
 *
 * The defect this pins shut: the video storyboard's `<BRAND_VOICE>` slot was filled with
 * `brandContext.trim().slice(0, 800)` — a flat numeric-literal truncation of lens material that
 * cut mid-token and whose number moved with nothing. Bounds on lens material are now DERIVED
 * (`LENS_BRIEF_MAX_CHARS`, `LENS_DOCUMENT_MAX_CHARS`) and applied at a structure boundary
 * (`clampToBoundary`) or as a loud throw — never `.slice(0, <literal>)`.
 *
 * ─── Honest scope, stated plainly ───
 *
 * The scan flags `.slice(0, <numeric literal>)` — and its twins `.substring(0, <literal>)` and
 * `.substr(0, <literal>)` (round 2: a guard that names one spelling of an operation invites the
 * other two) — whose STATEMENT-LEVEL receiver expression names lens material
 * (lens/brand/brief/master/sample/voice/card, case-insensitive). Leading-dot continuation lines
 * are joined onto their receiver before matching (round 2: `brandContext\n  .trim()\n
 * .slice(0, 800)` put the receiver out of a same-line scan's sight), which keeps the guard
 * honest about what it can see:
 *   - it REDS on the planted original in all three spellings and in chained form (proven
 *     below), and
 *   - it stays GREEN on the legitimate numeric slices these files carry on non-lens values
 *     (`negativesList(...).slice(0, 240)`, a scene `title.slice(0, 90)` — proven below),
 * at the cost that lens material first laundered into a neutrally-named variable in a separate
 * statement escapes it. The behavioural tests on each converged path (brief budget, boundary
 * cut, document throw) are the second net under that gap.
 */
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** Every file U13 converged, plus the two lens-lib modules the bounds live in. */
const SCANNED_FILES = [
  'src/lib/agent/agent-tools.ts',
  'src/lib/agent/video/build-storyboard.ts',
  'src/lib/lens/lens-brief.ts',
  'src/lib/lens/lens-assembly.ts',
  'src/lib/brand/brand-brief.ts',
  'src/lib/brand/brand-identity.ts',
  'src/lib/clients/editorial-guideline-seeder.ts',
  'src/lib/clients/editorial-guideline-question-generator.ts',
  'src/lib/clients/interview-question-generator.ts',
  'src/lib/ai/prompt-safety.ts',
] as const

/** All three fixed-length head-take spellings: slice / substring / substr. */
const FLAT_SLICE = /\.(?:slice|substring|substr)\(\s*0\s*,\s*\d/g
const LENS_MATERIAL_TOKENS = /lens|brand|brief|master|sample|voice|card/i

/**
 * Join leading-dot continuation lines onto their receiver, so a chained
 * `receiver\n  .trim()\n  .slice(0, N)` is scanned as ONE statement line. Keyed on the NEXT
 * line starting with `.` (never on the previous line's last character), so a comment or string
 * that happens to end with `.` cannot splice unrelated text into a receiver window.
 */
function joinChainContinuations(source: string): string {
  return source.replace(/\n\s*(?=\.)/g, '')
}

/** `file:line` for every numeric-literal head-take whose statement receiver names lens material.
 *  (Line numbers are counted on the continuation-joined text — exact when the hit is not in a
 *  joined chain, the chain's first line otherwise.) */
function flatLensSlices(rawSource: string, label: string): string[] {
  const source = joinChainContinuations(rawSource)
  const violations: string[] = []
  FLAT_SLICE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = FLAT_SLICE.exec(source)) !== null) {
    const lineStart = source.lastIndexOf('\n', m.index) + 1
    const receiver = source.slice(lineStart, m.index)
    if (LENS_MATERIAL_TOKENS.test(receiver)) {
      const lineNo = source.slice(0, m.index).split('\n').length
      violations.push(`${label}:${lineNo} → ${receiver.trim()}${m[0]}…`)
    }
  }
  return violations
}

describe('no flat slice of lens material in the U13-converged files', () => {
  for (const file of SCANNED_FILES) {
    it(`${file} carries none`, () => {
      // A file deleted out from under this list used to surface as a bare ENOENT, which reads like a
      // broken test rather than a stale entry. `render-native-graphic.ts` was removed in #738 and
      // left main red exactly that way — the run that should have caught it was scoped to
      // `src/lib/lens` and this suite lives in the OTHER test tree.
      const path = resolve(process.cwd(), file)
      if (!existsSync(path)) {
        throw new Error(
          `${file} is in SCANNED_FILES but no longer exists — delete the entry if the file was removed on purpose, or restore the file.`,
        )
      }
      const source = readFileSync(path, 'utf8')
      expect(flatLensSlices(source, file)).toEqual([])
    })
  }

  // ─── Negative fixtures: one per conjunct of the predicate ───

  it('reds on the planted pre-U13 original (the receiver names lens material + numeric literal)', () => {
    const planted =
      "    brandContext?.trim() ? `<BRAND_VOICE>\\n${brandContext.trim().slice(0, 800)}\\n</BRAND_VOICE>` : '',"
    expect(flatLensSlices(planted, 'planted')).toHaveLength(1)
  })

  it('stays green on a numeric slice of NON-lens material — the scope is honest, not lax', () => {
    const legit = '  const avoid = negativesList({ visualStyle }).slice(0, 240)'
    expect(flatLensSlices(legit, 'legit')).toEqual([])
  })

  it('stays green on a DERIVED bound over lens material — the constant is the sanctioned shape', () => {
    const derived = '  clampToBoundary(brandContext, LENS_BRIEF_MAX_CHARS)'
    expect(flatLensSlices(derived, 'derived')).toEqual([])
  })

  // ─── Round-2 positive controls: the three evasions the same-line `.slice` scan missed ───

  it('reds on `.substring(0, <literal>)` of lens material', () => {
    const planted = '  const cut = brandVoice.substring(0, 800)'
    expect(flatLensSlices(planted, 'planted')).toHaveLength(1)
  })

  it('reds on `.substr(0, <literal>)` of lens material', () => {
    const planted = '  const cut = lensText.substr(0, 800)'
    expect(flatLensSlices(planted, 'planted')).toHaveLength(1)
  })

  it('reds on a receiver-on-previous-line chain — continuation lines are joined before matching', () => {
    const planted = '  const cut = brandContext\n    .trim()\n    .slice(0, 800)'
    expect(flatLensSlices(planted, 'planted')).toHaveLength(1)
  })

  // ─── Round-2 negative fixtures: one per widened conjunct ───

  it('stays green on `.substring` of NON-lens material', () => {
    const legit = '  const label = sceneTitle.substring(0, 90)'
    expect(flatLensSlices(legit, 'legit')).toEqual([])
  })

  it('stays green on a chained numeric slice of NON-lens material', () => {
    const legit = '  const avoid = negativesList({ visualStyle })\n    .slice(0, 240)'
    expect(flatLensSlices(legit, 'legit')).toEqual([])
  })

  it('stays green on a chained DERIVED bound over lens material', () => {
    const legit = '  const head = brandContext\n    .trim()\n    .slice(0, LENS_BRIEF_MAX_CHARS)'
    expect(flatLensSlices(legit, 'legit')).toEqual([])
  })
})
