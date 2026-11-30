/**
 * ENG-1842: one template + one style + a short brief in, one Seedance 2.5 prompt and the exact
 * `start_video` arguments out. No network and no usage: the video still goes through
 * estimate_video_cost and start_video, so the price shown is the price charged.
 * Caption rules are from `02_Research/Ad-Formats_Research_v1_2026-11-03.md` §1. A hook pattern
 * (`ad-hooks.ts`) swaps the template's opening for one of the nine picked openings.
 * ENG-1944: optional `shots` (a competitor ad's measured cuts, from the ENG-1881 recipe) replace
 * the template's beat timings, as long as they keep the same rules. Without `shots` nothing changes.
 */

import { AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'
import {
  AD_CUTDOWN_UNDER,
  AD_DURATION_DEFAULT,
  AD_DURATION_MAX,
  AD_DURATION_MIN,
  AD_FORMAT_ALIASES,
  AD_IMAGE_QUALITY,
  AD_IMAGE_SHAPE,
  AD_LONG_OVER,
  AD_RATIO,
  AD_TEMPLATE_MAX_DEFAULT,
  AD_TEMPLATES,
  REEL_BEATS,
  REEL_DEFAULT_LINES,
  adReelLines,
  adTemplateForCategory,
  REEL_DURATION_MAX,
  REEL_DURATION_MIN,
  adTemplateMaxSec,
  findAdFormatAlias,
  findAdTemplate,
  type AdAudience,
  type AdBeat,
  type AdBeatJob,
  type AdCast,
  type AdCategory,
  type AdMode,
  type AdPackaging,
  type AdProductNeed,
  type AdTemplate,
  type ReelBeat,
} from '@/lib/ads/ad-templates'
import { AD_NEVER_PROMPT } from '@/lib/ads/ad-never-list'
import { AD_STYLES, findAdStyle, type AdStyle } from '@/lib/ads/ad-styles'
import { REEL_FRAME, REEL_SAFE_RECT } from '@/lib/clip-reel/reel-safe-zone'
import { AD_HOOK_PATTERNS, AD_HOOK_VAULT_SOURCE, adHookPatternForCategory, findAdHookPattern, type AdGoal, type AdHookPattern } from '@/lib/ads/ad-hooks'
import { checkAdPlan, planCheckNotes, PLAN_CHECK_REEL_PROMISE_BY_SEC, type PlanCheck } from '@/lib/ads/plan-check'

export const AD_VIDEO_MODEL = 'seedance-2-5' as const
export const AD_VIDEO_RESOLUTION = '720p' as const

/**
 * Where captions go: inside `REEL_SAFE_RECT` (`src/lib/clip-reel/reel-safe-zone.ts`), the same box the
 * reel renderer uses, so the burn-in step (ENG-1882) reads one constant. As fractions of the frame.
 */
export const AD_CAPTION_SAFE_AREA = {
  top: REEL_SAFE_RECT.y / REEL_FRAME.height,
  bottom: (REEL_FRAME.height - REEL_SAFE_RECT.y - REEL_SAFE_RECT.height) / REEL_FRAME.height,
  side: REEL_SAFE_RECT.x / REEL_FRAME.width,
} as const

/**
 * Where captions go and how fast they run (Meta Reels safe zone, TikTok 5–10 words a second).
 * A face uses the lower third so the box stays off the eyes. Hands-only and product shots keep the upper third.
 */
export const AD_CAPTION_PLACEMENT_UPPER =
  'Inside REEL_SAFE_RECT, upper third: keep the top 14%, the bottom 35% and 6% each side clear. Captions sit in the upper third, clear of the product. 5 to 10 words a second at most.'
export const AD_CAPTION_PLACEMENT_LOWER =
  'Lower third, about 70% down the frame: clear of the face and of the bottom UI, 6% each side clear. Captions sit in the lower third, below the face. 5 to 10 words a second at most.'
export const AD_CAPTION_PLACEMENT = AD_CAPTION_PLACEMENT_UPPER

/** Spoken lines on a talking template fill about this much of the ad, at this pace. */
export const AD_SPEECH_FILL = 0.9
/**
 * When the brief cannot fill {@link AD_SPEECH_FILL} without repeating a sentence,
 * natural speech still has to cover at least this much of the length.
 */
export const AD_SPEECH_FILL_MIN = 0.75
export const AD_SPEECH_WORDS_PER_SEC = 2.5
/** Talking templates. The video model is told not to leave a gap between these lines. */
export const AD_PROMPT_CONTINUOUS_SPEECH =
  'They speak continuously from the first moment to the last, with no pauses between lines.'

const SPEAKING_TEMPLATE_IDS = new Set(['talking-head', 'presenter', 'reaction', 'problem', 'versus'])

/** A person talks for the whole ad: talking head, presenter, and the phone-UGC talkers. */
export function templateSpeaksToCamera(templateId: string): boolean {
  return SPEAKING_TEMPLATE_IDS.has(templateId)
}

export function speechWordBudget(durationSec: number): number {
  return Math.max(1, Math.round(durationSec * AD_SPEECH_FILL * AD_SPEECH_WORDS_PER_SEC))
}

/** The shortest natural read: 75% of the length, when 90% would mean repeating a line. */
export function speechWordFloor(durationSec: number): number {
  return Math.max(1, Math.round(durationSec * AD_SPEECH_FILL_MIN * AD_SPEECH_WORDS_PER_SEC))
}

export function adCaptionAnchor(cast: AdTemplate['cast']): 'upper' | 'lower' {
  return cast === 'one person' || cast === 'two people' ? 'lower' : 'upper'
}

export function adCaptionPlacement(cast: AdTemplate['cast']): typeof AD_CAPTION_PLACEMENT_UPPER | typeof AD_CAPTION_PLACEMENT_LOWER {
  return adCaptionAnchor(cast) === 'lower' ? AD_CAPTION_PLACEMENT_LOWER : AD_CAPTION_PLACEMENT_UPPER
}

/**
 * ENG-2070 item 6: an image ad's captions are not added to the image. Nothing lays text over a
 * start_image still, so the plan says so instead of promising it.
 */
export const AD_IMAGE_CAPTIONS_NOT_ADDED =
  'The captions are not added to the image. start_image makes the picture only. Add the headline, offer and call to action in Canva or another editor, where captionPlacement says.'

/** An image ad's three captions share one frame: the headline at the top of the safe box, the offer and the call to action at the bottom. */
export const AD_IMAGE_CAPTION_PLACEMENT =
  'Inside REEL_SAFE_RECT: the headline at the top of the box, the offer and the call to action at the bottom, 6% each side clear. For the feed, start the image again with shape Square and keep the captions inside the middle square.'

/**
 * The two layers of an ad's look. An ad style is the footage (camera, light, setting). The captions
 * take the brand's reel style set (kind `reel`): font, weight, case, colours and layout. plan_ad
 * loads no style set: it passes the id through to the burn-in step (ENG-1882) and the AI check (ENG-1832).
 */
export const AD_CAPTION_LOOK_RULE = 'Styles are the footage look. Captions take the brand’s reel style set.'

/**
 * The sound line in every ad prompt (ENG-1960). Andre's 9 Nov review of the Week 45 test ads asked for
 * background music on most of them and a sound effect on a wordless hook. Instrumental only, so the
 * music never adds words or claims.
 *
 * ENG-2210: the music is no longer one fixed "soft instrumental" phrase, which made every Reel sound
 * the same. It comes from the brief's `music`, then the brand's (ENG-2227), then the style's default.
 * Every line ends with {@link AD_MUSIC_ORIGINAL}: a provider refused a 19 Nov render because "its sound
 * may match copyrighted audio".
 */
export const AD_MUSIC_ORIGINAL = 'Original composition, not based on any existing song. No singing.'
/** How each sound line starts, with someone speaking and without. The enhancer finds the line by these. */
export const AD_SOUND_SPOKEN_OPENING = 'Their voice is clear and in front, with the background music low under it, never louder than the words.'
export const AD_SOUND_WORDLESS_OPENING =
  'No speech and no voiceover: the background music, the natural sound of the product and the room, and a short, punchy sound effect on the opening hook.'
/** The longest music description kept from a brief or a brand, so the prompt stays inside Seedance's limit. */
export const AD_MUSIC_MAX_CHARS = 200

export type AdMusicSource = 'brief' | 'brand' | 'brand voice' | 'style'

/**
 * A music description as it goes into the prompt: one plain phrase. Quotes go (the enhancer reads a
 * quoted phrase as a spoken line), and so do `@` tokens, brackets and time ranges, which the prompt
 * uses for its own references and timeline. Cut at a word near {@link AD_MUSIC_MAX_CHARS}.
 */
export function cleanAdMusic(value: string | null | undefined): string {
  let text = (value ?? '')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\p{Cf}/gu, '')
    .replace(/['"‘’“”„‟«»‹›`]/g, '')
    .replace(/@/g, '')
    .replace(/[()[\]{}]/g, '')
    .replace(/\b\d+(?:\.\d+)?\s*[-–]\s*\d+(?:\.\d+)?\s*s\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (text.length > AD_MUSIC_MAX_CHARS) {
    const cut = text.slice(0, AD_MUSIC_MAX_CHARS)
    const space = cut.lastIndexOf(' ')
    text = space > AD_MUSIC_MAX_CHARS / 2 ? cut.slice(0, space) : cut
  }
  text = text.replace(/[\s.,;:!?-]+$/, '')
  return text ? text.charAt(0).toLowerCase() + text.slice(1) : ''
}

/** ENG-2484: the most "keep" lines a plan takes, and the longest one. */
export const AD_KEEP_MAX_LINES = 5
export const AD_KEEP_MAX_CHARS = 200
/** The prompt's limit (start_video, the enhancer and the plan tests all hold to it). Keep lines fit in what is left. */
const AD_PROMPT_MAX_CHARS = AI_VIDEO_MODELS[AD_VIDEO_MODEL].maxPromptChars
/**
 * ENG-2484: a timing or a count of words, seconds or slides in a "keep" line ("at 8.5s–9s", "at 0:08",
 * "2-second cut", "1–4 word captions", "slide 2"). They describe the competitor ad's structure, not a
 * claim, and the plan sets its own times, so they are taken out before the claim check.
 * scripts/ad-research/breakdown-recipe.mjs keeps the same pattern (KEEP_TIMING); a test checks they match.
 */
export const AD_KEEP_TIMING = /\s*\b(?:at|by|around|within|in|from|after|for)?\s*\d+(?:\.\d+)?\s*(?:s|secs?|seconds?)?\s*(?:[-–—]|to)\s*\d+(?:\.\d+)?\s*-?\s*(?:s|secs?|seconds?|words?|slides?)\b|\s*\b(?:at|by|around|within|in|from|after|for)?\s*\d+(?:\.\d+)?\s*-?\s*(?:s|secs?|seconds?|words?|slides?)\b|\s*\b(?:at|by|around|from|after)?\s*\d{1,2}:\d{2}\b|\b(?:slide|shot|step)\s+\d+\b/gi
/** A line about on-screen text: the plan asks Seedance for none and burns its own captions in after. */
const KEEP_ABOUT_TEXT = /\b(?:captions?|subtitles?|on-screen text|text overlays?|overlays?|fonts?|headlines?|badges?|pills?|logos?|stickers?|emojis?|title cards?|end cards?)\b/i
/** A line asking for one unbroken shot: every plan has its own timeline of shots. */
const KEEP_ABOUT_ONE_TAKE = /\b(?:single|continuous|uncut|unbroken)\b(?:\s+[\w-]+){0,3}\s+(?:take|shot)\b|\bone[- ]take\b|\bno cuts\b/i
/** A line about the sound: the brand's own music settings (and the brief's music) decide it, never a competitor ad. */
const KEEP_ABOUT_SOUND = /\b(?:music(?:al)?|music-free|songs?|soundtracks?|audio|beat drops?|voice-?overs?|sounds?|silent|silence|vocals?|lyrics?)\b/i
/** A line that puts a person on screen. */
const KEEP_ABOUT_PEOPLE = /\b(?:person|people|faces?|creators?|speakers?|presenters?|talking|hosts?|models?|woman|man|girl|guy|influencers?|selfie|to camera)\b/i

export type AdKeepLeft = { line: string; why: string }

/**
 * ENG-2484: the "keep" lines as they go into the prompt, and the ones left out with why. Each is one plain
 * phrase (quotes, `@` and brackets go, as for music, and timings are taken out). A line is left out when it
 * still has a number or a claim word, when it is about on-screen text (the plan adds that after the render),
 * when it asks for one unbroken shot (the plan has its own cuts), when it is about the sound (the brand's
 * music settings decide that), or when it puts a person on screen in a
 * plan with no people or only hands. At most {@link AD_KEEP_MAX_LINES} are kept, counted after that.
 */
export function adKeepLines(keep: readonly string[] | undefined, cast?: AdCast): { lines: string[]; left: AdKeepLeft[] } {
  const lines: string[] = []
  const left: AdKeepLeft[] = []
  for (const raw of keep ?? []) {
    const text = (raw ?? '')
      .replace(/\p{Cc}/gu, ' ')
      .replace(/['"‘’“”„‟«»‹›`]/g, '')
      .replace(/@/g, '')
      .replace(/[()[\]{}]/g, '')
      .replace(AD_KEEP_TIMING, '')
      .replace(/\s+/g, ' ')
      .replace(/\s+([.,;:!?–—])/g, '$1')
      .trim()
      .replace(/[\s.,;:!?–—-]+$/, '')
      .slice(0, AD_KEEP_MAX_CHARS)
    if (!text) continue
    const why = SHOT_CLAIM.test(text)
      ? 'it has a number or a claim word'
      : KEEP_ABOUT_TEXT.test(text)
        ? 'it is about on-screen text, which the plan adds after the render'
        : KEEP_ABOUT_ONE_TAKE.test(text)
          ? 'it asks for one unbroken shot, and the plan has its own cuts'
          : KEEP_ABOUT_SOUND.test(text)
            ? "it is about the sound, which the brand's music settings decide"
          : (cast === 'none' || cast === 'hands only') && KEEP_ABOUT_PEOPLE.test(text)
            ? `it puts a person on screen, and this plan shows ${cast === 'none' ? 'no people' : 'only hands'}`
            : null
    if (why) left.push({ line: text, why })
    else if (lines.length < AD_KEEP_MAX_LINES) lines.push(text.charAt(0).toLowerCase() + text.slice(1))
  }
  return { lines, left }
}

/** Marks where the "keep" sentence goes in a prompt's parts, so it is fitted to the room left. */
const KEEP_SLOT = '\u0000keep\u0000'

/**
 * ENG-2484: the prompt with its "keep" sentence put in at {@link KEEP_SLOT}, as many lines as fit under
 * the prompt limit. Notes say what was kept and what was left out, and why.
 */
function withKeep(parts: string[], brief: AdBrief, cast: AdCast | undefined, notes: string[]): string {
  const base = parts.filter((part) => part && part !== KEEP_SLOT).join(' ')
  const { lines, left } = adKeepLines(brief.keep, cast)
  for (const { line, why } of left) notes.push(`"${line}" was not kept from the reference ad: ${why}.`)
  const fitted: string[] = []
  for (const line of lines) {
    const sentence = `Keep from the reference ad: ${[...fitted, line].join('; ')}.`
    if (base.length + 1 + sentence.length > AD_PROMPT_MAX_CHARS) {
      notes.push(`"${line}" was not kept from the reference ad: the prompt has no room left for it.`)
      continue
    }
    fitted.push(line)
  }
  if (fitted.length) notes.push(`Kept from the reference ad: ${fitted.join('; ')}.`)
  const keepSentence = fitted.length ? `Keep from the reference ad: ${fitted.join('; ')}.` : ''
  return parts.map((part) => (part === KEEP_SLOT ? keepSentence : part)).filter(Boolean).join(' ')
}

/**
 * ENG-2247: the sound lines for a resend after the provider refused the video's audio as "may be related
 * to copyright". Music made with the ENG-2210 music line was refused about 1 time in 3 (6 of 17, 22 Nov);
 * prompts with no music words about 1 in 60. Natural sound and the hook's sound effect stay.
 */
export const AD_SOUND_WORDLESS_NO_MUSIC =
  'No speech, no voiceover and no music: only the natural sound of the product and the room, and a short, punchy sound effect on the opening hook. No singing.'
export const AD_SOUND_SPOKEN_NO_MUSIC =
  'Their voice is clear and in front, over the natural sound of the room. No music and no singing.'

/**
 * The same ad prompt with its music taken out, or null when the prompt has no ad sound line (not an
 * ad, or a prompt written some other way). Only the sound line changes; every other word stays.
 */
export function adPromptWithoutMusic(prompt: string): string | null {
  // The sound line is the one opening that runs straight into its music line; any other
  // "Background music:" in the prompt (an enhanced shot line) is not it.
  for (const [opening, replacement] of [
    [AD_SOUND_WORDLESS_OPENING, AD_SOUND_WORDLESS_NO_MUSIC],
    [AD_SOUND_SPOKEN_OPENING, AD_SOUND_SPOKEN_NO_MUSIC],
  ] as const) {
    const musicMarker = `${opening} Background music: `
    const openingAt = prompt.lastIndexOf(musicMarker)
    if (openingAt < 0) continue
    const endAt = prompt.indexOf(AD_MUSIC_ORIGINAL, openingAt + musicMarker.length)
    if (endAt < 0) return null
    return prompt.slice(0, openingAt) + replacement + prompt.slice(endAt + AD_MUSIC_ORIGINAL.length)
  }
  return null
}

/** The sound line for this plan. `music` is already cleaned and never empty. */
export function adSoundLine(spoken: boolean, music: string): string {
  const opening = spoken ? AD_SOUND_SPOKEN_OPENING : AD_SOUND_WORDLESS_OPENING
  return `${opening} Background music: ${music}. ${AD_MUSIC_ORIGINAL}`
}

/** The music the plan uses, and where it came from: the brief, the brand, its brand voice, or the style. */
export function pickAdMusic(brief: Pick<AdBrief, 'music' | 'brandMusic'>, style: AdStyle): { line: string; source: AdMusicSource } {
  const fromBrief = cleanAdMusic(brief.music)
  if (fromBrief) return { line: fromBrief, source: 'brief' }
  const fromBrand = cleanAdMusic(brief.brandMusic?.line)
  if (fromBrand && brief.brandMusic) return { line: fromBrand, source: brief.brandMusic.source }
  return { line: cleanAdMusic(style.music), source: 'style' }
}

/**
 * The no-invented-claims rule. A made-up rating, price, statistic or "clinically proven" is a Meta
 * rejection or a client complaint. plan_ad only states what the brief gives it; its own lines never
 * state a fact about the product. The prompt tells Seedance the same.
 */
export const AD_CLAIM_RULE =
  'Every claim, number, price, review line and comparison in the ad comes from the client’s brief or product page, or it is left out.'

/**
 * Prompt lines the ENG-1945 enhancer must keep word for word: the no-text line, the claim lines and the sound line
 * (the sound line differs per plan, so the enhancer finds it with `adSoundLineIn`).
 * `enhance-ad-prompt.ts` checks the rewrite for them and falls back to the plan's prompt without them.
 */
export const AD_PROMPT_NO_TEXT = 'No subtitles or on-screen text.'
export const AD_PROMPT_SPOKEN_CLAIMS = 'They say only the lines written here, word for word. No other claims, numbers, prices, ratings or reviews.'
export const AD_PROMPT_SILENT_CLAIMS = 'No claims, numbers, prices, ratings or reviews anywhere in the video.'
/** The plan's sound line, found in its prompt by its opening and its closing sentence. Null when it has none. */
export function adSoundLineIn(prompt: string): string | null {
  for (const opening of [AD_SOUND_SPOKEN_OPENING, AD_SOUND_WORDLESS_OPENING]) {
    const start = prompt.indexOf(opening)
    if (start === -1) continue
    const end = prompt.indexOf(AD_MUSIC_ORIGINAL, start)
    if (end !== -1) return prompt.slice(start, end + AD_MUSIC_ORIGINAL.length)
  }
  return null
}

/** Seedance must copy the pack shot. Used when a product image is the reference. */
export const AD_PRODUCT_LABEL_RULE =
  'Keep the product label and packaging text exactly as in the reference image.'

/**
 * ENG-2360: what comes out of a soft product's pack spreads. Without it the video model kept a lip
 * jelly a firm ball pressed on the lips. Said for a skincare or beauty brief, or a product named as soft.
 */
export const AD_SOFT_PRODUCT_RULE =
  'What is squeezed, pumped or scooped out of the pack is soft: it spreads, smears and thins on contact with skin, lips or a surface, and never stays a firm ball or solid lump.'
const SOFT_PRODUCT = /\b(balm|jelly|gel|gloss|cream|creme|serum|lotion|butter|ointment|moisturi[sz]er|salve|paste)\b/i

export function isSoftProduct(brief: Pick<AdBrief, 'product' | 'category' | 'packaging'>): boolean {
  if (brief.packaging === 'none') return false
  return brief.category === 'skincare-beauty' || SOFT_PRODUCT.test(brief.product)
}

/** ENG-2283: the product rule for a product with no pack. Used instead of `AD_PRODUCT_LABEL_RULE`. */
export const AD_PRODUCT_NO_PACK_RULE = 'Keep its exact shape, surface and colour as in the reference image.'

/**
 * ENG-2364: rules 5 and 6 of the video rules card Fish signed on 25 Nov, in every Reel prompt, so a brief
 * no longer has to carry them. A product with no pack has no label to mirror, so it gets the shorter rule.
 * The enhancer keeps them word for word.
 */
export const AD_REEL_LABEL_RULE = 'The product’s label and logo read the right way round, never mirrored.'
export const AD_REEL_NO_PACK_MIRROR_RULE = 'The product is never mirrored.'
export const AD_REEL_CONTINUITY_RULE =
  'Nothing appears, vanishes or changes shape between shots: the same cap, the same count, the same hands.'

/** The call to action when the brief has none. */
export const AD_GOAL_CTA: Record<AdGoal, string> = {
  awareness: 'Learn more.',
  sales: 'Shop now.',
  leads: 'Sign up now.',
}

/** A recipe that cuts faster than once every 1.5 s asks Seedance for quick jump cuts. */
export const AD_JUMP_CUT_UNDER_SEC = 1.5
/** A shot shorter than this once fitted to the plan's length is too quick to read. Same floor as the ENG-1881 cut finder. */
export const AD_SHOT_MIN_SEC = 0.4
export const AD_SHOTS_MAX = 40

/**
 * Words that state a fact about the product: a number, price, rating or proof word. Same list as
 * the ENG-1881 recipe's `INVENTED_CLAIM`. A shot's own text may not carry one; the brief's offer and
 * claim reach a shot only through the `{offer}` and `{claim}` placeholders. Each word starts at a
 * word boundary, so "hydrated", "hydrating" and "preview" are not claims; "top-rated" still is.
 */
export const SHOT_CLAIM = /\d|%|\$|£|€|\bstars?\b|\breview|\brated\b|\bratings?\b|\bclinically\b|\bproven\b|\bguarantee|#1|\bbest\b|\bpercent|\bdoctor|\bdermatologist/i

/** ENG-2380: step numbering ("1.", "2)", "Step 3", "1/4") counts steps; it says nothing about the product. */
const SHOT_STEP_NUMBER = /^\s*\d{1,2}[.)](?=\s|$)|\bstep\s+\d{1,2}\b|\b\d{1,2}\s*\/\s*\d{1,2}\b/gi
const NUMBER = /\d+(?:[.,]\d+)?/g

/**
 * ENG-2380: the word in one shot field that states a fact not from the brief, or null. Shots get their
 * own allow-list on top of `SHOT_CLAIM` (the recipe's list is unchanged): step numbering, and a number
 * that the brief or the pasted product page text also states ("45°" when the brand's steps say 45 degrees).
 */
export function shotClaimWord(text: string, sourceNumbers: ReadonlySet<string>): string | null {
  const rest = text
    .replace(SHOT_STEP_NUMBER, ' ')
    .replace(NUMBER, (number) => (sourceNumbers.has(number) ? ' ' : number))
  const match = SHOT_CLAIM.exec(rest)
  if (!match) return null
  // The whole word around the match, so the error names "72", not "7".
  const start = rest.slice(0, match.index).search(/\S*$/)
  const end = match.index + rest.slice(match.index).search(/\s|$/)
  return rest.slice(start, end).replace(/^[("'“‘]+|[.,;:!?)"'”’]+$/g, '') || match[0]
}

/** ENG-2380: every number the brief's own text states, for `shotClaimWord`. */
export function sourceNumbers(texts: readonly (string | undefined)[]): Set<string> {
  return new Set(texts.flatMap((text) => text?.match(NUMBER) ?? []))
}

/**
 * One measured shot of the competitor ad (ENG-1944). Times are the source ad's own; plan_ad fits
 * them to the plan's length. `action`, `camera` and `onScreen` take the same placeholders as a beat.
 * `image` says which reference image the shot uses.
 */
export type AdShot = {
  startSec: number
  endSec: number
  action: string
  camera: string
  /**
   * The on-screen text cue. It becomes this shot's caption, burned in after the render. ENG-2381: on a
   * talking template it is also the shot's spoken line, unless `line` gives another one.
   */
  onScreen?: string
  /** ENG-2381: what is said over this shot, when it should differ from `onScreen`. Same placeholders. */
  line?: string
  image?: 'person' | 'product'
}

export type AdBrief = {
  /** `ad` (default) sells with an offer and a call to action. `reel` plans the ENG-2037 Reel timing. */
  mode?: AdMode
  template: string
  style?: string
  product: string
  problem?: string
  hook?: string
  offer?: string
  cta?: string
  /** One claim taken word for word from the brief or the product page. It is the hook caption (video) or the headline (image) for every hook pattern. */
  claim?: string
  /** What the ad is for. Sets the default call to action and which hook patterns fit. Default `sales`. */
  goal?: AdGoal
  /** The brand's reel style set for the captions (font, colours, layout). Unset: the brand's default reel look. */
  styleSetId?: string
  /**
   * Who is on camera, for templates with a person. In a Reel, "No speech", "Hands only" or "No people at
   * all" here narrows the template's cast and silences it (ENG-2137, `briefCast`).
   */
  person?: string
  /** ENG-2137: where it happens, in a few words. Replaces the style's own setting in the prompt. */
  setting?: string
  /**
   * ENG-2284: who may be on screen. It narrows the template's cast and never widens it: `pov` or `versus`
   * with `hands only` shows only hands, with `none` only the product, and nobody speaks. An ad and a Reel
   * both read it; a Reel also reads "Hands only" or "No people at all" in `person`.
   */
  cast?: AdCast
  durationSec?: number
  /** H1–H9 from list_ad_templates. Sets the opening shot and the hook caption. Unset keeps the template's own. */
  hookPattern?: string
  /** Which library images will go in as references, in this order: person, then product. */
  personImage?: boolean
  productImage?: boolean
  /** Exact words printed on the pack, copied from the product page. The prompt asks the model to render these and no other writing. */
  labelText?: string
  /**
   * ENG-2283: `none` for a product sold with no pack (a loaf, a plant, a cut flower). The product line then
   * asks for its exact shape, surface and colour instead of its label, packaging text and a front-of-pack
   * shot, and `labelText` is not used. Unset or `pack` keeps the pack lines.
   */
  packaging?: AdPackaging
  /**
   * The competitor ad's measured shots. They are the timeline; a shot list that breaks plan_ad's rules is
   * refused with the reason (ENG-2380), never swapped for the template's beats. ENG-2399: in a Reel each
   * shot is one beat, fitted to the time before the loop; the Reel's hook, rehook and send line are laid
   * over the shots (the send line on the last), and every shot keeps its own words.
   */
  shots?: AdShot[]
  /**
   * ENG-2380: the brief's or product page's own words, pasted as given (the brand's steps, sizes, times).
   * A number in a shot's text is allowed when this or another brief field states it.
   */
  sourceText?: string
  /**
   * ENG-2302: an automation's own shots, in order, a few words each. They replace the template's shots in
   * the timeline (ad and Reel), spread over its windows; the windows, captions and Reel directions stay.
   * Set by make_ad from the saved instruction. Not an MCP input.
   */
  operatorShots?: string[]
  /**
   * ENG-2072: the product's category. A template or hook pattern with wording for it uses that wording
   * (texture: skincare keeps the drop and the skin; food and drink are poured, cut or pulled apart).
   * Unset or `any` keeps the wording that suits any product.
   */
  category?: AdCategory
  /** Reel only: what the viewer gets if they stay (2–4 s), the reopening line, and the send line. Unset: the template's own Reel lines. */
  promise?: string
  rehook?: string
  send?: string
  /**
   * ENG-2210: the background music, in a few words: instruments, feel, a rough tempo. Never a song or an
   * artist. Wins over the brand's music and the style's default.
   */
  music?: string
  /**
   * ENG-2484: what a remake of the source competitor ad must keep (its format, timing, mood), a few short
   * lines from its kept recipe's deep breakdown. Each line goes into the prompt as a direction. Timings are
   * taken out (the plan sets its own); a line that still has a number, price, rating or proof word is left
   * out, with a note.
   */
  keep?: string[]
  /** ENG-2227: the brand's own music, set by the caller from the brand workspace. Not an MCP input. */
  brandMusic?: { line: string; source: 'brand' | 'brand voice' }
  /** ENG-2259: the brand's product photo (a library id) that start_video sends as @Image 1. Not an MCP input. */
  productPhotoId?: string
}

export type AdPlanBeat = {
  startSec: number
  endSec: number
  job: AdBeatJob
  line?: string
  onScreen?: string
}

export type AdPlan = {
  medium: 'video'
  /** Set only on a Reel (ENG-2037). An ad plan has no mode field, so its output is unchanged. */
  mode?: 'reel'
  template: { id: string; name: string; evidence: string }
  style: { id: string; name: string }
  hookPattern: { id: string; name: string } | null
  goal: AdGoal
  /** Hook patterns that pair with this template and suit the goal. */
  suggestedHookPatterns: string[]
  /**
   * Things to look at before rendering: a hook pattern or style that does not suit the template, a
   * length clamped to the template's cap, an alias that was mapped (ENG-1951).
   */
  notes: string[]
  claimRule: typeof AD_CLAIM_RULE
  durationSec: number
  /** True when the cut is under 10 s and keeps only the template's cut-down beats. */
  cutdown: boolean
  prompt: string
  startVideo: {
    model: typeof AD_VIDEO_MODEL
    duration: number
    ratio: typeof AD_RATIO
    resolution: typeof AD_VIDEO_RESOLUTION
    generateAudio: boolean
    /** ENG-2268: the shared never list (`AD_NEVER_PROMPT`), sent as the video's negative prompt. */
    negativePrompt: typeof AD_NEVER_PROMPT
  }
  beats: AdPlanBeat[]
  /** Burned in after the render. The video itself has no text. */
  captions: { startSec: number; endSec: number; text: string }[]
  captionStyle: AdStyle['captions']
  /** The hook caption's style. A hook pattern can differ from the rest of the ad (H4 runs word by word). */
  hookCaptionStyle: AdStyle['captions']
  captionPlacement: typeof AD_CAPTION_PLACEMENT_UPPER | typeof AD_CAPTION_PLACEMENT_LOWER
  /** `lower` when a person is on camera, so the burn stays off the face. `upper` for hands and product. */
  captionAnchor: 'upper' | 'lower'
  /** Where the captions' font, colours and layout come from. Passed through, never loaded here. */
  captionLook: { styleSetId: string | null; source: 'style set' | 'brand default'; note: string }
  /** ENG-2210: the background music in the prompt, and where it came from. */
  music: { line: string; source: AdMusicSource }
  /** Brief fields the plan filled with a stand-in. The AI check (ENG-1832) fails an ad with no offer or cta. */
  missing: string[]
  /**
   * Only when the brief has `shots`. `source` says whether the timeline follows them or fell back to
   * the template's beats (`notes` says why). `averageShotSec` is the source ad's measured pace.
   */
  timing?: { source: 'shots' | 'template'; shotCount: number; averageShotSec: number; jumpCuts: boolean }
  /**
   * ENG-2015 part 4: the free plan check (`plan-check.ts`). What check_ad would fail or warn on that the
   * plan already shows, each with its check id, where and a fix. Not on a slideshow plan.
   */
  planCheck?: PlanCheck
}

/**
 * The plan for the image template (ENG-1951): one still through start_image, no beats and no length.
 * ENG-2070 item 6: nothing lays the three captions over the still. The plan says so in `notes`
 * (AD_IMAGE_CAPTIONS_NOT_ADDED); the person adds them in an editor, where `captionPlacement` says.
 */
export type AdImagePlan = {
  medium: 'image'
  template: { id: string; name: string; evidence: string }
  style: { id: string; name: string }
  goal: AdGoal
  notes: string[]
  claimRule: typeof AD_CLAIM_RULE
  prompt: string
  /** Pass with `prompt` to start_image. No model: Auto picks. A library product image goes in `references`. */
  startImage: { shape: typeof AD_IMAGE_SHAPE; quality: typeof AD_IMAGE_QUALITY; count: 1 }
  captions: { slot: 'headline' | 'offer' | 'cta'; text: string }[]
  captionStyle: 'headline'
  captionPlacement: typeof AD_IMAGE_CAPTION_PLACEMENT
  captionLook: AdPlan['captionLook']
  missing: string[]
}

/** The templates with a 30 s beat list, for the note on a template that stops at 20 s: "a, b and c". */
const LONG_TEMPLATE_IDS = AD_TEMPLATES.filter((template) => template.long).map((template) => template.id).join(', ').replace(/, ([^,]+)$/, ' and $1')

const DEFAULTS = {
  hook: 'Wait, you need to see this.',
  problem: 'the usual hassle',
  person: 'A person in their twenties in everyday clothes, natural hair and make-up',
} as const

function clean(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * The product name inside the prompt's parentheses.
 * A `)` would close that parenthesis early. A line break is a space, not a deleted character,
 * so "Dew\\nDrop" stays two words.
 */
export function productReferenceName(value: string | undefined): string {
  return (value ?? '')
    .replace(/\r\n|\n|\r/g, ' ')
    .replace(/\p{Cc}/gu, '')
    .replace(/['"‘’“”`]/g, '')
    .replace(/[()[\]{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Pack copy for the prompt. The words stay as read. Quotes and line breaks cannot break the sentence. */
export function packLabelText(value: string | undefined): string {
  return (value ?? '')
    .replace(/\r\n|\n|\r/g, ' ')
    .replace(/\p{Cc}/gu, '')
    .replace(/["“”]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function sentence(value: string): string {
  const trimmed = clean(value)
  if (!trimmed) return ''
  return /[.!?"]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

type SpeechFacts = {
  product: string
  hook: string
  problem?: string
  offer?: string
  claim?: string
  cta: string
  label?: string
}

/** Template lines that state a personal result the brief did not give. */
const INVENTED_SPEECH =
  /\bI was so done\b|\bThis fixed it\b|\bit fixes\b|\bI['’]ve used it\b|\bcoming back to\b|\bI had tried\b|\bI started using\b|\bhow I use it\b|\bThis one\? Done\b|\bthe whole routine\b|\bLet me show you\b/i

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length
}

export function spokenWordCount(beats: readonly { line?: string }[]): number {
  return beats.reduce((sum, beat) => sum + wordCount(beat.line ?? ''), 0)
}

function leadCapital(text: string): string {
  return text.replace(/^([a-z])/, (letter) => letter.toUpperCase())
}

function groundSentence(text: string, facts: SpeechFacts): string {
  const trimmed = text.trim()
  if (!trimmed || !INVENTED_SPEECH.test(trimmed)) return trimmed
  const productLine = `This is ${facts.product}.`
  const head = trimmed.match(/^(One:|Two:|Three:|This one\?)\s*/i)?.[1].toLowerCase() ?? ''
  if (head.startsWith('one') && facts.problem) return `One: ${leadCapital(sentence(facts.problem))}`
  if (head.startsWith('two') && facts.claim) return `Two: ${leadCapital(sentence(facts.claim))}`
  if (head.startsWith('three') && facts.offer) return `Three: ${leadCapital(sentence(facts.offer))}`
  if (head.startsWith('this one') && facts.problem) return `This one? ${leadCapital(sentence(facts.problem))}`
  if (facts.problem && /\b(fixes|done with)\b/i.test(trimmed)) return leadCapital(sentence(facts.problem))
  return productLine
}

/**
 * ENG-2381: a numbered line whose placeholder came back empty ("Three: {offer}." with no offer is
 * "Three: ."). It is never said.
 */
const EMPTY_NUMBERED = /^(One|Two|Three):\s*[.!?]*$/i

/** True when a spoken line is only a number with nothing after it. */
function isEmptyNumberedLine(text: string): boolean {
  return EMPTY_NUMBERED.test(text.trim())
}

function groundSpokenLine(line: string, facts: SpeechFacts): string {
  // A "?" inside "This one?" is not the end of the line when more words follow.
  const parts = line
    .split(/(?<=[.!])\s+/)
    .filter((part) => !isEmptyNumberedLine(part))
    .map((part) => groundSentence(part, facts))
    .filter(Boolean)
  const unique: string[] = []
  for (const part of parts) {
    if (unique[unique.length - 1] !== part) unique.push(part)
  }
  return unique.join(' ')
}

function withLine(beat: AdPlanBeat, line: string): AdPlanBeat {
  if (!line) {
    const { line: _dropped, ...rest } = beat
    return rest
  }
  return { ...beat, line }
}

function withSaid(entry: string, line: string): string {
  const stripped = entry.replace(/ They say: "[^"]*"/g, '').replace(/\s+/g, ' ').trim()
  return line ? `${stripped} They say: "${line}"` : stripped
}

function withTimes(entry: string, startSec: number, endSec: number): string {
  return entry.replace(/^\d+(?:\.\d+)?-\d+(?:\.\d+)?s:/, `${startSec}-${endSec}s:`)
}

/** One spoken sentence, for the "said twice" check. Trailing punctuation does not make a new sentence. */
export function spokenSentenceKey(text: string): string {
  return text.toLowerCase().replace(/[.!?]+$/g, '').replace(/\s+/g, ' ').trim()
}

function spokenSentenceKeys(text: string): string[] {
  return text.split(/(?<=[.!])\s+/).map(spokenSentenceKey).filter(Boolean)
}

function productMentions(text: string, product: string): number {
  const name = product.trim()
  if (!name) return 0
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return (text.match(new RegExp(escaped, 'gi')) ?? []).length
}

/** Clauses a longer line already used, so a later beat cannot say them again as their own sentence. */
const SPENT_CLAUSES = ['how you use it', 'take a closer look', 'take a look', 'up close'] as const

function keysFor(line: string): string[] {
  const keys = spokenSentenceKeys(line)
  const whole = spokenSentenceKey(line)
  for (const clause of SPENT_CLAUSES) {
    if (whole.includes(clause)) keys.push(clause)
  }
  return keys
}

type SpeechState = { keys: Set<string>; names: number }

function remembers(line: string, facts: SpeechFacts, state: SpeechState): void {
  for (const key of keysFor(line)) state.keys.add(key)
  state.names += productMentions(line, facts.product)
}

function canSay(line: string, facts: SpeechFacts, state: SpeechState): boolean {
  const trimmed = line.trim()
  if (!trimmed) return false
  const keys = keysFor(trimmed)
  if (keys.length === 0 || keys.some((key) => state.keys.has(key))) return false
  if (facts.label && trimmed.toLowerCase().includes(facts.label.toLowerCase())) return false
  if (INVENTED_SPEECH.test(trimmed)) return false
  if (state.names + productMentions(trimmed, facts.product) > 2) return false
  return true
}

function problemSentence(problem: string): string {
  const body = sentence(problem).replace(/[.!?]+$/g, '')
  return `The problem is ${body.charAt(0).toLowerCase()}${body.slice(1)}.`
}

/**
 * ENG-2381: "you use it once" is gone. Viewers heard it as "single use", a claim no brand made.
 * This wording says nothing about the product.
 */
function productUseSentence(product: string): string {
  return `This is ${product}, and here’s how you use it.`
}

function ctaLookSentence(cta: string): string {
  const body = sentence(cta).replace(/[.!?]+$/g, '')
  return `Take a closer look, then ${body.charAt(0).toLowerCase()}${body.slice(1)}.`
}

/**
 * Show-and-use lines. They name no result, and they do not read the pack. ENG-2381: they speak to the
 * viewer. A stage direction ("Hold it up beside your face", "Turn it toward the light") describes an
 * action, so it can be a shot's action, never a spoken line. "You use it once" is retired: it sounds
 * like a single-use claim.
 */
const SHOW_LINES = ['Here’s how you use it.', 'Take a closer look.', 'See it up close.'] as const

function briefBodies(facts: SpeechFacts): string[] {
  return [facts.hook, facts.problem, facts.offer, facts.claim, facts.cta]
    .filter((item): item is string => Boolean(item))
    .map((item) => spokenSentenceKey(sentence(item)))
}

function isBriefSentence(line: string, facts: SpeechFacts): boolean {
  const body = spokenSentenceKey(line.replace(/^(One:|Two:|Three:|This one\?)\s*/i, ''))
  if (briefBodies(facts).includes(body) || briefBodies(facts).includes(spokenSentenceKey(line))) return true
  return ['two: look at this', 'okay, first time trying this', 'no way'].includes(spokenSentenceKey(line))
}

/** Several brief facts in one beat become one sentence, so the plan check does not split the beat. */
function asOneSentence(line: string): string {
  const parts = line.split(/(?<=[.!])\s+/).map((part) => part.trim()).filter(Boolean)
  if (parts.length <= 1) return line.trim()
  const bodies = parts.map((part) => part.replace(/[.!?]+$/g, ''))
  const rest = bodies.slice(1).join(', ')
  return `${bodies[0]}, ${rest.charAt(0).toLowerCase()}${rest.slice(1)}.`
}

function take(line: string, facts: SpeechFacts, state: SpeechState): string {
  const next = line.trim()
  if (!canSay(next, facts, state)) return ''
  remembers(next, facts, state)
  return next
}

function firstLine(options: readonly string[], facts: SpeechFacts, state: SpeechState): string {
  for (const option of options) {
    const taken = take(option, facts, state)
    if (taken) return taken
  }
  return ''
}

function lineForBeat(job: AdPlanBeat['job'], grounded: string, facts: SpeechFacts, state: SpeechState): string {
  const one = grounded ? asOneSentence(grounded) : ''
  const prefix = /^(One:|Two:|Three:|This one\?)/i.test(one)
  const partsAreBrief = grounded
    ? spokenSentenceKeys(grounded).every((key) => briefBodies(facts).includes(key) || isBriefSentence(key, facts))
    : false
  if (one && (prefix || isBriefSentence(one, facts) || partsAreBrief)) {
    const kept = take(one, facts, state)
    if (kept) return kept
  }
  if (job === 'hook') return firstLine([sentence(facts.hook)], facts, state)
  if (job === 'problem' && facts.problem) return firstLine([problemSentence(facts.problem), leadCapital(sentence(facts.problem))], facts, state)
  if (job === 'offer') return firstLine([leadCapital(sentence(facts.offer ?? ''))], facts, state)
  if (job === 'cta') return firstLine([leadCapital(sentence(facts.cta)), ...SHOW_LINES], facts, state)
  const intro = state.names === 0 ? [`This is ${facts.product}.`] : []
  return firstLine([...intro, ...SHOW_LINES], facts, state)
}

/** Longer single sentences for a short line. The first one that has not been said yet is used. */
function longerOptions(line: string, facts: SpeechFacts): string[] {
  const options: string[] = []
  if (facts.problem && spokenSentenceKey(line) === spokenSentenceKey(leadCapital(sentence(facts.problem)))) options.push(problemSentence(facts.problem))
  if (facts.problem && spokenSentenceKey(line) === spokenSentenceKey(`One: ${leadCapital(sentence(facts.problem))}`)) {
    const body = sentence(facts.problem).replace(/[.!?]+$/g, '')
    options.push(`One: the problem is ${body.charAt(0).toLowerCase()}${body.slice(1)}.`)
  }
  if (spokenSentenceKey(line) === spokenSentenceKey(`This is ${facts.product}.`)) {
    options.push(productUseSentence(facts.product))
    options.push(`This is ${facts.product}, and you can see it up close.`)
  }
  if (line === 'Here’s how you use it.') options.push('Here’s how you use it, start to finish.')
  if (line === 'Take a closer look.') options.push('Take a closer look at it.')
  if (line === 'See it up close.') options.push('See it up close, from every side.')
  if (facts.cta && spokenSentenceKey(line) === spokenSentenceKey(leadCapital(sentence(facts.cta)))) options.push(ctaLookSentence(facts.cta))
  return options
}

const NUMBER_WORDS = ['One', 'Two', 'Three'] as const
const NUMBERED = /^(One|Two|Three):\s*/i

/**
 * ENG-2381: the numbered lines a plan keeps, counted again from "One:". A dropped or rewritten line
 * ("Three: {offer}." with no offer, "One: it fixes…" with no problem) left "Two:" with no "One:".
 * A single numbered line loses its number: "Two:" alone counts nothing.
 */
export function renumberSpokenLines<T extends { line?: string }>(beats: readonly T[]): T[] {
  const numbered = beats.flatMap((beat, index) => (beat.line && NUMBERED.test(beat.line) ? [index] : []))
  if (numbered.length === 0) return [...beats]
  return beats.map((beat, index) => {
    const at = numbered.indexOf(index)
    if (at === -1 || !beat.line) return beat
    const body = beat.line.replace(NUMBERED, '')
    const line = numbered.length === 1 || at >= NUMBER_WORDS.length ? leadCapital(body) : `${NUMBER_WORDS[at]}: ${body}`
    return { ...beat, line }
  })
}

/**
 * Talking templates: one distinct spoken line per beat.
 * Lines stay inside the brief. A sentence is never reused to fill the word budget, and the pack
 * text is never read aloud. A thin brief stops short of 90% rather than invent a personal line.
 */
export function paceSpeakingTimeline(
  beats: readonly AdPlanBeat[],
  timeline: readonly string[],
  durationSec: number,
  facts: SpeechFacts,
  dropSilent = true,
): { beats: AdPlanBeat[]; timeline: string[] } {
  const state: SpeechState = { keys: new Set(), names: 0 }
  const drafted = beats.map((beat, index) => {
    const grounded = beat.line ? groundSpokenLine(beat.line, facts) : ''
    const line = lineForBeat(beat.job, grounded, facts, state)
    const drop = dropSilent && !line && !beat.onScreen && beat.job !== 'hook'
    return { beat: withLine(beat, line), entry: timeline[index] ?? '', drop }
  }).filter((item) => !item.drop)

  let nextBeats = drafted.map((item) => item.beat)
  let nextTimeline = drafted.map((item) => item.entry)
  if (nextBeats.length !== beats.length && nextBeats.length > 0) {
    const weights = nextBeats.map((beat) => Math.max(1, beat.endSec - beat.startSec))
    const total = weights.reduce((sum, weight) => sum + weight, 0)
    let elapsed = 0
    nextBeats = nextBeats.map((beat, index) => {
      const startSec = index === 0 ? 0 : Math.round((elapsed / total) * durationSec)
      elapsed += weights[index]
      const endSec = index === nextBeats.length - 1 ? durationSec : Math.max(startSec + 1, Math.round((elapsed / total) * durationSec))
      return { ...beat, startSec, endSec }
    })
    nextTimeline = nextTimeline.map((entry, index) => withTimes(entry, nextBeats[index].startSec, nextBeats[index].endSec))
  }

  const budget = speechWordBudget(durationSec)
  const skipped = new Set<number>()
  while (spokenWordCount(nextBeats) < budget && skipped.size < nextBeats.length) {
    let target = -1
    for (let index = 0; index < nextBeats.length; index += 1) {
      if (skipped.has(index)) continue
      const line = nextBeats[index].line ?? ''
      if (longerOptions(line, facts).length === 0) continue
      if (target === -1 || wordCount(line) < wordCount(nextBeats[target].line ?? '')) target = index
    }
    if (target === -1) break
    const current = nextBeats[target].line ?? ''
    // Judge the longer line against the other beats. Forgetting this line's keys would also
    // forget a clause another beat still says, and the same words would come back.
    const others: SpeechState = { keys: new Set(), names: 0 }
    nextBeats.forEach((beat, index) => {
      if (index !== target && beat.line) remembers(beat.line, facts, others)
    })
    const next = longerOptions(current, facts).find((option) => canSay(option, facts, others)) ?? ''
    if (!next) {
      skipped.add(target)
      continue
    }
    nextBeats[target] = { ...nextBeats[target], line: next }
  }
  nextBeats = renumberSpokenLines(nextBeats)

  return {
    beats: nextBeats,
    timeline: nextBeats.map((beat, index) => withSaid(withTimes(nextTimeline[index] ?? '', beat.startSec, beat.endSec), beat.line ?? '')),
  }
}

/** Rounds and clamps to the library's range, or to a template's own cap when one is given. */
export function clampAdDuration(durationSec: number | undefined, maxSec: number = AD_DURATION_MAX): number {
  const rounded = Math.round(durationSec ?? AD_DURATION_DEFAULT)
  if (!Number.isFinite(rounded)) return AD_DURATION_DEFAULT
  return Math.min(Math.min(maxSec, AD_DURATION_MAX), Math.max(AD_DURATION_MIN, rounded))
}

function fill(text: string | undefined, values: Record<string, string>): string {
  if (!text) return ''
  // `{claim|look at this}` says the fallback when the brief has no claim.
  const filled = text.replace(/\{(\w+)(?:\|([^}]*))?\}/g, (_, key: string, fallback?: string) => values[key] || (fallback ?? ''))
  // "{offer}. {cta}" with an offer that already ends a sentence, or with no offer at all.
  return clean(filled.replace(/([.!?])\./g, '$1').replace(/^[\s.]+/, ''))
    .replace(/(^|[.!?] )([a-z])/g, (_, before: string, letter: string) => before + letter.toUpperCase())
    // A "pov:" caption stays lower case and never doubles when the hook already starts with it.
    .replace(/^pov:\s*(pov:\s*)?/i, 'pov: ')
}

/** The beat list a cut starts from: the 30 s `long` list over 20 s when the template has one, else the 15 s beats. */
function baseBeats(template: AdTemplate, durationSec: number): readonly AdBeat[] {
  return durationSec > AD_LONG_OVER && template.long ? template.long : template.beats
}

/**
 * `adPlanCaptions`: the only burned-in caption text.
 * Word for word the plan's on-screen lines, with those timings.
 * Spoken lines, voiceover, and a page brief's generated speech are not captions.
 */
export function adPlanCaptions(beats: readonly AdPlanBeat[]): { job: AdBeatJob; startSec: number; endSec: number; text: string }[] {
  const captions: { job: AdBeatJob; startSec: number; endSec: number; text: string }[] = []
  for (const beat of beats) {
    const text = beat.onScreen?.replace(/\s+/g, ' ').trim().slice(0, 180) ?? ''
    if (!text || beat.endSec <= beat.startSec) continue
    // A caption held over the next beat (a Reel's `holds`, ENG-2137) stays one caption, not a flash and a repeat.
    const last = captions[captions.length - 1]
    if (last && last.text === text && Math.abs(last.endSec - beat.startSec) < 0.05) {
      last.endSec = beat.endSec
      continue
    }
    captions.push({ job: beat.job, startSec: beat.startSec, endSec: beat.endSec, text })
  }
  return captions
}

/** The `captions` array on a video plan, including a Reel. Always `adPlanCaptions`, so the burn cannot diverge. */
export function planCaptions(beats: readonly AdPlanBeat[]): { startSec: number; endSec: number; text: string }[] {
  return adPlanCaptions(beats).map(({ startSec, endSec, text }) => ({ startSec, endSec, text }))
}

/**
 * Brief captions, in one place. A claim is the hook caption for every hook pattern.
 * A problem the brief did not give is left blank, never a stand-in.
 */
function briefCaption(
  caption: string | undefined,
  job: AdBeat['job'],
  values: Record<string, string>,
  problemGiven: boolean,
): string | undefined {
  const next = job === 'hook' && values.claim ? '{claim}' : caption
  if (!problemGiven && next?.includes('{problem}')) return ''
  return next
}

/**
 * Prompt text. A problem the brief did not give is left out, never a stand-in.
 * A result sentence that depends on `{problem}` is dropped, not blanked.
 */
function withoutEmptyProblem(text: string): string {
  return text
    .replace(/[^.!?]*\bresult\b[^.!?]*\{problem\}[^.!?]*[.!?]?\s*/gi, ' ')
    .replace(/:\s*\{problem\}\.\s*/g, '. ')
    .replace(/\s+(with|for)\s+\{problem\}/gi, '')
    .replace(/\{problem\}/g, '')
}

function promptFill(text: string | undefined, values: Record<string, string>, problemGiven: boolean): string {
  const source = !problemGiven && text?.includes('{problem}') ? withoutEmptyProblem(text) : text
  return fill(source, values)
}

/**
 * Retimes the beats to the cut, keeping their proportions. A cut under 10 s keeps only the
 * `cutdown` beats, and its last beat carries the offer so the short cut still has one. A cut over
 * 20 s starts from the template's `long` list, so a 30 s ad gets more beats, not thinner ones.
 */
function timeBeats(template: AdTemplate, durationSec: number): AdBeat[] {
  const cutdown = durationSec < AD_CUTDOWN_UNDER
  const base = baseBeats(template, durationSec)
  const kept = cutdown ? base.filter((beat) => beat.cutdown) : base
  const total = kept.reduce((sum, beat) => sum + (beat.endSec - beat.startSec), 0)
  let elapsed = 0
  return kept.map((beat, index) => {
    const startSec = Math.round((elapsed / total) * durationSec)
    elapsed += beat.endSec - beat.startSec
    const endSec = index === kept.length - 1 ? durationSec : Math.round((elapsed / total) * durationSec)
    const last = index === kept.length - 1
    const withOffer = (text: string | undefined) => (text && !text.includes('{offer}') ? `{offer}. ${text}` : text)
    return {
      ...beat,
      startSec,
      endSec,
      ...(cutdown && last ? { line: withOffer(beat.line), onScreen: withOffer(beat.onScreen) } : {}),
    }
  })
}

/** Swaps the template's hook beat for the pattern's opening, keeping its timing and cut-down mark. */
function withHookPattern(template: AdTemplate, pattern: AdHookPattern | null): AdTemplate {
  if (!pattern) return template
  const stills = template.id === 'slideshow'
  const swap = (beats: readonly AdBeat[]) =>
    beats.map((beat) => {
      if (beat.job !== 'hook') return beat
      const line = pattern.hook.line === undefined ? beat.line : pattern.hook.line ?? undefined
      // A slideshow is still photographs. The pattern may change the caption, not the camera.
      if (stills) return { ...beat, onScreen: pattern.hook.onScreen, line }
      return { ...beat, camera: pattern.hook.camera, action: pattern.hook.action, onScreen: pattern.hook.onScreen, line }
    })
  return { ...template, beats: swap(template.beats), ...(template.long ? { long: swap(template.long) } : {}) }
}

/** The `@Image N` numbers: the person first (when the template shows a face), then the product. */
function imageNumbers(template: AdTemplate, brief: AdBrief): { person?: number; product?: number } {
  const person = Boolean(brief.personImage && template.cast !== 'none' && template.cast !== 'hands only')
  return {
    ...(person ? { person: 1 } : {}),
    ...(brief.productImage ? { product: person ? 2 : 1 } : {}),
  }
}

/** The brief's setting when it gives one, else the style's (ENG-2137). */
function settingLine(brief: Pick<AdBrief, 'setting'>, style: AdStyle): string {
  return `Setting: ${sentence(clean(brief.setting) || style.setting)}`
}

const CAST_ORDER: readonly AdCast[] = ['none', 'hands only', 'one person', 'two people']
// Each is matched against a whole clause of the brief's person (split at . ! ? ; ,), never a word inside a
// description: "A silent, thoughtful barista" or "Product only in the opening, then a woman" stays a description.
const BRIEF_NO_PEOPLE =
  /^(no (people|person|humans?|hands)( at all| on screen| in (the )?shot)?|(nobody|no one) on screen|(the )?product only|only the product|without (any )?(people|a person))$/i
const BRIEF_HANDS_ONLY = /^(hands? only|only (the |their |a )?hands?( on screen| show)?|just (the )?hands|no faces?( on screen)?|faceless)$/i
const SPEECH_WORD = '(speech|speaking|talking|voice|voices|voiceover|voice-over|dialogue|narration|spoken (lines|words))'
const BRIEF_NO_SPEECH = new RegExp(
  `^(no ${SPEECH_WORD}(( or| and|,) ${SPEECH_WORD})*( at all)?|silent|wordless|(no one|nobody) (speaks|talks)|(they |he |she )?(doesn['’]t|does not|don['’]t|do not|never) (speak|speaks|talk|talks))$`,
  'i',
)
const CAST_PATTERNS = [BRIEF_NO_PEOPLE, BRIEF_HANDS_ONLY, BRIEF_NO_SPEECH]

export type BriefCast = {
  /** The template's cast, or a narrower one the brief asked for. Never a wider one. */
  cast: AdCast
  /** False when the brief says no one speaks. */
  speech: boolean
  /** The brief's person without the cast and speech sentences: what is left describes who is on screen. */
  person: string
  /** The phrases that narrowed the cast or silenced it, for the plan's notes. */
  asked: string[]
  /** With no people, the animal the brief names as its character ("kitten", "ginger cat"), lower case (ENG-2290). */
  animal?: string
}

// ENG-2290: "No people at all. A kitten is the only character." keeps the kitten. Up to two words before the
// animal ("ginger cat", "fluffy white kitten") are kept; the article is not.
const BRIEF_ANIMAL =
  /\b(?:an?|the|one|our|your|their|my)\s+((?:[a-z-]+\s+){0,2}?(?:kittens?|cats?|pupp(?:y|ies)|dogs?|pups?|hamsters?|rabbits?|bunn(?:y|ies)|guinea pigs?|parrots?|budgies?|birds?|goldfish|fish|horses?|pon(?:y|ies)|ferrets?|tortoises?|turtles?|lizards?|geckos?|pets?))\b/i

/** The narrower of two casts. A missing one changes nothing, so a cast is never widened. */
function narrowestCast(cast: AdCast, other: AdCast | undefined): AdCast {
  return other ? CAST_ORDER[Math.min(CAST_ORDER.indexOf(cast), CAST_ORDER.indexOf(other))] : cast
}

/** ENG-2284: a cast option wider than the template's is kept to the template's, and the note says so. */
function widerCastNote(template: AdTemplate, option: AdCast | undefined): string | null {
  if (!option || CAST_ORDER.indexOf(option) <= CAST_ORDER.indexOf(template.cast)) return null
  const shows = template.cast === 'none' ? 'no people' : template.cast === 'hands only' ? 'only hands' : template.cast
  return `cast "${option}" was not used: ${template.name} shows ${shows} at most, and a cast is never widened.`
}

/**
 * ENG-2137 / ENG-2284: swaps every shot a narrowed cast may not show. With no people, any person or hand
 * becomes a product-only shot (or the brief's animal, ENG-2290); with hands only, a face or a person not
 * framed on the hands becomes a hands-only shot. A cast that was not narrowed keeps every shot.
 */
function castShotSwapper(narrowed: boolean, cast: AdCast, animal?: string): <T extends { camera: string; action: string }>(shot: T) => T {
  const noPeople = cast === 'none'
  const replacements = animal
    ? ANIMAL_SHOTS.map((shot) => ({ camera: shot.camera.replaceAll('{animal}', animal), action: shot.action.replaceAll('{animal}', animal) }))
    : noPeople ? PRODUCT_ONLY_SHOTS : HANDS_ONLY_SHOTS
  let swaps = 0
  return (shot) => {
    if (!narrowed) return shot
    if (noPeople ? !SHOWS_A_PERSON.test(`${shot.camera} ${shot.action}`) : hidesTheFace(shot)) return shot
    const swap = replacements[swaps % replacements.length]
    swaps += 1
    return { ...shot, ...swap }
  }
}

/**
 * ENG-2137: reads "No speech. Hands only." or "No people at all" from the brief's person. A faceless
 * brand writes these where it would describe the person, so they narrow the template's cast (a POV with a
 * person becomes hands only; a hands template becomes product only) and silence it. They never widen it.
 */
export function briefCast(templateCast: AdCast, person: string | undefined, option?: AdCast): BriefCast {
  // Clauses keep their own punctuation, so the description that is left reads as it was written.
  const clauses = clean(person).split(/(?<=[.!?;,])\s*/).filter(Boolean)
  const bare = (clause: string) => clause.replace(/[.!?;,]+$/, '').trim()
  const asked: string[] = []
  const said = (pattern: RegExp) => {
    const found = clauses.map(bare).filter((clause) => pattern.test(clause))
    asked.push(...found)
    return found.length > 0
  }
  const noPeople = said(BRIEF_NO_PEOPLE)
  const handsOnly = !noPeople && said(BRIEF_HANDS_ONLY)
  const noSpeech = said(BRIEF_NO_SPEECH)
  const wanted: AdCast = noPeople ? 'none' : handsOnly ? 'hands only' : templateCast
  const fromText = narrowestCast(wanted, templateCast)
  const cast = narrowestCast(fromText, option)
  // ENG-2284: the cast option is named in the notes when it is what narrowed the cast.
  if (option && cast !== fromText) asked.push(`cast: ${option}`)
  const rest = clauses.filter((clause) => !CAST_PATTERNS.some((pattern) => pattern.test(bare(clause))))
  const described = rest.join(' ').replace(/[,;]\s*$/, '').trim()
  const animal = cast === 'none' ? described.match(BRIEF_ANIMAL)?.[1].toLowerCase() : undefined
  return { cast, speech: !noSpeech, person: described, asked, ...(animal ? { animal } : {}) }
}

/** The people forms of BRIEF_NO_PEOPLE. "No hands" or "Product only" in a setting is not a statement about people. */
const SAYS_PEOPLE = /\b(people|person|humans?|nobody|no one)\b/i
const ANIMAL_CHARACTER = new RegExp(`^${BRIEF_ANIMAL.source} is the (only|main) character$`, 'i')

/**
 * ENG-2319: `setting` is only where it happens, so "No people at all" there is not read and the Reel keeps its
 * person or hands. This note says so, and what to write in `person`. It changes nothing else in the plan.
 */
function noPeopleInSettingNote(setting: string | undefined, cast: AdCast, described: boolean): string | null {
  if (cast === 'none') return null
  const clauses = clean(setting).split(/(?<=[.!?;,])\s*/)
  const bare = clauses.map((clause) => clause.replace(/[.!?;,]+$/, '').trim())
  const said = bare.find((clause, index) =>
    BRIEF_NO_PEOPLE.test(clause) && SAYS_PEOPLE.test(clause)
    // "A quiet street, no people" is only the place when `person` says who is on screen.
    && !(described && clauses[index - 1]?.endsWith(',')))
  if (!said) return null
  const animal = bare.find((clause) => ANIMAL_CHARACTER.test(clause))
  const shows = cast === 'hands only' ? 'hands' : cast === 'two people' ? 'two people' : 'a person'
  return `"${said}" in setting is not read: this Reel still shows ${shows}. To plan it with no people, write "No people at all.${animal ? ` ${sentence(animal)}` : ''}" in person.`
}

/** A shot that shows a person, a character or a hand, so a Reel with no people cannot use it. */
const SHOWS_A_PERSON =
  /\b(hands?|fingers?|fingertips?|palms?|arms?|wrists?|they|them|their|someone|person|people|characters?|woman|man|girl|boy|friends?|kids?|child|faces?|skin|lips|cheeks?|smiles?)\b/i
/** A shot that shows a face or more than hands, so a hands-only Reel cannot use it. */
const SHOWS_A_FACE =
  /\b(faces?|smiles?|smiling|grins?|grinning|eyes|eyebrows?|wide-eyed|stares?|staring|lips|mouth|cheeks?|nods?|laughs?|shrugs?|expression|selfie|head|front camera|(to|at|into) the camera|medium shot|wide shot|upper body|talks?|speaks?|says?)\b/i
/** A shot about a person that never says it is close on the hands: in a hands-only Reel it may show a face. */
const SHOWS_SOMEONE = /\b(they|them|their|someone|person|characters?)\b/i
const ON_THE_HANDS = /\b(hands?|fingers?|fingertips?|first person|pov)\b/i

function hidesTheFace(shot: { camera: string; action: string }): boolean {
  const text = `${shot.camera} ${shot.action}`
  return !SHOWS_A_FACE.test(text) && (!SHOWS_SOMEONE.test(text) || ON_THE_HANDS.test(text))
}

/** Hands-only shots for a Reel whose brief asked for hands only (ENG-2137). No face, no claims. */
const HANDS_ONLY_SHOTS: readonly { camera: string; action: string }[] = [
  { camera: 'Close-up on the hands.', action: 'A hand picks up {product}.' },
  { camera: 'Close, from above.', action: 'Two hands turn {product} over once.' },
  { camera: 'Macro.', action: 'A fingertip traces the edge of {product}.' },
  { camera: 'First person, looking down.', action: 'A hand sets {product} down on the table.' },
  { camera: 'Close-up on the hands.', action: 'Hands hold {product} up close to the lens.' },
  { camera: 'Top-down.', action: 'Hands slide {product} into the centre of the frame.' },
]

/** Product-only shots for a Reel whose brief asked for no people (ENG-2137). No hands, no claims. */
const PRODUCT_ONLY_SHOTS: readonly { camera: string; action: string }[] = [
  { camera: 'Slow push-in.', action: '{product} stands alone in frame and the light moves across it.' },
  { camera: 'Close-up, shallow focus.', action: 'The focus pulls slowly across {product}.' },
  { camera: 'Slow orbit.', action: 'The camera circles {product}, which stands still.' },
  { camera: 'Top-down.', action: '{product} sits centre frame on its own.' },
  { camera: 'Low angle, close.', action: 'A soft shadow slides across {product}.' },
  { camera: 'Macro.', action: 'A close detail of {product} fills the frame.' },
  { camera: 'Wide, locked off.', action: '{product} stands in the setting, nothing else moving.' },
  { camera: 'Slow pull-back.', action: 'The frame opens out from a detail to the whole of {product}.' },
]

/**
 * Shots for a Reel with no people whose brief names an animal as the character (ENG-2290). The animal and the
 * product, no person, hand or claim. `{animal}` is the brief's animal, for example "kitten".
 */
const ANIMAL_SHOTS: readonly { camera: string; action: string }[] = [
  { camera: 'Close, at {animal} height.', action: 'The {animal} sniffs {product}.' },
  { camera: 'Low angle, shallow focus.', action: 'The {animal} pads into frame towards {product}.' },
  { camera: 'Macro.', action: 'A paw taps {product}.' },
  { camera: 'Top-down.', action: 'The {animal} curls up beside {product}.' },
  { camera: 'Close-up, slow push-in.', action: 'The {animal} looks up from {product}, whiskers twitching.' },
  { camera: 'Wide, locked off.', action: 'The {animal} and {product} in the setting, the {animal} the only one moving.' },
]

function castLines(template: AdTemplate, person: string, brief: AdBrief, animal?: { name: string; described: string }): string[] {
  const lines: string[] = []
  if (template.cast === 'one person') {
    lines.push(`${sentence(person)} ${template.castNote ?? 'Same face and clothes in every moment.'}`)
  } else if (template.cast === 'two people') {
    lines.push('Two people, the same two in every moment.')
  } else if (template.cast === 'hands only') {
    lines.push('Only hands show. No face.')
  } else if (animal) {
    lines.push(`No people and no hands. ${sentence(animal.described)} The same ${animal.name} in every moment.`)
  } else {
    lines.push('No people.')
  }
  const images = imageNumbers(template, brief)
  if (images.person) {
    lines.push(`@Image ${images.person} supplies the person’s face and clothes.`)
  }
  if (images.product && brief.packaging === 'none') {
    const name = productReferenceName(brief.product)
    lines.push(`@Image ${images.product} (${name}) supplies the product. ${AD_PRODUCT_NO_PACK_RULE} Show it large in frame, with no extra writing. Keep its exact proportions.`)
  } else if (images.product) {
    const name = productReferenceName(brief.product)
    const label = packLabelText(brief.labelText)
    const framing = label
      ? `The label reads exactly: ${label}. Show the front of the pack, large in frame, with no extra writing.`
      : 'Show the front of the pack, large in frame, with no extra writing.'
    lines.push(`@Image ${images.product} (${name}) supplies the product. ${AD_PRODUCT_LABEL_RULE} ${framing} Keep its exact packaging, colours and proportions.`)
  }
  if (isSoftProduct(brief)) lines.push(AD_SOFT_PRODUCT_RULE)
  return lines
}

export type AdPlanResult = { ok: true; plan: AdPlan | AdImagePlan } | { ok: false; error: string }

function captionLook(styleSetId: string | undefined): AdPlan['captionLook'] {
  const id = clean(styleSetId)
  return id
    ? { styleSetId: id, source: 'style set', note: `Captions take reel style set ${id}: its font, colours and layout.` }
    : { styleSetId: null, source: 'brand default', note: 'Captions take the brand’s default reel look: its font, colours and layout.' }
}

/** The image template: one still, three captions, start_image arguments. Shares the brief, the styles, the claim rule and the notes. */
function planImageAd(brief: AdBrief, template: AdTemplate, style: AdStyle, alias: ReturnType<typeof findAdFormatAlias>): AdPlanResult {
  const product = clean(brief.product)
  const goal: AdGoal = brief.goal ?? 'sales'
  const missing: string[] = []
  const notes: string[] = []
  if (alias) {
    notes.push(style.id === alias.style
      ? alias.note
      : `${alias.note.replace(/ in [\w-]+\.$/, '')} in ${style.id}.`)
  }
  const pattern = brief.hookPattern ? findAdHookPattern(brief.hookPattern) : null
  if (brief.hookPattern && !pattern) {
    return { ok: false, error: `No hook pattern called "${clean(brief.hookPattern)}". Call list_ad_templates.` }
  }
  const claim = clean(brief.claim)
  if (pattern && pattern.id !== 'H5') notes.push(`${pattern.id} ${pattern.name} times an opening shot. A still has none, so it was not used.`)
  if (pattern?.id === 'H5' && !claim) {
    missing.push('claim')
    notes.push('H5 Bold claim had no claim from the brief, so the hook line is the headline.')
  }
  notes.push(AD_IMAGE_CAPTIONS_NOT_ADDED)
  if (brief.durationSec !== undefined) notes.push('An image has no length; durationSec was not used.')
  if (!template.styles.includes(style.id)) {
    notes.push(`${style.name} is not a style ${template.name} lists (${template.styles.join(', ')}). It runs, but check the look fits.`)
  }
  const hook = clean(brief.hook)
  // A claim is the headline, so a missing hook line is not a gap.
  if (!hook && !claim) missing.push('hook')
  const cta = clean(brief.cta)
  if (!cta) missing.push('cta')
  const offer = clean(brief.offer)
  if (!offer) missing.push('offer')
  const values: Record<string, string> = {
    product,
    hook: claim || hook || DEFAULTS.hook,
    offer,
    cta: cta || AD_GOAL_CTA[goal],
    claim,
  }
  const captions = (template.still?.captions ?? [])
    .map((caption) => ({ slot: caption.slot, text: fill(caption.text, values) }))
    .filter((caption) => caption.text)
  const prompt = withKeep([
    `Portrait ${AD_RATIO} still image. ${template.name} ad for ${product}.`,
    `${sentence(template.camera ?? style.camera)} ${sentence(style.texture)}`,
    settingLine(brief, style),
    ...castLines(template, '', brief),
    sentence(fill(template.still?.action, values)),
    template.rule ?? '',
    KEEP_SLOT,
    'No text, captions or logos other than the product’s own. No floating product.',
    'No claims, numbers, prices, ratings or reviews anywhere in the image.',
  ], brief, template.cast, notes)
  return {
    ok: true,
    plan: {
      medium: 'image',
      template: { id: template.id, name: template.name, evidence: template.evidence },
      style: { id: style.id, name: style.name },
      goal,
      notes,
      claimRule: AD_CLAIM_RULE,
      prompt,
      startImage: { shape: AD_IMAGE_SHAPE, quality: AD_IMAGE_QUALITY, count: 1 },
      captions,
      captionStyle: 'headline',
      captionPlacement: AD_IMAGE_CAPTION_PLACEMENT,
      captionLook: captionLook(brief.styleSetId),
      missing,
    },
  }
}

const tenths = (value: number) => Math.round(value * 10) / 10

/**
 * ENG-2381: what a custom shot says: its own `line` when it has one, else its caption. A `line` with a
 * number, price, rating or proof word the brief did not give is not said; the caption is, with a note.
 */
function shotSpokenLine(
  shot: AdShot & { n: number },
  caption: string,
  values: Record<string, string>,
  problemGiven: boolean,
  notes: string[],
): string {
  const own = shot.line?.trim() ? promptFill(shot.line, values, problemGiven) : ''
  if (own) {
    const typed = shot.line ?? ''
    const typedOut = (['offer', 'claim'] as const).some((key) => values[key] && typed.replaceAll(`{${key}}`, ' ').toLowerCase().includes(values[key].toLowerCase()))
    const briefWords = Object.values(values).filter(Boolean).map((word) => word.toLowerCase()).sort((a, b) => b.length - a.length)
    const rest = briefWords.reduce((text, word) => text.split(word).join(' '), own.toLowerCase())
    if (!typedOut && !SHOT_CLAIM.test(rest.replace(/\bstep \d+\b/g, ' '))) return own.replace(/^["']|["']$/g, '').trim()
    notes.push(`Shot ${shot.n}’s line states a number, price, rating or proof word that is not from the brief, so its caption is said instead.`)
  }
  return caption
}

type FittedShot = AdShot & { n: number }

/**
 * Fits the measured shots to the plan's length and checks plan_ad's rules on the result. Returns the
 * fitted shots, or why they cannot be used (then nothing is planned, ENG-2380).
 */
function fitShots(
  shots: readonly AdShot[],
  durationSec: number,
  shows: { product: (shot: AdShot) => boolean; result: (shot: AdShot) => boolean; caption: (shot: AdShot) => string; claim: (shot: AdShot) => string | null },
): { ok: true; shots: FittedShot[] } | { ok: false; why: string } {
  if (shots.length === 0) return { ok: false, why: 'the shot list is empty' }
  if (shots.length > AD_SHOTS_MAX) return { ok: false, why: `${shots.length} shots is more than ${AD_SHOTS_MAX}` }
  if (Math.abs(shots[0].startSec) > 0.1) return { ok: false, why: `the first shot starts at ${shots[0].startSec}s, and the hook starts at 0s` }
  for (let i = 0; i < shots.length; i += 1) {
    if (!(shots[i].endSec > shots[i].startSec)) return { ok: false, why: `shot ${i + 1} ends before it starts` }
    if (i > 0 && Math.abs(shots[i].startSec - shots[i - 1].endSec) > 0.1) {
      return { ok: false, why: `shots ${i} and ${i + 1} leave a gap or overlap` }
    }
  }
  // Keep every cut where it falls in proportion. The last shot ends on the plan's length.
  const scale = durationSec / shots[shots.length - 1].endSec
  const fitted = shots.map((shot, i) => ({
    ...shot,
    n: i + 1,
    startSec: i === 0 ? 0 : tenths(shot.startSec * scale),
    endSec: i === shots.length - 1 ? durationSec : tenths(shots[i + 1].startSec * scale),
  }))
  const quick = fitted.find((shot) => shot.endSec - shot.startSec < AD_SHOT_MIN_SEC)
  if (quick) return { ok: false, why: `shot ${quick.n} would last under ${AD_SHOT_MIN_SEC}s at ${durationSec}s` }
  if (!fitted.some((shot) => shot.startSec < 3 && (shows.product(shot) || shows.result(shot)))) {
    return { ok: false, why: 'no shot in the first 3 seconds shows the product or the result' }
  }
  if (!shows.caption(fitted[0])) return { ok: false, why: 'the first shot has no on-screen text, so the hook has no caption' }
  if (!shows.product(fitted[fitted.length - 1])) return { ok: false, why: 'the last shot does not show the product' }
  for (const shot of fitted) {
    const word = shows.claim(shot)
    if (word) {
      return { ok: false, why: `shot ${shot.n} says "${word}", a number, price, rating or proof word that is not from the brief or sourceText` }
    }
  }
  return { ok: true, shots: fitted }
}

/** ENG-2380: every number the brief's own fields state (and a Reel's own lines). A number in a shot's text must be one of them. */
function briefSourceNumbers(brief: AdBrief, reelLines: readonly string[] = []): Set<string> {
  return sourceNumbers([brief.product, brief.problem, brief.hook, brief.offer, brief.cta, brief.claim, brief.labelText, brief.sourceText, ...reelLines])
}

/** ENG-2380: a refused shot list is an error naming the reason, with no plan and no quote. */
function shotsRefused(count: number, why: string): string {
  return `The ${count} shots were not planned: ${why}. Fix that and call plan_ad again. Nothing was planned or quoted.`
}

/**
 * plan_ad's rules for a custom shot list, for an ad and (ENG-2399) a Reel. A shot shows the product when
 * it uses the product image or names it. The brief's own words (product, hook, offer, claim, cta,
 * problem, and a Reel's promise, rehook and send) are taken out before the claim check. `hookCaption`
 * is the hook's caption when it does not come from the first shot (a Reel keeps its own hook).
 */
function checkShots(
  shots: readonly AdShot[],
  durationSec: number,
  values: Record<string, string>,
  problemGiven: boolean,
  numbers: ReadonlySet<string>,
  hookCaption?: string,
): ReturnType<typeof fitShots> {
  const product = values.product
  const briefWords = Object.values(values).filter(Boolean).map((word) => word.toLowerCase()).sort((a, b) => b.length - a.length)
  const withoutBriefWords = (text: string) => briefWords.reduce((rest, word) => rest.split(word).join(' '), text.toLowerCase())
  return fitShots(shots, durationSec, {
    product: (shot) => shot.image === 'product' || /\{product\}/.test(shot.action) || fill(shot.action, values).toLowerCase().includes(product.toLowerCase()),
    result: (shot) => /\bresult\b/i.test(shot.action),
    // Only asked of the first shot: the hook caption, as the beats will show it.
    caption: (shot) => hookCaption ?? fill(briefCaption(shot.onScreen, 'hook', values, problemGiven), values),
    // Step numbering, and a number the brief or sourceText states, are allowed (ENG-2380).
    // The offer and the claim may arrive only through {offer} and {claim}. Typing them out is a claim.
    // Camera is part of the Seedance prompt, so it is checked too.
    claim: (shot) => {
      const fields = [shot.camera, shot.action, shot.onScreen ?? '']
      for (const key of ['offer', 'claim'] as const) {
        const value = values[key]
        const typed = value && fields.some((field) => field.replaceAll(`{${key}}`, ' ').toLowerCase().includes(value.toLowerCase()))
        if (typed) return value
      }
      for (const field of fields) {
        const word = shotClaimWord(withoutBriefWords(fill(field, values)), numbers)
        if (word) return word
      }
      return null
    },
  })
}

/**
 * A shot for a Reel beat. It takes a matching template beat the Reel has not used yet. When every match
 * is used it takes the template's next Reel-only shot (ENG-2072), then any template beat not used yet, so
 * no action shows twice. Only a template with too few shots repeats, and then the one used longest ago,
 * never the last one. `used` maps a shot to the Reel beat that last used it.
 */
type ReelShot = Pick<AdBeat, 'camera' | 'action'>

function borrowedShot(
  beats: readonly AdBeat[],
  extras: readonly ReelShot[],
  from: readonly AdBeatJob[],
  used: Map<ReelShot, number>,
  at: number,
): ReelShot {
  const matches = from.flatMap((job) => beats.filter((beat) => beat.job === job))
  const pool: readonly ReelShot[] = matches.length ? matches : [beats[beats.length - 1]]
  const fresh = (candidate: ReelShot) => !used.has(candidate)
  const shot = pool.find(fresh)
    ?? extras.find(fresh)
    // The hook's shot is kept for the loop, which ends on the opening framing.
    ?? beats.find((beat) => beat.job !== 'hook' && fresh(beat))
    ?? [...pool].sort((a, b) => (used.get(a) ?? 0) - (used.get(b) ?? 0))[0]
  used.set(shot, at)
  return shot
}

/** ENG-2302: the instruction reader keeps at most six shots, each a few words. */
const OPERATOR_SHOTS_MAX = 6
const OPERATOR_SHOT_CHARS = 80

function operatorShotSentences(shots: readonly string[] | undefined): string[] {
  return (shots ?? [])
    .map((shot) => sentence(clean(shot).slice(0, OPERATOR_SHOT_CHARS).replace(/[.;,]+$/, '')))
    .filter(Boolean)
    .slice(0, OPERATOR_SHOTS_MAX)
}

/**
 * ENG-2302: the operator's shots over the plan's windows, in order, one description per window. With
 * fewer shots than windows, each shot takes the windows whose middle falls in its even share of the
 * length (by window order if that would skip a shot), and a shot that runs on says so rather than
 * happening twice. With more shots than windows, a window holds more than one.
 */
function operatorShotWindows(shots: readonly string[], windows: readonly { startSec: number; endSec: number }[]): string[] {
  const n = shots.length
  const m = windows.length
  if (n === 0 || m === 0) return []
  let groups: number[][]
  if (n >= m) {
    groups = windows.map((_, i) => {
      const from = Math.floor((i * n) / m)
      const to = Math.floor(((i + 1) * n) / m)
      return Array.from({ length: to - from }, (_unused, k) => from + k)
    })
  } else {
    const start = windows[0].startSec
    const span = Math.max(1, windows[m - 1].endSec - start)
    const byTime = windows.map((w) => Math.min(n - 1, Math.floor(((((w.startSec + w.endSec) / 2) - start) / span) * n)))
    const picked = new Set(byTime).size === n ? byTime : windows.map((_, i) => Math.floor((i * n) / m))
    groups = picked.map((k) => [k])
  }
  const shown = new Set<number>()
  return groups.map((group) => group.map((k) => {
    const again = shown.has(k)
    shown.add(k)
    return again ? `Shot ${k + 1} continues.` : `Shot ${k + 1}: ${shots[k]}`
  }).join(' '))
}

/**
 * ENG-2399: a Reel built on custom shots. Each shot is one beat, at its fitted time (ENG-2380's
 * `fitShots`, up to the loop). The Reel's lines are laid over the shots: the hook opens the first shot,
 * a promise the brief gives follows it (on the next shot when the first runs past the promise's time,
 * never the last shot), the rehook goes on a middle shot at its time (none with one or two shots), and
 * the send line closes the last shot. The hook, promise and rehook come before a shot's own words, the send line after them. A shot
 * keeps its own words (ENG-2381: its caption, said on a spoken Reel). The shot the payoff falls on, when
 * no line is laid on it, is the payoff. The loop returns to the opening framing.
 */
function customReelBeats(
  custom: readonly FittedShot[],
  reel: {
    at: (sec: number) => number
    durationSec: number
    values: Record<string, string>
    problemGiven: boolean
    spoken: boolean
    notes: string[]
    images: { person?: number; product?: number }
    promiseGiven: boolean
  },
): { beats: AdPlanBeat[]; timeline: string[] } {
  const { at, values, problemGiven, spoken, notes, images } = reel
  const reelBeat = (job: AdBeatJob) => REEL_BEATS.find((beat) => beat.job === job) as ReelBeat
  const loop = reelBeat('loop')
  const overShot = (sec: number) => custom.find((shot) => sec >= shot.startSec && sec < shot.endSec) ?? custom[custom.length - 1]
  const first = custom[0]
  const last = custom[custom.length - 1]
  // The promise follows the hook: when the hook's shot runs past its time, the next shot takes it, if
  // that shot starts in time for check_ad's promise (by 5 s).
  const promiseOver = overShot(at(reelBeat('promise').startSec))
  // It never moves onto the last shot, which holds the send line; it stays on the hook's shot instead.
  const next = custom[1]
  const promiseShot = promiseOver === last
    ? first
    : promiseOver === first && next && next !== last && next.startSec < PLAN_CHECK_REEL_PROMISE_BY_SEC ? next : promiseOver
  // The rehook reopens attention mid-Reel: the first middle shot that starts at or after its time, else
  // the shot running at its time. On the hook's shot or the send line's shot it would only stack lines,
  // so with one or two shots there is no rehook.
  const rehookAt = at(reelBeat('rehook').startSec)
  const rehookShot = custom.find((shot) => shot !== first && shot !== last && shot.startSec >= rehookAt) ?? overShot(rehookAt)
  const placed: [AdBeatJob, FittedShot][] = [
    ['hook', first],
    ...(reel.promiseGiven ? ([['promise', promiseShot]] as [AdBeatJob, FittedShot][]) : []),
    ...(rehookShot !== first && rehookShot !== last ? ([['rehook', rehookShot]] as [AdBeatJob, FittedShot][]) : []),
    // The send line closes the Reel, on the last shot however many there are.
    ['send', last],
  ]
  const laidOn = new Map<number, AdBeatJob[]>()
  for (const [job, shot] of placed) laidOn.set(shot.n, [...(laidOn.get(shot.n) ?? []), job])
  const payoffShot = overShot(at(reelBeat('payoff').startSec))
  const reelCaption = (job: AdBeatJob) => fill(briefCaption(reelBeat(job).onScreen, job, values, problemGiven), values)
  const reelLine = (job: AdBeatJob) => (spoken ? sentence(promptFill(reelBeat(job).line, values, problemGiven).replace(/^["']|["']$/g, '')) : '')
  // Parts of one caption or line read as separate sentences.
  const joined = (parts: readonly string[]) => parts.filter(Boolean).map((part, i, all) => (i < all.length - 1 ? sentence(part) : part)).join(' ')

  const beats: AdPlanBeat[] = []
  const timeline: string[] = []
  for (const shot of custom) {
    const jobs = laidOn.get(shot.n) ?? []
    const job: AdBeatJob = (['hook', 'send', 'promise', 'rehook'] as const).find((laidJob) => jobs.includes(laidJob))
      ?? (shot === payoffShot ? 'payoff' : 'demo')
    const before = jobs.filter((laidJob) => laidJob !== 'send')
    const after = jobs.filter((laidJob) => laidJob === 'send')
    const ownCaption = fill(briefCaption(shot.onScreen, 'demo', values, problemGiven), values)
    const ownLine = spoken ? shotSpokenLine(shot, ownCaption, values, problemGiven, notes) : ''
    const onScreen = joined([...before.map(reelCaption), ownCaption, ...after.map(reelCaption)])
    const line = joined([...before.map(reelLine), ownLine, ...after.map(reelLine)])
    beats.push({ startSec: shot.startSec, endSec: shot.endSec, job, ...(line ? { line } : {}), ...(onScreen ? { onScreen } : {}) })
    const imageNumber = shot.image ? images[shot.image] : undefined
    if (shot.image && !imageNumber) notes.push(`Shot ${shot.n} uses the ${shot.image} image, but no ${shot.image} image is passed, so it has no @Image reference.`)
    const uses = imageNumber ? ` Uses @Image ${imageNumber}.` : ''
    const directions = [...jobs, ...(job === 'payoff' ? (['payoff'] as const) : [])]
      .filter((laidJob) => laidJob !== 'promise')
      .map((laidJob) => reelBeat(laidJob).direction)
    const said = line ? ` They say: "${line}"` : ''
    const pictured = `Shot ${shot.n}: ${sentence(promptFill(shot.camera, values, problemGiven))} ${sentence(promptFill(shot.action, values, problemGiven))}${uses}`
    timeline.push(`${shot.startSec}-${shot.endSec}s: ${pictured} ${directions.join(' ')}${said}`.replace(/\s+/g, ' ').trim())
  }
  const loopStart = at(loop.startSec)
  beats.push({ startSec: loopStart, endSec: reel.durationSec, job: 'loop' })
  timeline.push(`${loopStart}-${reel.durationSec}s: ${loop.direction}`)
  return { beats, timeline }
}

/**
 * ENG-2037: a Reel. The template keeps its cast, camera and look; the timeline is the second-by-second
 * Reel (`REEL_BEATS`): hook by 2 s, a promise, something new every few seconds, a rehook, the best
 * moment late, a send line and a last frame that loops back to the first. No offer and no shop line.
 * ENG-2399: custom `shots` are its beats instead, one per shot, under the same rules as an ad; the hook,
 * rehook and send line are laid over the shots (`customReelBeats`), and the loop still ends the Reel.
 */
function planReel(
  brief: AdBrief,
  chosen: AdTemplate,
  style: AdStyle,
  alias: ReturnType<typeof findAdFormatAlias>,
  pattern: AdHookPattern | null,
): AdPlanResult {
  const product = clean(brief.product)
  const goal: AdGoal = brief.goal ?? 'awareness'
  const missing: string[] = []
  const notes: string[] = []
  // ENG-2137: "No speech. Hands only." or "No people at all" in the brief narrows the cast and silences it.
  const cast = briefCast(chosen.cast, brief.person, brief.cast)
  const narrowed = cast.cast !== chosen.cast
  const template: AdTemplate = narrowed ? { ...chosen, cast: cast.cast } : chosen
  const given = (key: 'hook' | 'problem' | 'promise' | 'rehook' | 'send', fallback: string): string => {
    const value = clean(brief[key])
    if (value) return value
    missing.push(key)
    return fallback
  }
  const claim = clean(brief.claim)
  // A template line that promises a face or a reaction a narrowed cast took out ("Wait for the face.")
  // falls back to the neutral default line.
  const ownLines = adReelLines(template)
  const fitsCast = (line: string) => !narrowed || !/\b(faces?|react(ion|s|ed)?|smiles?|expression)\b/i.test(line)
  const reelLines = {
    promise: fitsCast(ownLines.promise) ? ownLines.promise : REEL_DEFAULT_LINES.promise,
    rehook: fitsCast(ownLines.rehook) ? ownLines.rehook : REEL_DEFAULT_LINES.rehook,
    send: fitsCast(ownLines.send) ? ownLines.send : REEL_DEFAULT_LINES.send,
  }
  const values: Record<string, string> = {
    product,
    hook: given('hook', DEFAULTS.hook),
    problem: given('problem', DEFAULTS.problem),
    promise: given('promise', reelLines.promise),
    rehook: given('rehook', reelLines.rehook),
    send: given('send', reelLines.send),
    offer: '',
    cta: '',
    claim,
  }
  // A claim is the hook caption, so a missing hook line is not a gap.
  if (claim && missing.includes('hook')) missing.splice(missing.indexOf('hook'), 1)
  if (alias) {
    notes.push(style.id === alias.style ? alias.note : `${alias.note.replace(/ in [\w-]+\.$/, '')} in ${style.id}.`)
  }
  if (pattern && !pattern.pairsWith.includes(template.id)) {
    notes.push(`${pattern.id} ${pattern.name} pairs with ${pattern.pairsWith.join(', ')}, not ${template.id}. It runs, but check the opening fits.`)
  }
  if (!template.styles.includes(style.id)) {
    notes.push(`${style.name} is not a style ${template.name} lists (${template.styles.join(', ')}). It runs, but check the look fits.`)
  }
  if (clean(brief.offer) || clean(brief.cta)) notes.push('A Reel has no offer or shop line, so offer and cta were not used. It ends on the send line.')
  const asked = Math.round(brief.durationSec ?? REEL_DURATION_MIN)
  const durationSec = Number.isFinite(asked) ? Math.min(REEL_DURATION_MAX, Math.max(REEL_DURATION_MIN, asked)) : REEL_DURATION_MIN
  if (Number.isFinite(asked) && asked !== durationSec) {
    notes.push(`A Reel runs ${REEL_DURATION_MIN} to ${REEL_DURATION_MAX} s. ${asked} s was planned at ${durationSec} s.`)
  }
  const showsPerson = template.cast === 'one person' || template.cast === 'two people'
  if (showsPerson && !cast.person) missing.push('person')
  const person = showsPerson ? cast.person || DEFAULTS.person : ''
  // A wordless template (storytime) has a character on screen and nobody speaking.
  const spoken = Boolean(person) && !template.wordless && cast.speech
  if (narrowed || !cast.speech) {
    const who = template.cast === 'none' ? 'no people' : template.cast === 'hands only' ? 'only hands' : null
    const parts = [who && `${who} on screen`, !cast.speech && 'no one speaking'].filter(Boolean).join(' and ')
    notes.push(`The brief says "${cast.asked.join('", "')}", so this Reel is planned with ${parts}.`)
  }
  // ENG-2290: a narrowed Reel with no people keeps an animal the brief names as its character.
  const animal = narrowed && template.cast === 'none' && cast.animal ? cast.animal : undefined
  if (animal) {
    notes.push(`"${cast.person}" was kept: the ${animal} is the character, with no person or hand in any shot.`)
  } else if (narrowed && template.cast === 'none' && cast.person) {
    notes.push(`"${cast.person}" was left out: with no people, every shot shows only the product.`)
  }
  // The narrowed cast numbers the product @Image 1 (`imageNumbers`), so a person photo would be read as the product.
  if (narrowed && brief.personImage) {
    notes.push('personImage was not used: this Reel shows no face. Pass only the product image id as reference_image.')
  }
  const settingNote = noPeopleInSettingNote(brief.setting, template.cast, Boolean(cast.person))
  if (settingNote) notes.push(settingNote)
  const widerNote = widerCastNote(chosen, brief.cast)
  if (widerNote) notes.push(widerNote)
  const music = pickAdMusic(brief, style)
  const problemGiven = Boolean(clean(brief.problem))
  // A narrowed cast swaps every shot it may not show: any person for a product-only shot, or a face (or a
  // person not framed on the hands) for a hands-only shot.
  const allowed = castShotSwapper(narrowed, template.cast, animal)
  // ENG-2399: a custom shot list replaces the template's shots, spread over the Reel's windows like an
  // automation's shots. It keeps plan_ad's shot rules (ENG-2380): a list that breaks one is refused with
  // the reason, never swapped for the template's shots. The Reel keeps its own hook caption.
  const total = REEL_BEATS[REEL_BEATS.length - 1].endSec
  const at = (sec: number) => Math.round((sec / total) * durationSec)
  const loopBeat = REEL_BEATS[REEL_BEATS.length - 1]
  // The shots run up to the loop, which still returns to the opening framing.
  const reelNumbers = briefSourceNumbers(brief, [values.promise, values.rehook, values.send])
  const shotPlan = brief.shots
    // The Reel's hook caption (the claim when the brief gives one) is laid on the first shot, so the
    // first shot needs no on-screen text of its own.
    ? checkShots(brief.shots.map(allowed), at(loopBeat.startSec), values, problemGiven, reelNumbers, values.claim || values.hook)
    : null
  if (shotPlan && !shotPlan.ok) return { ok: false, error: shotsRefused(brief.shots?.length ?? 0, shotPlan.why) }
  const custom = shotPlan?.ok ? shotPlan.shots : []
  const shots = withHookPattern(template, pattern).beats.map(allowed)
  const middle = template.reelMiddle?.map(allowed)

  const beats: AdPlanBeat[] = []
  const timeline: string[] = []
  const used = new Map<ReelShot, number>()
  const extras = (template.reelShots ?? []).map(allowed)
  // ENG-2302: the operator's shots fill every window but the loop, which returns to the opening framing.
  const ownShots = custom.length ? [] : operatorShotSentences(brief.operatorShots)
  const ownWindows = operatorShotWindows(
    ownShots,
    REEL_BEATS.filter((reelBeat) => reelBeat.job !== 'loop').map((reelBeat) => ({ startSec: at(reelBeat.startSec), endSec: at(reelBeat.endSec) })),
  )
  if (ownShots.length) notes.push(`The instruction’s ${ownShots.length} shots set the timeline, so ${template.name}’s own shots were not used.`)
  if (custom.length) {
    // ENG-2399: over a brand's own shots, a Reel line the brief did not give is the neutral default, never
    // the template's own (a presenter's "The third one is the one." would not fit the shots).
    const laid = customReelBeats(custom, {
      at,
      durationSec,
      values: {
        ...values,
        promise: clean(brief.promise) || REEL_DEFAULT_LINES.promise,
        rehook: clean(brief.rehook) || REEL_DEFAULT_LINES.rehook,
        send: clean(brief.send) || REEL_DEFAULT_LINES.send,
      },
      problemGiven,
      spoken,
      notes,
      images: imageNumbers(template, brief),
      promiseGiven: Boolean(clean(brief.promise)),
    })
    beats.push(...laid.beats)
    timeline.push(...laid.timeline)
    notes.push(`The ${custom.length} shots are the Reel’s beats, fitted to the ${at(loopBeat.startSec)} s before its loop, so ${template.name}’s own shots were not used. The hook opens the first shot, the rehook goes mid-Reel and the send line closes the last shot.`)
    if (pattern) notes.push(`The shots set the opening, so ${pattern.id} ${pattern.name} only sets the hook caption style.`)
    if (brief.operatorShots?.length) notes.push('The measured shots set the timeline, so the instruction’s shots were not used.')
    // A promise the brief did not give is not laid over a shot, so it is not a stand-in.
    if (!clean(brief.promise) && missing.includes('promise')) missing.splice(missing.indexOf('promise'), 1)
  } else {
    for (const [index, reelBeat] of REEL_BEATS.entries()) {
      // A template with its own Reel mapping names the six shots between the hook and the loop (ENG-2072).
      // The hook and the loop keep the opening shot (`shots[0]`, with the hook pattern applied).
      const shot = middle ? (middle[index - 1] ?? shots[0]) : borrowedShot(shots, extras, reelBeat.from, used, index)
      const line = spoken ? sentence(promptFill(reelBeat.line, values, problemGiven).replace(/^["']|["']$/g, '')) : ''
      const own = fill(briefCaption(reelBeat.onScreen, reelBeat.job, values, problemGiven), values)
      // ENG-2137: a beat with no caption of its own keeps the one before on screen, so most of the Reel is captioned.
      const onScreen = own || (reelBeat.holds ? beats[beats.length - 1]?.onScreen ?? '' : '')
      const startSec = at(reelBeat.startSec)
      const endSec = reelBeat === REEL_BEATS[REEL_BEATS.length - 1] ? durationSec : at(reelBeat.endSec)
      beats.push({ startSec, endSec, job: reelBeat.job, ...(line ? { line } : {}), ...(onScreen ? { onScreen } : {}) })
      const said = line ? ` They say: "${line}"` : ''
      // The loop is the hook's shot again; its direction says so, so the hook's action is not repeated.
      const action = reelBeat.job === 'loop' ? '' : sentence(promptFill(shot.action, values, problemGiven))
      const pictured = ownWindows.length
        ? (reelBeat.job === 'loop' ? '' : ownWindows[index] ?? '')
        : `${sentence(promptFill(shot.camera, values, problemGiven))} ${action}`
      timeline.push(`${startSec}-${endSec}s: ${pictured} ${reelBeat.direction}${said}`.replace(/\s+/g, ' '))
    }
  }

  const prompt = withKeep([
    `Vertical ${AD_RATIO}, exactly ${durationSec} seconds. ${template.name} Reel for ${product}.`,
    `${sentence(template.camera ?? style.camera)} ${sentence(style.texture)}`,
    settingLine(brief, style),
    ...castLines(template, person, brief, animal ? { name: animal, described: cast.person } : undefined),
    template.rule ? '' : 'Something changes every 2 to 3 seconds: a new shot, a zoom or a sound.',
    ...timeline,
    template.rule ?? '',
    KEEP_SLOT,
    adSoundLine(spoken, music.line),
    `${AD_PROMPT_NO_TEXT} No logos other than the product’s own. No floating product.`,
    brief.packaging === 'none' ? AD_REEL_NO_PACK_MIRROR_RULE : AD_REEL_LABEL_RULE,
    AD_REEL_CONTINUITY_RULE,
    spoken ? AD_PROMPT_SPOKEN_CLAIMS : AD_PROMPT_SILENT_CLAIMS,
  ], brief, template.cast, notes)

  return {
    ok: true,
    plan: {
      medium: 'video',
      mode: 'reel',
      template: { id: template.id, name: template.name, evidence: template.evidence },
      style: { id: style.id, name: style.name },
      hookPattern: pattern ? { id: pattern.id, name: pattern.name } : null,
      goal,
      suggestedHookPatterns: AD_HOOK_PATTERNS.filter((candidate) => candidate.pairsWith.includes(template.id)).map((candidate) => candidate.id),
      notes,
      claimRule: AD_CLAIM_RULE,
      durationSec,
      cutdown: false,
      prompt,
      startVideo: { model: AD_VIDEO_MODEL, duration: durationSec, ratio: AD_RATIO, resolution: AD_VIDEO_RESOLUTION, generateAudio: true, negativePrompt: AD_NEVER_PROMPT },
      beats,
      captions: planCaptions(beats),
      captionStyle: style.captions,
      hookCaptionStyle: pattern?.hookCaptions ?? style.captions,
      captionPlacement: adCaptionPlacement(template.cast),
      captionAnchor: adCaptionAnchor(template.cast),
      captionLook: captionLook(brief.styleSetId),
      music,
      missing,
    },
  }
}

/**
 * Plans the ad, then runs the free plan check on a video plan (ENG-2015 part 4). The check's one fix
 * (a spoken beat with no caption gets its line as the caption) is applied here, so make_ad gets it
 * too. Image and slideshow plans are not checked.
 *
 * `cleanCaption` is the brand's caption bans (plan_ad's ad lessons, ENG-2006). They are applied to the
 * on-screen text before the check, and to any caption the fix makes, so `planCheck` describes the
 * captions the brand really gets. The prompt and the spoken lines are not changed.
 */
export function planAd(brief: AdBrief, options: { cleanCaption?: (text: string) => string } = {}): AdPlanResult {
  const result = draftAdPlan(brief)
  if (!result.ok || result.plan.medium !== 'video' || result.plan.template.id === 'slideshow') return result
  const { cleanCaption } = options
  const draft = cleanCaption
    ? { ...result.plan, beats: result.plan.beats.map((beat) => (beat.onScreen ? { ...beat, onScreen: cleanCaption(beat.onScreen) } : beat)) }
    : result.plan
  const { plan, planCheck } = checkAdPlan(draft, { offer: brief.offer, claim: brief.claim, cleanCaption, customShots: Boolean(brief.shots?.length) })
  return {
    ok: true,
    plan: {
      ...plan,
      captions: planCaptions(plan.beats),
      notes: [...plan.notes, ...planCheckNotes(planCheck)],
      planCheck,
    },
  }
}

function draftAdPlan(brief: AdBrief): AdPlanResult {
  const found = findAdTemplate(brief.template)
  if (!found) {
    return { ok: false, error: `No template called "${clean(brief.template)}". Call list_ad_templates.` }
  }
  const chosen = adTemplateForCategory(found, brief.category)
  const alias = findAdFormatAlias(brief.template)
  const style: AdStyle | null = brief.style ? findAdStyle(brief.style) : findAdStyle(alias?.style ?? chosen.styles[0])
  if (!style) {
    return { ok: false, error: `No style called "${clean(brief.style)}". Call list_ad_templates.` }
  }
  const product = clean(brief.product)
  if (!product) return { ok: false, error: 'Name the product.' }
  const mode: AdMode = brief.mode ?? 'ad'
  if (chosen.medium === 'image') {
    if (mode === 'reel') return { ok: false, error: 'A Reel is a video. Pick a video template, not image.' }
    return planImageAd(brief, chosen, style, alias)
  }
  const foundPattern = brief.hookPattern ? findAdHookPattern(brief.hookPattern) : null
  if (brief.hookPattern && !foundPattern) {
    return { ok: false, error: `No hook pattern called "${clean(brief.hookPattern)}". Call list_ad_templates.` }
  }
  const pattern = foundPattern ? adHookPatternForCategory(foundPattern, brief.category) : null
  // ENG-2284: the cast option narrows the template's cast, so a hook pattern that needs a face is refused here.
  const optionCast = narrowestCast(chosen.cast, brief.cast)
  if (pattern?.needsPerson && optionCast !== 'one person' && optionCast !== 'two people') {
    const why = optionCast === chosen.cast ? `${chosen.name} has no one on camera.` : `cast "${brief.cast}" puts no one on camera.`
    return { ok: false, error: `${pattern.id} ${pattern.name} needs someone talking to the camera. ${why}` }
  }
  if (mode === 'reel') return planReel(brief, chosen, style, alias, pattern)
  const narrowed = optionCast !== chosen.cast
  const template: AdTemplate = narrowed ? { ...chosen, cast: optionCast } : chosen

  const goal: AdGoal = brief.goal ?? 'sales'
  const missing: string[] = []
  const defaults = { ...DEFAULTS, cta: AD_GOAL_CTA[goal] }
  const pick = (key: 'hook' | 'problem' | 'cta' | 'person'): string => {
    const value = clean(brief[key])
    if (value) return value
    missing.push(key)
    return defaults[key]
  }
  const values: Record<string, string> = {
    product,
    hook: pick('hook'),
    problem: pick('problem'),
    cta: pick('cta'),
    offer: clean(brief.offer),
    claim: clean(brief.claim),
  }
  if (!values.offer) missing.push('offer')
  // A claim is the hook caption, so a missing hook line is not a gap.
  if (values.claim) {
    const hookAt = missing.indexOf('hook')
    if (hookAt >= 0) missing.splice(hookAt, 1)
  }
  const notes: string[] = []
  if (alias) {
    notes.push(style.id === alias.style
      ? alias.note
      : `${alias.note.replace(/ in [\w-]+\.$/, '')} in ${style.id}.`)
  }
  // H5 with no claim captions the hook line instead, never a claim of its own.
  if (pattern?.id === 'H5' && !values.claim) {
    missing.push('claim')
    notes.push('H5 Bold claim had no claim from the brief, so the hook line is the headline.')
  }
  if (pattern && !pattern.goals.includes(goal)) {
    notes.push(`${pattern.id} ${pattern.name} suits ${pattern.goals.join(' and ')} ads; this one is for ${goal}.`)
  }
  // Advice, not a rule (ENG-1951): a pattern or style the template does not list still runs, with a note.
  if (pattern && !pattern.pairsWith.includes(template.id)) {
    notes.push(`${pattern.id} ${pattern.name} pairs with ${pattern.pairsWith.join(', ')}, not ${template.id}. It runs, but check the opening fits.`)
  }
  if (!template.styles.includes(style.id)) {
    notes.push(`${style.name} is not a style ${template.name} lists (${template.styles.join(', ')}). It runs, but check the look fits.`)
  }
  if (narrowed) {
    const who = template.cast === 'none' ? 'no people' : template.cast === 'hands only' ? 'only hands' : template.cast
    const silenced = (chosen.cast === 'one person' || chosen.cast === 'two people') && !template.wordless && chosen.beats.some((beat) => beat.line)
    notes.push(`cast "${brief.cast}" was asked, so this ad is planned with ${who} on screen${silenced ? ' and no one speaking. Lines that had no caption of their own are shown on screen instead' : ''}.`)
    if (brief.personImage) notes.push('personImage was not used: this ad shows no face. Pass only the product image id as reference_image.')
    if (clean(brief.person)) notes.push(`"${clean(brief.person)}" was left out: cast "${brief.cast}" shows no person.`)
  }
  const widerNote = widerCastNote(chosen, brief.cast)
  if (widerNote) notes.push(widerNote)
  const suggestedHookPatterns = AD_HOOK_PATTERNS.filter(
    (candidate) =>
      candidate.goals.includes(goal) &&
      candidate.pairsWith.includes(template.id) &&
      !(candidate.needsPerson && template.cast !== 'one person' && template.cast !== 'two people'),
  ).map((candidate) => candidate.id)
  const person = template.cast === 'one person' || template.cast === 'two people' ? pick('person') : ''

  const maxSec = adTemplateMaxSec(template)
  const asked = Math.round(brief.durationSec ?? AD_DURATION_DEFAULT)
  const durationSec = clampAdDuration(brief.durationSec, maxSec)
  if (Number.isFinite(asked) && asked > maxSec) {
    notes.push(
      maxSec >= AD_DURATION_MAX
        ? `${asked} s is longer than one Seedance 2.5 render (${AD_DURATION_MAX} s). Planned at ${durationSec} s. Nothing is stitched on.`
        : `${template.name} plans up to ${maxSec} s. Planned at ${durationSec} s; ${LONG_TEMPLATE_IDS} go to ${AD_DURATION_MAX} s.`,
    )
  }
  const cutdown = durationSec < AD_CUTDOWN_UNDER
  const timed = timeBeats(withHookPattern(template, pattern), durationSec)
  // A template with someone on camera always speaks its lines; a style's sound only matters without one.
  const spoken = (template.cast === 'one person' || template.cast === 'two people') && !template.wordless && timed.some((beat) => beat.line)
  const music = pickAdMusic(brief, style)
  // A listed silent style under a talker is deliberate (presenter in a clean studio); an unlisted one gets a note.
  if (spoken && style.sound === 'silent' && !template.styles.includes(style.id)) {
    notes.push(`${style.name} is a silent style, but ${template.name} has someone talking, so the lines are spoken.`)
  }
  const beats: AdPlanBeat[] = []
  const timeline: string[] = []
  // H2 with no offer falls back to the hook line; `missing` already flags the offer.
  const offerFirst = pattern?.id === 'H2' && Boolean(values.offer)
  const problemGiven = Boolean(clean(brief.problem))
  // ENG-2284: a narrowed cast swaps the shots it may not show, the template's and a competitor ad's alike.
  const allowed = castShotSwapper(narrowed, template.cast)
  const shotPlan = brief.shots ? checkShots(brief.shots.map(allowed), durationSec, values, problemGiven, briefSourceNumbers(brief)) : null
  // ENG-2380: a refused shot list is an error, never the template's beats in its place.
  if (shotPlan && !shotPlan.ok) return { ok: false, error: shotsRefused(brief.shots?.length ?? 0, shotPlan.why) }
  if (shotPlan?.ok && pattern) notes.push(`The shots set the opening, so ${pattern.id} ${pattern.name} only sets the hook caption style.`)
  const templateBeats = shotPlan?.ok ? [] : timeBeats(withHookPattern(template, pattern), durationSec).map(allowed)
  for (const beat of templateBeats) {
    const line = spoken ? sentence(promptFill(beat.line, values, problemGiven).replace(/^["']|["']$/g, '')) : ''
    const fallsBack = (pattern?.id === 'H2' && !offerFirst) || (pattern?.id === 'H5' && !values.claim)
    // ENG-2284: with nobody left to say it, a beat's line is its caption when it has none of its own.
    let caption = beat.job === 'hook' && fallsBack ? '{hook}' : (beat.onScreen ?? (narrowed ? beat.line : undefined))
    // Offer-first: the offer sits over the hook, so no later caption repeats it (it is still said).
    if (offerFirst && beat.job !== 'hook') caption = beat.job === 'offer' ? '' : caption?.replace('{offer}. ', '')
    caption = briefCaption(caption, beat.job, values, problemGiven)
    const onScreen = fill(caption, values)
    beats.push({
      startSec: beat.startSec,
      endSec: beat.endSec,
      job: beat.job,
      ...(line ? { line } : {}),
      ...(onScreen ? { onScreen } : {}),
    })
    const said = line ? ` They say: "${line}"` : ''
    timeline.push(`${beat.startSec}-${beat.endSec}s: ${sentence(promptFill(beat.camera, values, problemGiven))} ${sentence(promptFill(beat.action, values, problemGiven))}${said}`)
  }
  if (shotPlan?.ok) {
    const images = imageNumbers(template, brief)
    for (const shot of shotPlan.shots) {
      const last = shot.n === shotPlan.shots.length
      const job: AdBeat['job'] = shot.n === 1 ? 'hook' : last ? 'cta' : 'demo'
      // The same brief captions and prompt text as the template's beats: the claim captions the hook,
      // and a problem the brief did not give is left out.
      const onScreen = fill(briefCaption(shot.onScreen, job, values, problemGiven), values)
      // ENG-2381: a shot says its own caption, or its own `line`, never the template's filler, so the
      // speech matches the captions. A shot with neither is not spoken over.
      const line = spoken ? shotSpokenLine(shot, onScreen, values, problemGiven, notes) : ''
      beats.push({
        startSec: shot.startSec,
        endSec: shot.endSec,
        job,
        ...(line ? { line } : {}),
        ...(onScreen ? { onScreen } : {}),
      })
      const imageNumber = shot.image ? images[shot.image] : undefined
      if (shot.image && !imageNumber) notes.push(`Shot ${shot.n} uses the ${shot.image} image, but no ${shot.image} image is passed, so it has no @Image reference.`)
      const uses = imageNumber ? ` Uses @Image ${imageNumber}.` : ''
      const spokenHere = line ? ` They say: "${line}"` : ''
      timeline.push(`${shot.startSec}-${shot.endSec}s: ${sentence(promptFill(shot.camera, values, problemGiven))} ${sentence(promptFill(shot.action, values, problemGiven))}${uses}${spokenHere}`)
    }
  }
  // Jump cuts follow the fitted pace. A 40 s source squeezed into 15 s is fast even when the source was not.
  const paceOf = (shots: readonly { startSec: number; endSec: number }[]) =>
    shots.length === 0 ? 0 : Math.round((shots.reduce((sum, shot) => sum + (shot.endSec - shot.startSec), 0) / shots.length) * 100) / 100
  const averageShotSec = shotPlan?.ok
    ? paceOf(shotPlan.shots)
    : brief.shots?.length
      ? Math.round(((brief.shots[brief.shots.length - 1].endSec - brief.shots[0].startSec) / brief.shots.length) * 100) / 100
      : 0
  const jumpCuts = Boolean(shotPlan?.ok && shotPlan.shots.length > 1 && averageShotSec < AD_JUMP_CUT_UNDER_SEC)

  const speaks = templateSpeaksToCamera(template.id) && spoken
  const label = packLabelText(brief.labelText)
  // ENG-2381: custom shots already say their own words. Pacing would swap them for template filler.
  const paced = speaks && !shotPlan?.ok
    ? paceSpeakingTimeline(beats, timeline, durationSec, {
      product,
      hook: values.hook,
      ...(problemGiven ? { problem: values.problem } : {}),
      ...(values.offer ? { offer: values.offer } : {}),
      ...(values.claim ? { claim: values.claim } : {}),
      cta: values.cta,
      ...(label ? { label } : {}),
    })
    : { beats, timeline }
  const plannedBeats = paced.beats
  // ENG-2302: the operator's shots replace the template's in each window; the times and lines stay.
  const ownShots = shotPlan?.ok ? [] : operatorShotSentences(brief.operatorShots)
  const ownWindows = operatorShotWindows(ownShots, plannedBeats)
  if (ownShots.length) notes.push(`The instruction’s ${ownShots.length} shots set the timeline, so ${template.name}’s own shots were not used.`)
  if (shotPlan?.ok && brief.operatorShots?.length) notes.push('The measured shots set the timeline, so the instruction’s shots were not used.')
  const plannedTimeline = ownWindows.length
    ? plannedBeats.map((beat, index) => `${beat.startSec}-${beat.endSec}s: ${ownWindows[index] ?? ''}${beat.line ? ` They say: "${beat.line}"` : ''}`)
    : paced.timeline

  const prompt = withKeep([
    `Vertical ${AD_RATIO}, exactly ${durationSec} seconds. ${template.name} ad for ${product}.`,
    `${sentence(template.camera ?? style.camera)} ${sentence(style.texture)}`,
    settingLine(brief, style),
    ...castLines(template, person, brief),
    jumpCuts ? 'Quick jump cuts: a hard cut at every shot change below, no slow transitions.' : '',
    ...plannedTimeline,
    template.rule ?? '',
    KEEP_SLOT,
    speaks ? AD_PROMPT_CONTINUOUS_SPEECH : '',
    adSoundLine(spoken, music.line),
    `${AD_PROMPT_NO_TEXT} No logos other than the product’s own. No floating product.`,
    spoken ? AD_PROMPT_SPOKEN_CLAIMS : AD_PROMPT_SILENT_CLAIMS,
  ], brief, template.cast, notes)

  return {
    ok: true,
    plan: {
      medium: 'video',
      template: { id: template.id, name: template.name, evidence: template.evidence },
      style: { id: style.id, name: style.name },
      hookPattern: pattern ? { id: pattern.id, name: pattern.name } : null,
      goal,
      suggestedHookPatterns,
      notes,
      claimRule: AD_CLAIM_RULE,
      durationSec,
      cutdown: cutdown && !shotPlan?.ok,
      prompt,
      startVideo: {
        model: AD_VIDEO_MODEL,
        duration: durationSec,
        ratio: AD_RATIO,
        resolution: AD_VIDEO_RESOLUTION,
        // Always on: nothing adds sound later, and Seedance 2.5 costs the same either way (ENG-1960).
        generateAudio: true,
        negativePrompt: AD_NEVER_PROMPT,
      },
      beats: plannedBeats,
      captions: planCaptions(plannedBeats),
      captionStyle: style.captions,
      hookCaptionStyle: pattern?.hookCaptions ?? style.captions,
      captionPlacement: adCaptionPlacement(template.cast),
      captionAnchor: adCaptionAnchor(template.cast),
      captionLook: captionLook(brief.styleSetId),
      music,
      missing,
      ...(brief.shots
        ? { timing: { source: shotPlan?.ok ? ('shots' as const) : ('template' as const), shotCount: brief.shots.length, averageShotSec, jumpCuts } }
        : {}),
    },
  }
}

export type AdLibraryFilter = {
  /** Keeps the hook patterns that suit this goal. */
  goal?: AdGoal
  category?: AdCategory
  audience?: AdAudience
  needs?: AdProductNeed
  /** ENG-2072: who is on screen. `none` and `hands only` are the templates a faceless account can use as they are. */
  cast?: AdCast
}

const fitsCategory = (categories: readonly AdCategory[], category: AdCategory | undefined) =>
  !category || category === 'any' || categories.includes(category) || categories.includes('any')

/**
 * What list_ad_templates returns: the hook patterns, and every template and style, by id and name,
 * with their tags. A filter keeps the templates and styles that fit; `any` entries always fit a category.
 */
export function listAdLibrary(filter: AdLibraryFilter = {}) {
  const templates = AD_TEMPLATES.filter(
    (template) =>
      fitsCategory(template.tags.category, filter.category) &&
      (!filter.audience || template.tags.audience.includes(filter.audience)) &&
      (!filter.needs || template.tags.needs.includes(filter.needs)) &&
      (!filter.cast || template.cast === filter.cast),
  )
  return {
    shape: {
      ratio: AD_RATIO,
      durationSec: {
        min: AD_DURATION_MIN,
        max: AD_DURATION_MAX,
        default: AD_DURATION_DEFAULT,
        cutdownUnder: AD_CUTDOWN_UNDER,
        note: `Most templates plan up to ${AD_TEMPLATE_MAX_DEFAULT} s. Templates with maxSec ${AD_DURATION_MAX} go to one full Seedance 2.5 render. A longer ask is planned at ${AD_DURATION_MAX} s and nothing is stitched on. The image template has no length: plan_ad returns start_image arguments for it.`,
      },
      model: AD_VIDEO_MODEL,
    },
    aliases: Object.fromEntries(Object.entries(AD_FORMAT_ALIASES).map(([label, alias]) => [label, { template: alias.template, style: alias.style, note: alias.note }])),
    ...(filter.goal || filter.category || filter.audience || filter.needs || filter.cast ? { filter } : {}),
    claimRule: AD_CLAIM_RULE,
    captionLook: AD_CAPTION_LOOK_RULE,
    goals: AD_GOAL_CTA,
    hookPatterns: AD_HOOK_PATTERNS.filter((pattern) => !filter.goal || pattern.goals.includes(filter.goal)).map((pattern) => ({
      id: pattern.id,
      name: pattern.name,
      opening: pattern.opening,
      evidence: pattern.evidence,
      seenIn: pattern.seenIn,
      pairsWith: [...pattern.pairsWith],
      emotion: [...pattern.emotion],
      goals: [...pattern.goals],
      ...(pattern.needsPerson ? { needsPerson: true } : {}),
    })),
    hookPatternEmotions: `Emotion groups follow ${AD_HOOK_VAULT_SOURCE} (HubSpot Media). Write the hook line in the brand's own voice.`,
    templates: templates.map((template) => ({
      id: template.id,
      name: template.name,
      bestFor: template.bestFor,
      cast: template.cast,
      medium: template.medium ?? 'video',
      maxSec: template.medium === 'image' ? null : adTemplateMaxSec(template),
      tags: { category: [...template.tags.category], audience: [...template.tags.audience], needs: [...template.tags.needs] },
      styles: [...template.styles],
      hookPatterns: AD_HOOK_PATTERNS.filter((pattern) => pattern.pairsWith.includes(template.id) && (!filter.goal || pattern.goals.includes(filter.goal))).map((pattern) => pattern.id),
      beats: template.beats.map((beat) => beat.job),
      ...(template.byCategory ? { wordedFor: Object.keys(template.byCategory) } : {}),
      evidence: template.evidence,
    })),
    styles: AD_STYLES.filter((style) => fitsCategory(style.category, filter.category)).map((style) => ({
      id: style.id,
      name: style.name,
      bestFor: style.bestFor,
      category: [...style.category],
      sound: style.sound,
      captions: style.captions,
      source: style.source,
    })),
  }
}
