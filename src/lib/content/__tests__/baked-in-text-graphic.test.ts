/**
 * Every generated graphic is ONE image with its lettering drawn in (2026-07-26, operator-directed).
 *
 * ── What changed and why ──
 * Both renderers used to produce BACKGROUND ART and then stamp the copy on top as opaque
 * brand-coloured cards — ENG-71's deliberate choice, because a text layer we compose ourselves is
 * always legible and always exactly the copy that was written.
 *
 * It is also why an operator who attached a hand-drawn doodle got a corporate infographic three
 * times running: the reference could only ever reach the art BEHIND the cards. So the model now
 * letters the copy itself, on every graphic, with no reference required and no verification step —
 * the operator weighed the risk of a misspelled headline against the look and chose the look.
 *
 * These assertions read the SOURCE rather than rendering an image, because what is being protected
 * is a structural decision: that no card composition survives anywhere in the graphic paths. A
 * behavioural test would pass just as happily with the cards quietly restored underneath.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const NATIVE = readFileSync(join(process.cwd(), 'src/lib/content/render-native-graphic.ts'), 'utf8')
const INFOGRAPHIC = readFileSync(join(process.cwd(), 'src/lib/content/infographic-image.ts'), 'utf8')
const PROMPTS = readFileSync(join(process.cwd(), 'src/lib/ai/infographic-prompts.ts'), 'utf8')

describe('the infographic path draws its own lettering', () => {
  it('uses the COMPLETE prompt, not the background-art one', () => {
    expect(INFOGRAPHIC).toMatch(/INFOGRAPHIC_COMPLETE_PROMPT\(/)
    // The old prompt asked for background art and reserved rectangles for the typesetter. Reaching
    // for it again would silently restore the cards.
    expect(INFOGRAPHIC).not.toMatch(/INFOGRAPHIC_FIELD_PROMPT\(/)
  })

  it('the complete prompt carries the copy VERBATIM and forbids paraphrase', () => {
    expect(PROMPTS).toMatch(/INFOGRAPHIC_COMPLETE_PROMPT/)
    expect(PROMPTS).toMatch(/reproduce every word EXACTLY as written/)
    expect(PROMPTS).toMatch(/Do not paraphrase, translate, shorten, or add words of your own/)
    // The whole point: typography is the design, not a layer over it.
    expect(PROMPTS).toMatch(/The typography IS the design/)
    expect(PROMPTS).toMatch(/Do not paint a background and drop plain rectangles of text on top/)
  })

  it('the overlay is called for the CREDIT ONLY', () => {
    expect(INFOGRAPHIC).toMatch(/creditOnly: true/)
  })

  it('the title band, accent bar and section cards are all behind that flag', () => {
    // Each of these is a piece of the retired composition. If any one escaped the guard it would
    // paint over the model's own layout — which is the exact defect being fixed.
    expect(INFOGRAPHIC).toMatch(/if \(layout\.titleZone\.h > 0 && !opts\.creditOnly\)/)
    expect(INFOGRAPHIC).toMatch(/if \(!opts\.creditOnly\) \{[\s\S]*?layout\.accentBar[\s\S]*?layout\.cards/)
  })

  it('the masthead credit is still OURS, not drawn by the model', () => {
    // A misspelled client name is a different order of mistake from a misspelled headline, and it
    // costs one small composite to be certain of.
    expect(INFOGRAPHIC).toMatch(/layout\.creditText/)
    expect(PROMPTS).toMatch(/Leave the very bottom edge clear/)
  })
})

describe('the carousel path draws its own lettering, unconditionally', () => {
  it('every slide takes the baked-in prompt — there is no style-reference branch left', () => {
    expect(NATIVE).toMatch(/NATIVE_IMAGE_WITH_TEXT_SYSTEM/)
    // The C2 branch and the flag that drove it are gone: baking is now the only path.
    expect(NATIVE).not.toMatch(/ctx\.styleReference/)
    expect(NATIVE).not.toMatch(/styleReference\?:/)
  })

  it('no text layer is composed over a slide any more', () => {
    expect(NATIVE).not.toMatch(/overlaySlideText\(/)
  })

  it('the background-art prompt is REMOVED, not merely unused', () => {
    // Leaving it in place would be an invitation to wire it back up, and it carries the exact
    // instruction ("never depict lettering") that this change exists to reverse.
    expect(NATIVE).not.toMatch(/NATIVE_IMAGE_SYSTEM/)
    expect(NATIVE).not.toMatch(/NO TEXT WHATSOEVER/)
  })

  it('the legibility gate is gone — the operator chose looks over the guarantee', () => {
    // Recorded deliberately: this is the one place the system can now ship a typo unattended.
    expect(NATIVE).not.toMatch(/textIsLegible/)
    expect(NATIVE).toMatch(/can misspell them, and nothing now catches that before it ships/)
  })

  it('a prompt-generation failure still yields a usable prompt rather than failing the slide', () => {
    expect(NATIVE).toMatch(/hand-lettered into the artwork/)
  })
})
