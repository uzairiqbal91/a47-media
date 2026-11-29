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
  'storytime',
  'routine',
  'tutorial',
  'slideshow',
  'image',
] as const

export type AdFormatId = (typeof AD_FORMAT_IDS)[number]

/**
 * Brands cut one concept to 6–7 s, about 15 s and longer (research §3). Seedance 2.5 renders one clip
 * of 4–30 s, so 30 s is the most any template plans (ENG-1951). Most templates stop at 20 s; a template
 * with a `long` beat list (talking head, presenter) goes to 30 s, the length of the strongest skincare
 * ads in Ken's ENG-1881 pull. A longer ask is planned at 30 s. Nothing is stitched on.
 */
export const AD_DURATION_MIN = 6
export const AD_DURATION_MAX = 30
export const AD_DURATION_DEFAULT = 15
/** The cap for a template with no `long` beat list. */
export const AD_TEMPLATE_MAX_DEFAULT = 20
/** Above this, a template with a `long` beat list uses it instead of stretching the 15 s beats. */
export const AD_LONG_OVER = 20
/** Below this, a template keeps only its `cutdown` beats. */
export const AD_CUTDOWN_UNDER = 10
export const AD_RATIO = '9:16' as const

/**
 * What a beat does for the ad. The ENG-1832 check looks for hook, offer and cta in an ad. A Reel
 * (ENG-2037) uses promise, rehook, payoff, send and loop in place of the offer and the cta.
 */
export type AdBeatJob = 'hook' | 'problem' | 'demo' | 'proof' | 'offer' | 'cta' | 'promise' | 'rehook' | 'payoff' | 'send' | 'loop'

/**
 * `ad` is a paid ad that sells (offer, then call to action). `reel` is an organic faceless Reel that has
 * to be watched to the end and sent to a friend (ENG-2037, research ENG-2020). Default `ad`.
 */
export const AD_MODES = ['ad', 'reel'] as const
export type AdMode = (typeof AD_MODES)[number]

/** The Week 46 sprint rule for Reels: 15 to 20 seconds. The research found 15–22 s did best. */
export const REEL_DURATION_MIN = 15
export const REEL_DURATION_MAX = 20

/**
 * The second-by-second Reel, timed for 20 s (ENG-2020 recipe). Nothing runs longer than 3 s, so
 * something changes every 3 to 5 seconds. `from` names the template beats whose camera and action this
 * beat borrows, first match wins, so a texture Reel stays macro and a POV Reel stays first person.
 * `loop` reuses the hook's shot so the last frame runs back into the first.
 */
export type ReelBeat = {
  startSec: number
  endSec: number
  job: AdBeatJob
  from: readonly AdBeatJob[]
  /** Added after the borrowed action. */
  direction: string
  line?: string
  onScreen?: string
  /**
   * ENG-2137: with no caption of its own, the caption before stays on screen through this beat, so a
   * Reel is captioned for most of its length (the plan check wants over half) without a made-up line.
   */
  holds?: true
}

export const REEL_BEATS: readonly ReelBeat[] = [
  { startSec: 0, endSec: 2, job: 'hook', from: ['hook'], direction: 'Start mid-action. No logo, no empty shot.', line: '{hook}', onScreen: '{hook}' },
  { startSec: 2, endSec: 4, job: 'promise', from: ['problem', 'demo'], direction: 'A new angle.', line: '{promise}', onScreen: '{promise}' },
  { startSec: 4, endSec: 7, job: 'demo', from: ['demo', 'proof'], direction: 'Cut closer. The first small payoff.', onScreen: '{problem}', holds: true },
  { startSec: 7, endSec: 10, job: 'rehook', from: ['proof', 'demo', 'problem'], direction: 'A quick zoom or a new angle.', line: '{rehook}', onScreen: '{rehook}' },
  { startSec: 10, endSec: 13, job: 'demo', from: ['demo', 'offer', 'proof'], direction: 'Build to the best moment.', holds: true },
  { startSec: 13, endSec: 16, job: 'payoff', from: ['proof', 'offer', 'demo'], direction: 'The best moment of the video, the one the promise set up. A zoom or a sound lands on it.' },
  { startSec: 16, endSec: 19, job: 'send', from: ['cta', 'offer'], direction: 'Hold on the finished result.', line: '{send}', onScreen: '{send}' },
  { startSec: 19, endSec: 20, job: 'loop', from: ['hook'], direction: 'Ends on the same framing as the opening shot, so the end runs straight back into the start.' },
]

/** The three Reel lines a brief can leave out: what the viewer gets for staying, the reopening line and the send line. */
export type ReelLines = { promise: string; rehook: string; send: string }

