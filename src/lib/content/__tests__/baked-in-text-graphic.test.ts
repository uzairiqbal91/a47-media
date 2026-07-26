/**
 * ENG-176 C2 (Option A) — lettering baked into the illustration, gated on legibility.
 *
 * The default graphic path is "AI background art + opaque brand-colour text boxes" (ENG-71), chosen
 * because a text layer we compose ourselves is ALWAYS legible. On 2026-07-26 an operator attached a
 * hand-drawn doodle as a style reference and got a corporate red infographic: the reference could
 * only reach the background, while the blocks on top came from the brand palette.
 *
 * Option A is the other architecture — one illustration with the lettering drawn into it. Its honest
 * cost is that diffusion models garble text, so it is GATED: a failed legibility check falls back to
 * the overlay, which is worse-looking and always readable. These tests assert the branch, the gate,
 * and — most importantly — that the gate fails SAFE.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SOURCE = readFileSync(
  join(process.cwd(), 'src/lib/content/render-native-graphic.ts'),
  'utf8',
)

describe('C2 — the baked-in path is taken only for an operator style reference', () => {
  it('the flag comes from AD-HOC references, not the client\'s standing brand references', () => {
    // Brand references are the client's permanent look, which the overlay composition is already
    // built around. Only a reference attached to THIS run means "match this style".
    expect(SOURCE).toMatch(/styleReference:\s*adHocReferences\.length > 0/)
  })

  it('the render branches on it, and the overlay remains the fallback arm', () => {
    expect(SOURCE).toMatch(/if \(ctx\.styleReference\)/)
    // The overlay is reached whenever `composed` is still unset — i.e. the baked path was not taken
    // OR did not survive the gate.
    expect(SOURCE).toMatch(/if \(!composed\)/)
    expect(SOURCE).toMatch(/composed = await overlaySlideText\(/)
  })
})

describe('C2 — the two prompts are exact inverses, and that is the point', () => {
  it('the default prompt still forbids lettering', () => {
    expect(SOURCE).toMatch(/NO TEXT WHATSOEVER/)
    expect(SOURCE).toMatch(/IGNORE any text or lettering that appears in the reference images/)
  })

  it('the baked-in prompt REQUIRES the headline verbatim, in the reference\'s lettering', () => {
    expect(SOURCE).toMatch(/NATIVE_IMAGE_WITH_TEXT_SYSTEM/)
    expect(SOURCE).toMatch(/The headline text MUST appear in the image/)
    expect(SOURCE).toMatch(/spelled EXACTLY as given/)
    // …and it must NOT carry the default's "never depict lettering" instruction, which would make
    // the whole path self-defeating.
    const baked = SOURCE.slice(SOURCE.indexOf('NATIVE_IMAGE_WITH_TEXT_SYSTEM'))
    const bakedPrompt = baked.slice(0, baked.indexOf('`', baked.indexOf('Rules:')))
    expect(bakedPrompt).not.toMatch(/NO TEXT WHATSOEVER/)
  })
})

describe('C2 — the legibility gate fails SAFE', () => {
  /** The gate's body, isolated so the assertions cannot accidentally match elsewhere. */
  const gate = SOURCE.slice(
    SOURCE.indexOf('async function textIsLegible'),
    SOURCE.indexOf('async function textIsLegible') + 1200,
  )

  it('an error or an unparseable answer counts as a FAILURE, not a pass', () => {
    // Failing open would defeat the entire gate: a vision-model outage would start shipping garbled
    // graphics that nothing checked.
    expect(gate).toMatch(/catch\s*\{\s*return false/)
  })

  it('only an explicit PASS passes', () => {
    expect(gate).toMatch(/PASS\\b\/i\.test\(verdict\)/)
  })

  it('the check is asked for one word at temperature 0, so the verdict is stable', () => {
    expect(gate).toMatch(/maxTokens:\s*8/)
    expect(gate).toMatch(/temperature:\s*0/)
  })

  it('a failed check is logged, so a silent downgrade is visible in the logs', () => {
    expect(SOURCE).toMatch(/failed the legibility check/)
  })

  it('a throw anywhere on the baked path is non-fatal — the overlay still runs', () => {
    const branch = SOURCE.slice(SOURCE.indexOf('if (ctx.styleReference)'))
    expect(branch.slice(0, 2000)).toMatch(/catch \(err\)/)
    expect(branch.slice(0, 2000)).toMatch(/using the overlay/)
  })
})
