/**
 * ENG-1842: the ad template library. One template per ad format, named as the ENG-1829 detector
 * labels them, so the library, the detector and the ENG-1830 concepts share one vocabulary.
 * Rules come from `02_Research/Ad-Formats_Research_v1_2026-11-03.md` (platform guidance + 7 ads
 * watched frame by frame): the product or the result is on screen inside the 0–3 s hook, the hook
 * is captioned from frame 0, and the ad closes on the product. 9:16, 15 s by default, cut-downs to 6 s.
 * Captions are burned in after the render; the video itself carries no text.
 */

export const AD_FORMAT_IDS = [
  'talking-head',
  'unboxing',
  'reaction',
  'before-and-after',
  'presenter',
  'motion',
  'versus',
  'problem',
  'reveal',
  'pov',
  'texture',
] as const

export type AdFormatId = (typeof AD_FORMAT_IDS)[number]

/** Brands cut one concept to 6–7 s, about 15 s and longer (research §3). Seedance 2.5 takes 4–30 s. */
export const AD_DURATION_MIN = 6
export const AD_DURATION_MAX = 20
export const AD_DURATION_DEFAULT = 15
/** Below this, a template keeps only its `cutdown` beats. */
export const AD_CUTDOWN_UNDER = 10
export const AD_RATIO = '9:16' as const

/** What a beat does for the ad. The ENG-1832 check looks for hook, offer and cta. */
export type AdBeatJob = 'hook' | 'problem' | 'demo' | 'proof' | 'offer' | 'cta'

/**
 * One moment of the ad, timed for a 15 second cut. Longer cuts stretch every beat evenly.
 * `line` is what is said, `onScreen` is the caption burned in later. Both take the placeholders
 * {product}, {problem}, {hook}, {offer}, {cta} and {claim}. `{claim|text}` says `text` when the brief has no
 * claim. Fixed lines never state a fact about the product: claims come from the brief (see plan-ad.ts).
 * `cutdown` beats are the ones a 6–9 s cut keeps.
 */
export type AdBeat = {
  startSec: number
  endSec: number
  job: AdBeatJob
  camera: string
  action: string
  line?: string
  onScreen?: string
  cutdown?: true
}

/**
 * Tag set A (Fish's pick, 4 Nov): what a template or style is good for. `any` in a category means it
 * works for every category; a filter on one category also returns the `any` entries.
 */
export const AD_CATEGORIES = ['skincare-beauty', 'food-drink', 'fashion-footwear', 'any'] as const
export type AdCategory = (typeof AD_CATEGORIES)[number]
/** `cold` = people new to the brand; `warm` = people who already know it. Offer-first suits warm. */
export const AD_AUDIENCES = ['cold', 'warm'] as const
export type AdAudience = (typeof AD_AUDIENCES)[number]
export const AD_PRODUCT_NEEDS = ['show-texture', 'show-result', 'explain-it', 'look-good'] as const
export type AdProductNeed = (typeof AD_PRODUCT_NEEDS)[number]

export type AdTemplateTags = {
  category: readonly AdCategory[]
  audience: readonly AdAudience[]
  needs: readonly AdProductNeed[]
}

export type AdTemplate = {
  id: AdFormatId
  name: string
  /** When to pick it, in one line. */
  bestFor: string
  /** Who is on screen. `none` templates are product only and carry no speech. */
  cast: 'one person' | 'two people' | 'hands only' | 'none'
  /** The Power Studio template it grows out of, when there is one. */
  basedOn: 'ugc_ad' | 'product_hero' | null
  /** Style ids that suit it. The first is the default. */
  styles: readonly string[]
  /** What the template is modelled on: an ad from the research note, or a named source. */
  evidence: string
  tags: AdTemplateTags
  beats: readonly AdBeat[]
}