/**
 * Reel lines when the brief gives none and the template has none of its own. They promise nothing about
 * the product. Every template in the library carries its own `reelLines` (ENG-2072), so these are the
 * last fallback.
 */
export const REEL_DEFAULT_LINES: ReelLines = {
  promise: 'Watch till the end.',
  rehook: 'But this is the part nobody does.',
  send: 'Send this to someone who needs to see it.',
}

/** A shot only a Reel uses: a camera and an action, no line and no caption. */
export type AdReelShot = { camera: string; action: string }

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
/** ENG-2283: `none` is a product sold with no pack (a loaf, a plant), so the prompt asks for no label or pack shot. */
export const AD_PACKAGING = ['pack', 'none'] as const
export type AdPackaging = (typeof AD_PACKAGING)[number]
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
  cast: AdCast
  /** The Power Studio template it grows out of, when there is one. */
  basedOn: 'ugc_ad' | 'product_hero' | null
  /** Style ids that suit it. The first is the default. */
  styles: readonly string[]
  /** What the template is modelled on: an ad from the research note, or a named source. */
  evidence: string
  tags: AdTemplateTags
  beats: readonly AdBeat[]
  /**
   * The beats for a cut over 20 s, timed for 30 s (ENG-1951). A template without one stops at 20 s.
   * Same rules as `beats`: hook first, cta last, no fixed line states a fact about the product.
   */
  long?: readonly AdBeat[]
  /** One rule for the whole prompt, after the beats. The slideshow uses it to forbid motion. */
  rule?: string
  /** Replaces the style's camera line when the template cannot move the camera (the slideshow, the image). */
  camera?: string
  /**
   * ENG-2072: this template's own Reel stand-in lines, used when the brief gives none. Like every fixed
   * line they state no fact about the product. Wording signed by Fish, 17 Nov 2026
   * (`04_Design/Video-Guideline_Default-Structures_v1_2026-11-17.md` §5).
   */
  reelLines?: ReelLines
  /**
   * ENG-2072: shots only a Reel uses. A Reel has seven beats before the loop and a template has five,
   * so two would repeat an action. The first lands on the rehook (a closer look or a new angle), the
   * second on the payoff (the best moment).
   */
  reelShots?: readonly AdReelShot[]
  /**
   * ENG-2072: the beats and Reel shots reworded for one product category. `beats` is the wording for any
   * product; a category listed here replaces it when the brief names that category (`adTemplateForCategory`).
   */
  byCategory?: Partial<Record<AdCategory, { beats: readonly AdBeat[]; reelShots?: readonly AdReelShot[] }>>
  /**
   * ENG-2072: the six Reel shots between the hook and the loop, in order: promise, demo, rehook, demo,
   * payoff, send. A template whose own beats map onto the Reel one for one (storytime, routine) names
   * them here instead of letting the Reel borrow by job. The hook and the loop still come from `beats`.
   */
  reelMiddle?: readonly AdReelShot[]
  /** No one speaks, even with a person on screen: the story is told by the captions (storytime). */
  wordless?: true
  /** Replaces "Same face and clothes in every moment." in the cast line of a one-person template. */
  castNote?: string
  /** `image` plans one still through start_image instead of a video (ENG-1951). Unset means video. */
  medium?: 'image'
  /** The one frame of an image template: what is in it, and its captions (added by the person in an editor; ENG-2070). */
  still?: {
    action: string
    captions: readonly { slot: 'headline' | 'offer' | 'cta'; text: string }[]
  }
}

/**
 * Detector labels (ENG-1829) that are not formats of their own. `ugc-creator` is a creator talking to
 * their phone, which is the talking head in the phone UGC style. plan_ad says what it mapped to.
 */
export const AD_FORMAT_ALIASES: Readonly<Record<string, { template: AdFormatId; style: string; note: string }>> = {
  'ugc-creator': {
    template: 'talking-head',
    style: 'phone-ugc',
    note: 'ugc-creator is the detector’s label for a creator talking to their phone. Planned as talking-head in phone-ugc.',
  },
}

/** Image ads keep the library's 9:16 (Stories, Reels). Square is the feed crop: pass shape Square to start_image. */
export const AD_IMAGE_SHAPE = 'Portrait' as const
export const AD_IMAGE_QUALITY = 'High' as const

