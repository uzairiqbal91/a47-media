/**
 * ENG-1944: every plan_ad brief we can build without `shots`, hashed per template and style.
 * `plan-ad-baseline.json` is the hash of every plan without `shots`. It moved for the ENG-1960
 * sound lines and again for ENG-1951 (30 s talking head and presenter, slideshow, image, `medium`).
 * A later prompt change has to update it on purpose.
 * The label rule and caption trim in this branch move every hash. That update is intended.
 * Talking-template pacing, lower-third captions for a person, the front-of-pack label line,
 * and product-name sanitization move every hash again. That update is intended.
 * Distinct lines (no repeated sentences, pack text not spoken) move the speaking templates again.
 * Product-grounded lines, with no invented "stay with me" filler, move those hashes once more.
 * ENG-2015 part 4: the plan check's own report (`planCheck` and the "Plan check" notes) is left out of
 * the hash, so the baseline moves only where the check's one fix changed the captions: the spoken
 * templates (talking head, reaction, presenter, versus, problem), whose middle beats were spoken with no caption.
 * ENG-2070 items 5 and 6: the slideshow and image shots no longer ask for room for a headline or an offer,
 * and the image plan notes that its captions are not added. That moves the slideshow and image hashes.
 * ENG-2072: the texture beats and the H6 opening are worded for any product (skincare wording moves behind
 * `category: 'skincare-beauty'`), and unboxing no longer assumes a box. H6 is planned on every template here,
 * so every video hash moves; outside texture, unboxing and H6 no plan changed (checked against staging 516b7a6ac).
 * ENG-2072, storytime and routine: four new rows. H8 now pairs with both, and the "go to 30 s" note lists them,
 * so the H8 pairing note and the 20 s cap note change on the other templates. No prompt, beat or caption of an
 * existing template changed (checked old against new with the notes left out).
 * ENG-2210: the sound line names each style's own music, and the plan gains `music`. Every video hash moves;
 * with the sound line and `music` left out, all 10,879 plans checked (every template, style, pattern, goal,
 * ad and Reel) matched staging b59c5afc exactly.
 * ENG-2291: the style music is a mood only (no instruments, no tempo). Every video hash moves; with every
 * style's music set to one line, the digests matched staging before the change exactly.
 */
import { createHash } from 'node:crypto'
import { AD_TEMPLATES } from '@/lib/ads/ad-templates'
import { AD_GOALS, AD_HOOK_PATTERN_IDS } from '@/lib/ads/ad-hooks'
import { planAd, type AdBrief } from '@/lib/ads/plan-ad'

const FULL = {
  product: 'Glow Serum',
  problem: 'dull skin',
  hook: 'pov: my skin finally glows',
  offer: '20% off this week',
  cta: 'Tap to shop',
  claim: 'Made with vitamin C',
  person: 'A woman in her thirties, short dark hair',
  styleSetId: '00000000-0000-4000-8000-000000000001',
} as const

function withoutPlanCheckReport(result: ReturnType<typeof planAd>): unknown {
  if (!result.ok || result.plan.medium !== 'video' || !result.plan.planCheck) return result
  const { planCheck: _planCheck, ...plan } = result.plan
  return { ...result, plan: { ...plan, notes: plan.notes.filter((note) => !note.startsWith('Plan check')) } }
}

export function planAdBaselineDigests(): Record<string, string> {
  const digests: Record<string, string> = {}
  for (const template of AD_TEMPLATES) {
    for (const style of template.styles) {
      const hash = createHash('sha256')
      for (const hookPattern of [undefined, ...AD_HOOK_PATTERN_IDS]) {
        for (const durationSec of [undefined, 6, 9, 10, 15, 20]) {
          for (const goal of [undefined, ...AD_GOALS]) {
            for (const full of [true, false]) {
              for (const images of [false, true]) {
                const brief: AdBrief = {
                  template: template.id,
                  style,
                  product: FULL.product,
                  ...(full ? FULL : {}),
                  ...(goal ? { goal } : {}),
                  ...(hookPattern ? { hookPattern } : {}),
                  ...(durationSec ? { durationSec } : {}),
                  ...(images ? { personImage: true, productImage: true } : {}),
                }
                hash.update(JSON.stringify(withoutPlanCheckReport(planAd(brief))))
              }
            }
          }
        }
      }
      digests[`${template.id}/${style}`] = hash.digest('hex').slice(0, 32)
    }
  }
  return digests
}