export const AD_TEMPLATES: readonly AdTemplate[] = [
  {
    id: 'talking-head',
    name: 'Talking head',
    bestFor: 'One person tells the camera why they use it, product in hand from the first second.',
    cast: 'one person',
    basedOn: 'ugc_ad',
    styles: ['phone-ugc', 'golden-hour', 'green-screen'],
    evidence: 'Dunkin’ 21 s creator ad (product to camera by 2.5 s); TikTok: creators on screen, proposition in 3 s.',
    tags: { category: ['any'], audience: ['cold'], needs: ['explain-it'] },
    beats: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Handheld close-up.', action: 'They hold {product} up beside their face and lean into the camera.', line: '{hook}', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 6, job: 'problem', camera: 'Handheld medium shot.', action: 'They name the problem with a small shrug.', line: 'I was so done with {problem}.' },
      { startSec: 6, endSec: 10, job: 'demo', camera: 'Close-up on their hands.', action: 'They use {product} once.', line: 'This fixed it.', cutdown: true },
      { startSec: 10, endSec: 13, job: 'offer', camera: 'Medium shot.', action: 'They smile, product still in hand.', line: '{offer}', onScreen: '{offer}' },
      { startSec: 13, endSec: 15, job: 'cta', camera: 'Close-up.', action: 'They hold {product} out to the camera.', line: '{cta}', onScreen: '{cta}', cutdown: true },
    ],
  },
  {
    id: 'unboxing',
    name: 'Unboxing',
    bestFor: 'The parcel opens and the product comes out. Good for packaging people want to own.',
    cast: 'hands only',
    basedOn: 'ugc_ad',
    styles: ['desk-flatlay', 'phone-ugc'],
    evidence: 'Ken’s ENG-1828 pull (3 Nov 2026): "#sneaker #unboxing #jordans" trend post (317k plays). Title only: no unboxing ad watched.',
    tags: { category: ['fashion-footwear', 'skincare-beauty'], audience: ['cold'], needs: ['look-good'] },
    beats: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Top-down, the open box fills the frame.', action: 'Hands lift the lid and {product} is right there.', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 7, job: 'demo', camera: 'Top-down, slow push-in.', action: 'Hands lift out {product} and turn it to the camera.', cutdown: true },
      { startSec: 7, endSec: 11, job: 'proof', camera: 'Macro on the label and texture.', action: 'A thumb runs over the label and the finish.', onScreen: 'Made for {problem}' },
      { startSec: 11, endSec: 13, job: 'offer', camera: 'Top-down, everything laid out.', action: 'Hands set {product} beside the open box.', onScreen: '{offer}' },
      { startSec: 13, endSec: 15, job: 'cta', camera: 'Hold on the product.', action: 'One hand lifts {product} toward the camera.', onScreen: '{cta}', cutdown: true },
    ],
  },
  {
    id: 'reaction',
    name: 'Reaction',
    bestFor: 'A first try caught on camera. The face sells the result.',
    cast: 'one person',
    basedOn: 'ugc_ad',
    styles: ['phone-ugc', 'lo-fi-meme'],
    evidence: 'Runneth 2025: first-person and humour formats over-index among top spenders. No reaction ad watched.',
    tags: { category: ['food-drink', 'skincare-beauty'], audience: ['cold'], needs: ['show-result'] },
    beats: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Front camera, a little too close.', action: 'They stare at {product} in their hand, wide-eyed.', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 7, job: 'demo', camera: 'Handheld, follows their hands.', action: 'They try {product} for the first time.', line: 'Okay, first time trying this.', cutdown: true },
      { startSec: 7, endSec: 11, job: 'proof', camera: 'Snap zoom on their face.', action: 'They react, surprised, then laugh.', line: 'No way. Wait. No way.' },
      { startSec: 11, endSec: 13, job: 'offer', camera: 'Handheld medium shot.', action: 'They show the product to the camera.', line: '{offer}', onScreen: '{offer}' },
      { startSec: 13, endSec: 15, job: 'cta', camera: 'Front camera again.', action: 'They hold {product} out to the camera and nod.', line: '{cta}', onScreen: '{cta}', cutdown: true },
    ],
  },
  {
    id: 'before-and-after',
    name: 'Before and after',
    bestFor: 'A visible change: skin, hair, a room, a stain. The result shows in the hook, then how.',
    cast: 'one person',
    basedOn: 'ugc_ad',
    styles: ['matched-cut', 'phone-ugc'],
    evidence: 'La Roche-Posay 15 s (result faces + benefit headline at 0 s). Beauty write-ups disagree on before and after, so test it.',
    tags: { category: ['skincare-beauty'], audience: ['cold'], needs: ['show-result'] },
    beats: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Close-up, after framing.', action: 'The finished result: {problem} gone, good light.', line: '{hook}', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 6, job: 'problem', camera: 'Same framing, cooler light.', action: 'Cut back to before: {problem}, unflattering light.', onScreen: 'Before' },
      { startSec: 6, endSec: 10, job: 'demo', camera: 'Close-up on hands.', action: 'They use {product} once, calm and quick.', cutdown: true },
      { startSec: 10, endSec: 13, job: 'proof', camera: 'Same framing as the opening shot.', action: 'Back to the result, clearly better, in better light.', onScreen: 'After' },
      { startSec: 13, endSec: 15, job: 'cta', camera: 'Medium shot.', action: 'They smile and hold {product} up to the camera.', line: '{offer}. {cta}', onScreen: '{offer}. {cta}', cutdown: true },
    ],
  },
  {
    id: 'presenter',
    name: 'Presenter',
    bestFor: 'A host gives three quick reasons. Good for products that need a little explaining.',
    cast: 'one person',
    basedOn: 'ugc_ad',
    styles: ['clean-studio', 'green-screen', 'golden-hour'],
    evidence: 'Allbirds 34 s show-and-tell review (shoe held to camera, feature by feature); Google ABCD: on-screen talent.',
    tags: { category: ['any'], audience: ['cold', 'warm'], needs: ['explain-it'] },
    beats: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Medium shot, eye level.', action: 'They hold {product} close to the lens.', line: '{hook}', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 6, job: 'demo', camera: 'Close-up on the product in their hands.', action: 'They point at one detail.', line: 'One: it fixes {problem}.', cutdown: true },
      { startSec: 6, endSec: 9, job: 'demo', camera: 'Turn the product to a second detail.', action: 'They show another side of it.', line: 'Two: {claim|look at this}.' },
      { startSec: 9, endSec: 12, job: 'offer', camera: 'Back to the medium shot.', action: 'They hold up three fingers.', line: 'Three: {offer}.', onScreen: '{offer}' },
      { startSec: 12, endSec: 15, job: 'cta', camera: 'Push-in to a close-up.', action: 'They hold {product} out to the camera.', line: '{cta}', onScreen: '{cta}', cutdown: true },
    ],
  },
  {
    id: 'motion',
    name: 'Motion',
    bestFor: 'No person. The product moves and the headline sells it. The easy short cut-down for any brand.',
    cast: 'none',
    basedOn: 'product_hero',
    styles: ['bold-motion', 'clean-studio'],
    evidence: 'Allbirds 6 s (headline + colourway swaps); La Roche-Posay 6–7 s cut-downs.',
    tags: { category: ['any'], audience: ['warm'], needs: ['look-good'] },
    beats: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Fast push-in to a hero shot.', action: '{product} lands in frame with a bounce.', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 7, job: 'demo', camera: 'Orbit around the product.', action: 'The product turns slowly, light sweeps across the label.' },
      { startSec: 7, endSec: 11, job: 'proof', camera: 'Quick cuts between three close details.', action: 'Three close details of the product, each for one beat.', onScreen: 'For {problem}', cutdown: true },
      { startSec: 11, endSec: 13, job: 'offer', camera: 'Pull back to a hero shot.', action: 'The product stands centre frame on a clean surface.', onScreen: '{offer}' },
      { startSec: 13, endSec: 15, job: 'cta', camera: 'Hold, then a small push-in.', action: 'The product holds still. Only the light moves.', onScreen: '{cta}', cutdown: true },
    ],
  },
  {
    id: 'versus',
    name: 'Versus',
    bestFor: 'Ours against the usual way. Name the old way, never a rival brand.',
    cast: 'one person',
    basedOn: 'ugc_ad',
    styles: ['matched-cut', 'phone-ugc'],
    evidence: 'Comparison ads (Aura Ads format list). No versus ad watched.',
    tags: { category: ['any'], audience: ['cold'], needs: ['explain-it'] },
    beats: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Handheld medium shot.', action: 'They hold the old thing in one hand and {product} in the other.', line: '{hook}', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 7, job: 'problem', camera: 'Close-up on the old thing.', action: 'They use the old way and it goes wrong.', line: 'This one? {problem}.' },
      { startSec: 7, endSec: 11, job: 'demo', camera: 'Close-up on {product}.', action: 'They use the product and it just works.', line: 'This one? Done.', cutdown: true },
      { startSec: 11, endSec: 13, job: 'offer', camera: 'Medium shot.', action: 'They drop the old thing out of frame.', line: '{offer}', onScreen: '{offer}' },
      { startSec: 13, endSec: 15, job: 'cta', camera: 'Close-up.', action: 'They hold {product} out to the camera.', line: '{cta}', onScreen: '{cta}', cutdown: true },
    ],
  },
  {
    id: 'problem',
    name: 'Problem',
    bestFor: 'The pain everyone knows, with the fix already in reach. The safest first angle to test.',
    cast: 'one person',
    basedOn: 'ugc_ad',
    styles: ['phone-ugc', 'lo-fi-meme'],
    evidence: 'TikTok: proposition in 3 s; The Ordinary 20 s (lo-fi, product in hand from frame 0).',
    tags: { category: ['any'], audience: ['cold'], needs: ['explain-it'] },
    beats: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Handheld, slightly chaotic.', action: 'They struggle with {problem} and reach for {product}.', line: '{hook}', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 6, job: 'problem', camera: 'Close-up on their face.', action: 'They sigh at the camera.', line: 'Every single day.' },
      { startSec: 6, endSec: 10, job: 'demo', camera: 'Push-in toward the product.', action: 'They use {product}.', line: 'Until this.', cutdown: true },
      { startSec: 10, endSec: 13, job: 'offer', camera: 'Medium shot, calm now.', action: 'They relax and smile.', line: '{offer}', onScreen: '{offer}' },
      { startSec: 13, endSec: 15, job: 'cta', camera: 'Close-up.', action: 'They hold {product} up to the camera.', line: '{cta}', onScreen: '{cta}', cutdown: true },
    ],
  },
  {
    id: 'reveal',
    name: 'Reveal',
    bestFor: 'Brand art first, then the pack on a bold colour. Good for launches and limited flavours.',
    cast: 'none',
    basedOn: 'product_hero',
    styles: ['bold-motion', 'clean-studio'],
    evidence: 'Death Wish Coffee 12 s (brand art out of black, pack on bold colour by 6 s, pack holds).',
    tags: { category: ['food-drink', 'fashion-footwear'], audience: ['warm'], needs: ['look-good'] },
    beats: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Extreme close-up, shallow focus.', action: 'The edge of {product} catches the light out of darkness.', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 7, job: 'demo', camera: 'Slow pull back.', action: 'The background floods with one bold brand colour and the product comes into full view.', cutdown: true },
      { startSec: 7, endSec: 11, job: 'proof', camera: 'Slow orbit.', action: 'The product turns to show its best side.', onScreen: 'For {problem}' },
      { startSec: 11, endSec: 13, job: 'offer', camera: 'Hero shot, centre frame.', action: 'The product holds still on the bold colour.', onScreen: '{offer}' },
      { startSec: 13, endSec: 15, job: 'cta', camera: 'Hold.', action: 'The product holds. Nothing else moves.', onScreen: '{cta}', cutdown: true },
    ],
  },
  {
    id: 'pov',
    name: 'POV',
    bestFor: 'A moment the viewer knows, captioned "pov: …", with the product saving it by second 3.',
    cast: 'one person',
    basedOn: 'ugc_ad',
    styles: ['phone-ugc', 'lo-fi-meme'],
    evidence: 'Dunkin’ 14 s ("pov: you snoozed the alarm but Dunkin’ has your back", product at 2.5 s, offer at the end); Runneth 2025: POV and diary formats. Ken’s ENG-1828 pull (3 Nov 2026, titles only): Dunkin’s TikTok "Sadly, we must draw the line somewhere." (100.7k plays) and the "Cinnamon Roll Lattes" trend (300k plays).',
    tags: { category: ['food-drink'], audience: ['cold'], needs: ['look-good'] },
    beats: [
      { startSec: 0, endSec: 2, job: 'hook', camera: 'Handheld, first person.', action: 'A familiar moment: {problem}. No one speaks.', onScreen: 'pov: {hook}', cutdown: true },
      { startSec: 2, endSec: 5, job: 'demo', camera: 'Handheld, close.', action: 'A hand grabs {product}.', cutdown: true },
      { startSec: 5, endSec: 9, job: 'proof', camera: 'Medium shot.', action: 'They use {product} and the moment turns around.' },
      { startSec: 9, endSec: 13, job: 'offer', camera: 'Close-up on the product.', action: 'They hold the product, relaxed now.', onScreen: '{offer}' },
      { startSec: 13, endSec: 15, job: 'cta', camera: 'Close-up.', action: 'They raise {product} to the camera.', onScreen: '{cta}', cutdown: true },
    ],
  },
  {
    id: 'texture',
    name: 'Texture',
    bestFor: 'Macro, satisfying, no talking. The product’s texture is the hero. Strong for skincare, food and drink.',
    cast: 'hands only',
    basedOn: 'product_hero',
    styles: ['clean-studio', 'desk-flatlay'],
    evidence: 'La Roche-Posay 15 s and The Ordinary 20 s (both use a texture macro); Ken’s ENG-1828 pull (3 Nov 2026, titles only): "Matcha, bubbles, and a little retinal magic" trend (3.9M plays) and On’s TikTok "Hellen Obiri and her daughter entering their ASMR era" (79.8k plays); Runneth 2025: ASMR and satisfying demos.',
    tags: { category: ['skincare-beauty', 'food-drink'], audience: ['cold'], needs: ['show-texture'] },
    beats: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Extreme macro.', action: 'A drop of {product} falls and spreads in slow motion.', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 7, job: 'demo', camera: 'Macro, shallow focus.', action: 'A fingertip presses into the texture and lifts away.' },
      { startSec: 7, endSec: 11, job: 'proof', camera: 'Close-up on skin or the surface.', action: 'The texture is worked in until it disappears.', onScreen: 'For {problem}', cutdown: true },
      { startSec: 11, endSec: 13, job: 'offer', camera: 'Pull back to the pack.', action: '{product} stands beside a last smear of texture.', onScreen: '{offer}' },
      { startSec: 13, endSec: 15, job: 'cta', camera: 'Hold on the pack.', action: 'A hand picks up {product}.', onScreen: '{cta}', cutdown: true },
    ],
  },
]

export function isAdFormatId(value: string): value is AdFormatId {
  return (AD_FORMAT_IDS as readonly string[]).includes(value)
}

/** Takes the id or the name, in any case, with spaces or dashes. */
export function findAdTemplate(idOrName: string): AdTemplate | null {
  const key = idOrName.trim().toLowerCase().replace(/[\s_]+/g, '-')
  return AD_TEMPLATES.find((template) => template.id === key || template.name.toLowerCase().replace(/\s+/g, '-') === key) ?? null
}