export const AD_TEMPLATES: readonly AdTemplate[] = [
  {
    id: 'talking-head',
    reelLines: { promise: 'Give me ten seconds on this.', rehook: 'Here’s the part I didn’t expect.', send: 'Send this to the friend who keeps asking.' },
    reelShots: [
      { camera: 'Close-up on the product in their hand.', action: 'They turn {product} so the front faces the camera.' },
      { camera: 'Handheld close-up.', action: 'They look at {product}, then back at the camera, and grin.' },
    ],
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
    // The 30 s testimonial shape from Ken's ENG-1881 pull (skincare testimonial pick 45 s, medicube 56 s): the story gets room, the claims do not.
    long: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Handheld close-up.', action: 'They hold {product} up beside their face and lean into the camera.', line: '{hook}', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 7, job: 'problem', camera: 'Handheld medium shot.', action: 'They name the problem with a small shrug.', line: 'I was so done with {problem}. I had tried everything I could think of.' },
      { startSec: 7, endSec: 12, job: 'demo', camera: 'Close-up on their hands.', action: 'They open {product} and use it once, slowly.', line: 'Then I started using this. Here’s exactly how I use it.', cutdown: true },
      { startSec: 12, endSec: 17, job: 'demo', camera: 'Medium shot, calm.', action: 'They keep going with {product}, talking to the camera as they do.', line: 'Morning, and again at night. That’s the whole routine.' },
      { startSec: 17, endSec: 22, job: 'proof', camera: 'Close-up, good light.', action: 'They turn {product} to the camera and show the label.', line: 'I’ve used it every day since. This is the one I keep coming back to.' },
      { startSec: 22, endSec: 26, job: 'offer', camera: 'Medium shot.', action: 'They smile, product still in hand.', line: '{offer}', onScreen: '{offer}' },
      { startSec: 26, endSec: 30, job: 'cta', camera: 'Close-up.', action: 'They hold {product} out to the camera.', line: '{cta}', onScreen: '{cta}', cutdown: true },
    ],
  },
  {
    id: 'unboxing',
    reelLines: { promise: 'Wait for what’s inside.', rehook: 'The best bit is under this.', send: 'Send this to someone who loves an unboxing.' },
    reelShots: [
      { camera: 'Top-down, close.', action: 'Hands fold the wrapping back and smooth it flat.' },
      { camera: 'Low angle, close.', action: 'Hands hold {product} up into the light.' },
    ],
    name: 'Unboxing',
    bestFor: 'The parcel opens and the product comes out. Good for packaging people want to own.',
    cast: 'hands only',
    basedOn: 'ugc_ad',
    styles: ['desk-flatlay', 'phone-ugc'],
    evidence: 'Ken’s ENG-1828 pull (3 Nov 2026): "#sneaker #unboxing #jordans" trend post (317k plays). Title only: no unboxing ad watched.',
    tags: { category: ['fashion-footwear', 'skincare-beauty'], audience: ['cold'], needs: ['look-good'] },
    beats: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Top-down, the opened packaging fills the frame.', action: 'Hands open the packaging and {product} is right there.', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 7, job: 'demo', camera: 'Top-down, slow push-in.', action: 'Hands lift out {product} and turn it to the camera.', cutdown: true },
      { startSec: 7, endSec: 11, job: 'proof', camera: 'Macro on the label and texture.', action: 'A thumb runs over the label and the finish.', onScreen: 'Made for {problem}' },
      { startSec: 11, endSec: 13, job: 'offer', camera: 'Top-down, everything laid out.', action: 'Hands set {product} beside its opened packaging.', onScreen: '{offer}' },
      { startSec: 13, endSec: 15, job: 'cta', camera: 'Hold on the product.', action: 'One hand lifts {product} toward the camera.', onScreen: '{cta}', cutdown: true },
    ],
  },
  {
    id: 'reaction',
    reelLines: { promise: 'Watch the first try.', rehook: 'Wait for the face.', send: 'Send this to someone who’d react the same.' },
    reelShots: [
      { camera: 'Close-up on the product.', action: 'They look down at {product} and raise an eyebrow.' },
      { camera: 'Front camera, close.', action: 'They take a second try and nod, slowly.' },
    ],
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
    reelLines: { promise: 'Watch it change.', rehook: 'This is the step that does it.', send: 'Send this to someone who wants the after.' },
    reelShots: [
      { camera: 'Close-up, side angle.', action: 'They check the result from the side.' },
      { camera: 'Matched cut, same framing.', action: 'Before and after flash one after the other.' },
    ],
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
    reelLines: { promise: 'Three things, quickly.', rehook: 'The third one is the one.', send: 'Send this to someone still deciding.' },
    reelShots: [
      { camera: 'Close-up on the product.', action: 'They tap {product} once with a finger.' },
      { camera: 'Medium shot.', action: 'They set {product} down in front of them, label out.' },
    ],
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
    // The 30 s show-and-tell shape (Allbirds 34 s review): three reasons with time to show each, then the offer.
    long: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Medium shot, eye level.', action: 'They hold {product} close to the lens.', line: '{hook}', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 8, job: 'demo', camera: 'Close-up on the product in their hands.', action: 'They point at one detail and turn it to the light.', line: 'One: it fixes {problem}. Let me show you.', cutdown: true },
      { startSec: 8, endSec: 13, job: 'demo', camera: 'Turn the product to a second detail.', action: 'They show another side of it, slowly.', line: 'Two: {claim|look at this}.' },
      { startSec: 13, endSec: 18, job: 'demo', camera: 'Close-up on their hands.', action: 'They use {product} once, so the camera sees how.', line: 'Three: this is how you use it. That’s all there is to it.' },
      { startSec: 18, endSec: 22, job: 'proof', camera: 'Back to the medium shot.', action: 'They hold {product} up and nod.', line: 'Those are my three. Simple.' },
      { startSec: 22, endSec: 26, job: 'offer', camera: 'Medium shot.', action: 'They hold up three fingers, then the product.', line: 'And right now, {offer}.', onScreen: '{offer}' },
      { startSec: 26, endSec: 30, job: 'cta', camera: 'Push-in to a close-up.', action: 'They hold {product} out to the camera.', line: '{cta}', onScreen: '{cta}', cutdown: true },
    ],
  },
  {
    id: 'motion',
    reelLines: { promise: 'Watch it land.', rehook: 'Now look closer.', send: 'Send this to someone with good taste.' },
    reelShots: [
      { camera: 'Low angle, slow push-in.', action: 'A shadow sweeps across {product}.' },
      { camera: 'Top-down.', action: '{product} spins once and stops dead centre.' },
    ],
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
    reelLines: { promise: 'The old way against this.', rehook: 'Watch what happens next.', send: 'Send this to someone still doing it the old way.' },
    reelShots: [
      { camera: 'Side by side, locked off.', action: 'The old thing and {product} sit next to each other.' },
      { camera: 'Close-up on their hand.', action: 'They slide {product} to the front.' },
    ],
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
    reelLines: { promise: 'If this is you, stay.', rehook: 'Here’s what changed it.', send: 'Send this to someone who knows this feeling.' },
    reelShots: [
      { camera: 'Close-up on the product.', action: 'Their hand closes around {product}.' },
      { camera: 'Handheld medium shot.', action: 'They breathe out and their shoulders drop.' },
    ],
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
    reelLines: { promise: 'Wait for the reveal.', rehook: 'Almost there.', send: 'Send this to someone who’d want it first.' },
    reelShots: [
      { camera: 'Macro along one edge.', action: 'Light runs down the side of {product}.' },
      { camera: 'Top-down.', action: '{product} sits dead centre on the bold colour as the light snaps on.' },
    ],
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
    reelLines: { promise: 'You know this moment.', rehook: 'Then this happens.', send: 'Send this to the friend who does this.' },
    reelShots: [
      { camera: 'Handheld, first person, close.', action: 'The hand turns {product} over once.' },
      { camera: 'First person, looking down.', action: 'The hand sets {product} down, the moment saved.' },
    ],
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
    reelLines: { promise: 'Stay for the last second.', rehook: 'Look closer.', send: 'Send this to someone who finds this satisfying.' },
    reelShots: [
      { camera: 'Low side angle, close.', action: 'Light rakes across {product} and picks out every ridge.' },
      { camera: 'Top-down macro.', action: 'A hand turns {product} a quarter turn and the light crosses it.' },
    ],
    name: 'Texture',
    bestFor: 'Macro, satisfying, no talking. The product’s texture is the hero. Strong for skincare, food and drink.',
    cast: 'hands only',
    basedOn: 'product_hero',
    styles: ['clean-studio', 'desk-flatlay'],
    evidence: 'La Roche-Posay 15 s and The Ordinary 20 s (both use a texture macro); Ken’s ENG-1828 pull (3 Nov 2026, titles only): "Matcha, bubbles, and a little retinal magic" trend (3.9M plays) and On’s TikTok "Hellen Obiri and her daughter entering their ASMR era" (79.8k plays); Runneth 2025: ASMR and satisfying demos.',
    tags: { category: ['skincare-beauty', 'food-drink'], audience: ['cold'], needs: ['show-texture'] },
    beats: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Extreme macro.', action: 'The surface of {product} catches the light as it moves, in slow motion.', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 7, job: 'demo', camera: 'Macro, shallow focus.', action: 'A fingertip presses into the surface and lifts away.' },
      { startSec: 7, endSec: 11, job: 'proof', camera: 'Close-up on the surface.', action: 'A hand runs across it and the detail shows.', onScreen: 'For {problem}', cutdown: true },
      { startSec: 11, endSec: 13, job: 'offer', camera: 'Pull back to the product.', action: '{product} stands on the surface, the detail still in focus.', onScreen: '{offer}' },
      { startSec: 13, endSec: 15, job: 'cta', camera: 'Hold on the product.', action: 'A hand picks up {product}.', onScreen: '{cta}', cutdown: true },
    ],
    // ENG-2072: the wording above suits any product. Skincare keeps the drop and the skin it was first
    // written with; food and drink are poured, cut or pulled apart, and never say drop, smear or skin.
    byCategory: {
      'skincare-beauty': {
        beats: [
          { startSec: 0, endSec: 3, job: 'hook', camera: 'Extreme macro.', action: 'A drop of {product} falls and spreads in slow motion.', onScreen: '{hook}', cutdown: true },
          { startSec: 3, endSec: 7, job: 'demo', camera: 'Macro, shallow focus.', action: 'A fingertip presses into the texture and lifts away.' },
          { startSec: 7, endSec: 11, job: 'proof', camera: 'Close-up on skin or the surface.', action: 'The texture is worked in until it disappears.', onScreen: 'For {problem}', cutdown: true },
          { startSec: 11, endSec: 13, job: 'offer', camera: 'Pull back to the pack.', action: '{product} stands beside a last smear of texture.', onScreen: '{offer}' },
          { startSec: 13, endSec: 15, job: 'cta', camera: 'Hold on the pack.', action: 'A hand picks up {product}.', onScreen: '{cta}', cutdown: true },
        ],
        reelShots: [
          { camera: 'Macro on the opening of the pack.', action: 'One bead of {product} gathers at the tip.' },
          { camera: 'Top-down macro.', action: 'A fingertip draws one slow line through the texture.' },
        ],
      },
      'food-drink': {
        beats: [
          { startSec: 0, endSec: 3, job: 'hook', camera: 'Extreme macro.', action: '{product} up close in slow motion as it is poured, cut or pulled apart.', onScreen: '{hook}', cutdown: true },
          { startSec: 3, endSec: 7, job: 'demo', camera: 'Macro, shallow focus.', action: 'A hand tilts, tears or presses it so the inside shows.' },
          { startSec: 7, endSec: 11, job: 'proof', camera: 'Close-up on the surface.', action: 'Steam, crumb, bubbles or condensation catch the light.', onScreen: 'For {problem}', cutdown: true },
          { startSec: 11, endSec: 13, job: 'offer', camera: 'Pull back to the product.', action: '{product} stands beside what is left on the board or in the glass.', onScreen: '{offer}' },
          { startSec: 13, endSec: 15, job: 'cta', camera: 'Hold on the product.', action: 'A hand picks up {product}.', onScreen: '{cta}', cutdown: true },
        ],
        reelShots: [
          { camera: 'Low side angle, close.', action: 'One piece or one pour is set down and settles.' },
          { camera: 'Top-down macro.', action: 'A hand turns it a quarter turn and the light crosses it.' },
        ],
      },
    },
  },
  {
    // Beats, Reel mapping, camera and sound: `04_Design/Video-Guideline_Default-Structures_v1_2026-11-17.md` §4.1 (signed by Fish, 17 Nov 2026).
    id: 'storytime',
    reelLines: { promise: 'Watch what happens next.', rehook: 'Then this got in the way.', send: 'Send this to someone who’d do the same.' },
    reelMiddle: [
      { camera: 'Close-up, from the character’s side.', action: 'The character fixes on what they want, {product} still in frame.' },
      { camera: 'Handheld, following the character.', action: 'The character goes for what they want and the first try falls short.' },
      { camera: 'Handheld, quick cuts, closer each time.', action: 'Something gets in the character’s way: {problem}. The character stops.' },
      { camera: 'Locked frame, close on the product.', action: '{product} comes in and the character turns to it.' },
      { camera: 'Locked frame, close.', action: 'A half-second hold, then the character gets what they wanted, {product} beside them.' },
      { camera: 'Locked frame.', action: 'The character settles beside {product}.' },
    ],
    wordless: true,
    castNote: 'The one character of the story, with the same look in every shot. One place.',
    name: 'Storytime',
    bestFor: 'One character wants something, something gets in the way, the product turns it. The character can be a person, an animal or a pair of hands: describe it in `person`.',
    cast: 'one person',
    basedOn: null,
    styles: ['phone-ugc', 'golden-hour'],
    evidence: 'A47 faceless Reels count (ENG-2020, 199 Reels): "AI story" is one of four faceless formats. Meta Reels guidance: a clear beginning, middle and end. Not yet watched frame by frame (02_Research/Video-Formats_Research_v1_2026-11-17.md).',
    tags: { category: ['any'], audience: ['cold'], needs: ['explain-it', 'show-result'] },
    beats: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Handheld close-up on the character.', action: 'The character is already mid-action, with {product} in frame beside them.', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 6, job: 'demo', camera: 'Handheld, following the character.', action: 'The character goes for what they want and the first try falls short.' },
      { startSec: 6, endSec: 10, job: 'problem', camera: 'Handheld, quick cuts, closer each time.', action: 'Something gets in the character’s way: {problem}. The character stops.', onScreen: '{problem}', cutdown: true },
      { startSec: 10, endSec: 13, job: 'proof', camera: 'Locked frame, close on the product.', action: 'A half-second hold, then {product} turns it and the character gets what they wanted.', onScreen: '{claim}', cutdown: true },
      { startSec: 13, endSec: 15, job: 'cta', camera: 'Locked frame.', action: 'The character settles beside {product}.', onScreen: '{offer}. {cta}', cutdown: true },
    ],
    long: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Handheld close-up on the character.', action: 'The character is already mid-action, with {product} in frame beside them.', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 8, job: 'demo', camera: 'Handheld, following the character.', action: 'The character goes for what they want and the first try falls short.' },
      { startSec: 8, endSec: 14, job: 'problem', camera: 'Handheld, quick cuts, closer each time.', action: 'Something gets in the character’s way: {problem}. The character tries once more and stops.', onScreen: '{problem}', cutdown: true },
      { startSec: 14, endSec: 19, job: 'demo', camera: 'Locked frame, close on the product.', action: '{product} comes in and the character turns to it.' },
      { startSec: 19, endSec: 24, job: 'proof', camera: 'Locked frame, close.', action: 'A half-second hold, then the character gets what they wanted, {product} beside them.', onScreen: '{claim}', cutdown: true },
      { startSec: 24, endSec: 27, job: 'offer', camera: 'Medium shot, calm.', action: 'The character rests, {product} in frame.', onScreen: '{offer}' },
      { startSec: 27, endSec: 30, job: 'cta', camera: 'Locked frame.', action: 'The character settles beside {product}.', onScreen: '{cta}', cutdown: true },
    ],
  },
  {
    // Beats, Reel mapping, camera and sound: the same guideline, §4.2.
    id: 'routine',
    reelLines: { promise: 'Three steps. Watch the last one.', rehook: 'This is the step people skip.', send: 'Send this to someone who needs a routine.' },
    reelMiddle: [
      { camera: 'The same top-down framing, pulled back a little.', action: 'Everything the routine needs is laid out in order around {product}.' },
      { camera: 'The same top-down framing.', action: 'Step one, start to finish: hands do one thing with {product}.' },
      { camera: 'The same framing, then one closer insert.', action: 'Step two: hands do the next thing, and the insert shows the small detail.' },
      { camera: 'The same top-down framing.', action: 'Step three: the last thing hands do before it is done.' },
      { camera: 'The same framing, a slow push-in.', action: 'The finished result sits beside {product}. Hands leave the frame.' },
      { camera: 'The same top-down framing.', action: 'Hands slide the finished result and {product} to the centre of the frame.' },
    ],
    name: 'Routine',
    bestFor: 'The steps of a repeated ritual, in order, ending on the finished state. Hands only, the same framing for every step, so it runs as a numbered series.',
    cast: 'hands only',
    basedOn: null,
    styles: ['desk-flatlay', 'clean-studio'],
    evidence: 'A47 faceless Reels count (ENG-2020, 199 Reels): "satisfying process" (hands only, real sounds, no talking); its reference "Cold brew ritual, Ep. 1", 19.3M views in 20 s. Not yet watched frame by frame (02_Research/Video-Formats_Research_v1_2026-11-17.md).',
    tags: { category: ['any'], audience: ['cold', 'warm'], needs: ['explain-it', 'show-result'] },
    beats: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Top-down, locked off.', action: 'Hands are already on the first step, {product} in frame.', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 6, job: 'demo', camera: 'The same top-down framing.', action: 'Step one, start to finish: hands do one thing with {product}.', onScreen: 'Step one', cutdown: true },
      { startSec: 6, endSec: 9, job: 'demo', camera: 'The same framing, then one closer insert.', action: 'Step two: hands do the next thing, and the insert shows the small detail.', onScreen: 'Step two', cutdown: true },
      { startSec: 9, endSec: 12, job: 'demo', camera: 'The same top-down framing.', action: 'Step three: the last thing hands do before it is done.', onScreen: 'Step three' },
      { startSec: 12, endSec: 15, job: 'cta', camera: 'The same framing, a slow push-in.', action: 'The finished result sits beside {product}. Hands leave the frame.', onScreen: '{offer}. {cta}', cutdown: true },
    ],
    long: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Top-down, locked off.', action: 'Hands are already on the first step, {product} in frame.', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 8, job: 'demo', camera: 'The same framing, then one closer insert.', action: 'Step one, start to finish: hands do one thing with {product}.', onScreen: 'Step one', cutdown: true },
      { startSec: 8, endSec: 13, job: 'demo', camera: 'The same framing, then one closer insert.', action: 'Step two: hands do the next thing, and the insert shows the small detail.', onScreen: 'Step two', cutdown: true },
      { startSec: 13, endSec: 18, job: 'demo', camera: 'The same framing, then one closer insert.', action: 'Step three: hands do the third thing, unhurried.', onScreen: 'Step three' },
      { startSec: 18, endSec: 22, job: 'demo', camera: 'The same top-down framing.', action: 'Step four: the last thing hands do before it is done.', onScreen: 'Step four' },
      { startSec: 22, endSec: 26, job: 'proof', camera: 'The same framing, a slow push-in.', action: 'The finished result sits beside {product}. Hands leave the frame.' },
      { startSec: 26, endSec: 30, job: 'cta', camera: 'Hold on the finished result.', action: 'The finished result and {product} hold still, centred.', onScreen: '{offer}. {cta}', cutdown: true },
    ],
  },
  {
    // ENG-2008: step-by-step how-to ads had no template, so recipes forced them into Before and after.
    id: 'tutorial',
    reelLines: { promise: 'Save this one for later.', rehook: 'Don’t skip this step.', send: 'Send this to someone who still does it the old way.' },
    reelMiddle: [
      { camera: 'Top-down, pulled back.', action: 'Everything the how-to needs is laid out in order, {product} first in line.' },
      { camera: 'Top-down, close.', action: 'Step one: hands use {product}, slow enough to copy.' },
      { camera: 'A tight insert on the hands.', action: 'The step people get wrong, shown slowly and up close.' },
      { camera: 'Top-down, close.', action: 'The next step: hands work at an even pace until it is done.' },
      { camera: 'Eye level, a slow push-in.', action: 'The finished result, the same one the opening showed, beside {product}.' },
      { camera: 'Eye level, held still.', action: 'A hand lifts the finished result toward the camera, {product} beside it.' },
    ],
    name: 'Tutorial',
    bestFor: 'Teaches one thing, step by step: the finished result first, then each step shown and captioned so the viewer can copy it. Hands only.',
    cast: 'hands only',
    basedOn: null,
    styles: ['desk-flatlay', 'phone-ugc', 'clean-studio'],
    evidence: 'The @mo.farns instant-coffee how-to (ENG-2008; trend post, 404k plays, 4 Nov 2026 pull): the finished mug first under "The ONLY way You should make instant Coffee", then captioned steps, one flagged "(Very important)", hands only, ending on "Enjoy!". Its trend label was "coffee hack tutorial"; with no tutorial template its recipe matched Before and after at 0.5.',
    tags: { category: ['any'], audience: ['cold'], needs: ['explain-it', 'show-result'] },
    beats: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Eye level, close.', action: 'The finished result first, held up to the camera, {product} in frame beside it.', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 6, job: 'demo', camera: 'Top-down, close.', action: 'Step one: hands use {product}, start to finish, slow enough to copy.', onScreen: 'Step one', cutdown: true },
      { startSec: 6, endSec: 9, job: 'demo', camera: 'Top-down, then a tight insert.', action: 'Step two: hands do the next thing, and the insert shows the detail that matters.', onScreen: 'Step two' },
      { startSec: 9, endSec: 12, job: 'proof', camera: 'Top-down, close.', action: 'The last step: hands finish it, and the result from the opening is made again.', onScreen: '{claim|Step three}' },
      { startSec: 12, endSec: 15, job: 'cta', camera: 'Eye level, a slow push-in.', action: 'The finished result beside {product}, held still.', onScreen: '{offer}. {cta}', cutdown: true },
    ],
  },
  {
    id: 'slideshow',
    reelLines: { promise: 'Five frames. Stay for the last.', rehook: 'Keep going.', send: 'Send this to someone who should see it.' },
    reelShots: [
      { camera: 'Hard cut to another still.', action: '{product} from directly above, on the same surface.' },
      { camera: 'Hard cut to one more still.', action: '{product} in close-up, one detail filling the frame.' },
    ],
    name: 'Slideshow',
    bestFor: 'Five still photographs with hard cuts and a headline on each. The image ad as a video. No person, no motion.',
    cast: 'none',
    basedOn: 'product_hero',
    styles: ['clean-studio', 'desk-flatlay', 'bold-motion'],
    evidence: 'Ken’s ENG-1881 count (4 Nov 2026): 12 photo slideshows and 34 image ads of 220 pulled, every one of Death Wish Coffee’s Meta ads among them. The ENG-1829 detector labels these "slideshow". No slideshow watched frame by frame.',
    tags: { category: ['any'], audience: ['cold', 'warm'], needs: ['look-good'] },
    camera: 'Locked-off camera on a tripod. Each shot is one still photograph, framed like a product photo.',
    rule: 'Every shot is a still photograph: no camera movement, nothing moves inside the frame, hard cuts only, no transitions.',
    beats: [
      { startSec: 0, endSec: 3, job: 'hook', camera: 'Still photograph, hard cut in.', action: '{product} centred on a plain surface, held still, with plain empty space above it.', onScreen: '{hook}', cutdown: true },
      { startSec: 3, endSec: 6, job: 'demo', camera: 'Hard cut to a second still.', action: '{product} from another angle, closer, the label readable.', cutdown: true },
      { startSec: 6, endSec: 9, job: 'proof', camera: 'Hard cut to a third still.', action: '{product} beside what it is for, in use but frozen.', onScreen: 'For {problem}' },
      { startSec: 9, endSec: 12, job: 'offer', camera: 'Hard cut to a fourth still.', action: '{product} centred again, with plain empty space around it.', onScreen: '{offer}' },
      { startSec: 12, endSec: 15, job: 'cta', camera: 'Hold the last still.', action: '{product} alone on the surface, nothing else in frame.', onScreen: '{cta}', cutdown: true },
    ],
  },
  {
    id: 'image',
    name: 'Image',
    medium: 'image',
    bestFor: 'One still: the product, a headline, the offer and the call to action. The feed image ad, as 34 of the 220 pulled ads are. No motion, no person.',
    cast: 'none',
    basedOn: 'product_hero',
    styles: ['clean-studio', 'desk-flatlay', 'bold-motion'],
    evidence: 'Ken’s ENG-1881 count (4 Nov 2026): 34 image ads of 220 pulled, Death Wish Coffee’s Meta ads among them. The ENG-1829 detector labels these "image". No image ad studied for layout.',
    tags: { category: ['any'], audience: ['cold', 'warm'], needs: ['look-good'] },
    camera: 'One still photograph, framed like a product photo. Locked-off camera.',
    rule: 'A single still image, nothing in motion. Plain empty space above and below the product.',
    beats: [],
    still: {
      action: '{product} centred on the surface, sharp, the label readable, lit as the hero. Nothing else competes with it.',
      captions: [
        { slot: 'headline', text: '{hook}' },
        { slot: 'offer', text: '{offer}' },
        { slot: 'cta', text: '{cta}' },
      ],
    },
  },
]

/** The templates that plan a video. The image template plans a still and has no beats. */
export const AD_VIDEO_TEMPLATES: readonly AdTemplate[] = AD_TEMPLATES.filter((template) => template.medium !== 'image')

export function isAdFormatId(value: string): value is AdFormatId {
  return (AD_FORMAT_IDS as readonly string[]).includes(value)
}

/**
 * ENG-2072: the template worded for the product's category. With no category, or one the template has
 * no wording for, the template is returned as it is.
 */
export function adTemplateForCategory(template: AdTemplate, category: AdCategory | undefined): AdTemplate {
  const worded = category ? template.byCategory?.[category] : undefined
  if (!worded) return template
  return { ...template, beats: worded.beats, reelShots: worded.reelShots ?? template.reelShots }
}

/** The Reel stand-in lines for a template: its own, or the shared fallback. */
export function adReelLines(template: Pick<AdTemplate, 'reelLines'>): ReelLines {
  return template.reelLines ?? REEL_DEFAULT_LINES
}

/** Who a template puts on screen. `list_ad_templates` filters on these (ENG-2072). */
export const AD_CASTS = ['none', 'hands only', 'one person', 'two people'] as const
export type AdCast = (typeof AD_CASTS)[number]

/** The most a template plans in one render: 30 s with a `long` beat list, 20 s without. */
export function adTemplateMaxSec(template: Pick<AdTemplate, 'long'>): number {
  return template.long ? AD_DURATION_MAX : AD_TEMPLATE_MAX_DEFAULT
}

function templateKey(idOrName: string): string {
  return idOrName.trim().toLowerCase().replace(/[\s_]+/g, '-')
}

/** The alias a detector label resolves through, or null when the name is a template of its own. */
export function findAdFormatAlias(idOrName: string): (typeof AD_FORMAT_ALIASES)[string] | null {
  return AD_FORMAT_ALIASES[templateKey(idOrName)] ?? null
}

/** Takes the id or the name, in any case, with spaces or dashes. A detector alias (`ugc-creator`) resolves to its template. */
export function findAdTemplate(idOrName: string): AdTemplate | null {
  const key = templateKey(idOrName)
  const alias = AD_FORMAT_ALIASES[key]
  const id = alias ? alias.template : key
  return AD_TEMPLATES.find((template) => template.id === id || template.name.toLowerCase().replace(/\s+/g, '-') === id) ?? null
}
