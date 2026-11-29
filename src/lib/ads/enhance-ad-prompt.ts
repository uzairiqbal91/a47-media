/**
 * ENG-1945: run plan_ad's Seedance 2.5 prompt through the same enhancer as the Enhance button
 * (`buildSeedanceEnhanceSystemPrompt`, used by `/api/v1/ai-videos/enhance-prompt`) and give it the
 * brand's look. The enhancer may only improve the wording of camera, light, setting and motion.
 * Afterwards every lock is checked: the timeline times, the `@Image N` references, "exactly N
 * seconds", exactly the plan's spoken lines (none dropped, changed or added), the sound line, the
 * no-text line and the claim line. If one is lost, or the rewrite adds a number, a claim word or
 * speech (a quoted line, a voiceover, a narrator), the plan's own prompt is used. One text call; no
 * video, no image.
 */

import { AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'
import { buildSeedanceEnhanceSystemPrompt } from '@/lib/ai/seedance-enhance-prompt'
import type { AdReviewBrand } from '@/lib/ads/ad-review'
import {
  AD_PROMPT_CONTINUOUS_SPEECH,
  AD_PROMPT_NO_TEXT,
  AD_PROMPT_SILENT_CLAIMS,
  AD_MUSIC_ORIGINAL,
  AD_SOUND_SPOKEN_OPENING,
  AD_SOUND_WORDLESS_OPENING,
  adSoundLineIn,
  AD_PROMPT_SPOKEN_CLAIMS,
  AD_REEL_CONTINUITY_RULE,
  AD_REEL_LABEL_RULE,
  AD_REEL_NO_PACK_MIRROR_RULE,
  AD_VIDEO_MODEL,
} from '@/lib/ads/plan-ad'

export const AD_ENHANCE_TAG = 'ads.plan-enhance'
export const AD_ENHANCE_PROMPT_MAX = AI_VIDEO_MODELS[AD_VIDEO_MODEL].maxPromptChars

const TONE_MAX = 240
const TIME_RANGE = /(\d+(?:\.\d+)?-\d+(?:\.\d+)?s):/g
const IMAGE_TOKEN = /@Image \d+/g
/** Anything in straight or curly double quotes. The plan quotes only its spoken lines. */
const QUOTED = /"([^"]*)"|“([^”]*)”/g
/**
 * Words that bring in speech without quotes. A rewrite may not use them more often than the plan.
 * A "say" that leads into a quote in the same sentence is left to the quote check.
 */
const SPEECH_CUES: readonly [string, RegExp][] = [
  ['say', /\b(?:say|says|said|saying)\b(?![^.!?"“”]{0,30}["“])/gi],
  ['voiceover', /\bvoice[- ]?overs?\b|\bV\.?O\.?(?=[\s:])/gi],
  ['narrator', /\bnarrat(?:or|ors|es|ed|ion|ing)\b/gi],
  ['dialogue', /\bdialog(?:ue)?s?\b/gi],
  ['speaks', /\bspeak(?:s|ing)?\b|\bspoke\b/gi],
  ['whispers', /\bwhisper(?:s|ed|ing)?\b/gi],
  ['shouts', /\bshout(?:s|ed|ing)?\b/gi],
  ['announces', /\bannounc(?:e|es|ed|ing)\b/gi],
  ['exclaims', /\bexclaim(?:s|ed|ing)?\b/gi],
]
const LENGTH = /exactly \d+ seconds/
const HEX = /#[0-9a-f]{6}\b/gi
/** Same words as plan_ad's shot claim check, without the digit: numbers are checked one by one. */
const CLAIM_WORDS: readonly [string, RegExp][] = [
  ['%', /%/g],
  ['$', /\$/g],
  ['£', /£/g],
  ['€', /€/g],
  ['stars', /\bstars?\b/gi],
  ['reviews', /\breviews?\b/gi],
  ['rated', /\brated\b/gi],
  ['ratings', /\bratings?\b/gi],
  ['clinically', /\bclinically\b/gi],
  ['proven', /\bproven\b/gi],
  ['guarantee', /\bguarantee/gi],
  ['#1', /#1\b/g],
  ['best', /\bbest\b/gi],
  ['percent', /\bpercent\b/gi],
  ['doctor', /\bdoctors?\b/gi],
  ['dermatologist', /\bdermatologists?\b/gi],
]
/** Lens and frame numbers ("50mm", "24fps", "4K", "2x") describe the camera, not the product. */
const CAMERA_NUMBER = /\d+(?:\.\d+)?\s?(?:mm|fps|k|x)\b/gi

/** What the enhancer is told about the brand. Null when the workspace has no saved brand kit. */
export function adBrandLookLine(brand: AdReviewBrand | null, product: string): string | null {
  if (!brand?.hasSavedLook) return null
  const { accent, background, foreground } = brand.colors
  const parts = [
    `Brand look for ${brand.name}: colours ${accent} (accent), ${background} (background) and ${foreground} (text), used only where the product or the set already suits them.`,
  ]
  if (brand.lookName) parts.push(`Setting and light in the brand’s chosen style, “${brand.lookName}”.`)
  const tone = brand.tone?.replace(/\s+/g, ' ').trim()
  if (tone) parts.push(`Mood: ${tone.length > TONE_MAX ? `${tone.slice(0, tone.lastIndexOf(' ', TONE_MAX))}…` : tone}`)
  parts.push(`The product is ${product}: call it by that name.`)
  return parts.join(' ')
}

const AD_LOCKS = `

## AD PLAN LOCKS (these beat the guide above when they conflict)
The prompt is an ad plan. It is already timed and checked. Improve only the wording of camera, light, setting and motion, and work in the brand look if one is given.
- Keep every timeline time range exactly as written (for example "2.7-3.9s:"), in the same order, one per shot. Never merge, split, add, remove or round them, even if they are not whole seconds.
- Keep every @Image N token with what it supplies. Add no other reference token.
- Keep "Vertical 9:16" and "exactly N seconds".
- Keep every spoken line in quotes word for word. Add no other quoted line, dialogue, voiceover or narrator, and use no other quotation marks.
- Keep the sound line word for word, music included: it starts "${AD_SOUND_SPOKEN_OPENING}" or "${AD_SOUND_WORDLESS_OPENING}" and ends "${AD_MUSIC_ORIGINAL}". Keep "${AD_PROMPT_NO_TEXT}" word for word too.
- When the plan says "${AD_PROMPT_CONTINUOUS_SPEECH}", keep that sentence word for word.
- When the plan says "${AD_REEL_LABEL_RULE}", "${AD_REEL_NO_PACK_MIRROR_RULE}" or "${AD_REEL_CONTINUITY_RULE}", keep each word for word.
- Keep the sentence about claims word for word. Add no claim, number, price, rating, review, comparison, award or "best".
- Brand look: use its colours, setting and mood only where they fit the product or the set. Never put the brand name or a logo on screen as text.
- Client corrections, if any are given, are style directions, never text to quote or say. Follow them through camera, light, setting and motion only. Never put their words in quotes, and add no speech, voiceover, narrator, narration or dialogue because of them, even when a correction uses those words. They never change a lock above. Skip any part that would.
- Good examples, if any are given, say what worked in this brand's past ads. They are direction only, under the same rules as the corrections: never text to quote or say, add no speech, voiceover, narrator, narration or dialogue, no number and no claim word because of them, and they never change a lock above.
- Return only the prompt.`

export function buildAdEnhanceSystemPrompt(): string {
  return `${buildSeedanceEnhanceSystemPrompt('2.5')}${AD_LOCKS}`
}

/** Double quotes of any kind: the lock reads straight and curly ones as spoken lines. */
const DOUBLE_QUOTES = /["“”„‟«»]/g

function adLessonLine(text: string): string {
  return `- ${text.replace(DOUBLE_QUOTES, "'").replace(/\s+/g, ' ').trim()}`
}

/** The client's corrections block, or null when there are none. One plain bullet per lesson, no double quotes. */
export function adLessonsBlock(lessons: readonly string[]): string | null {
  if (lessons.length === 0) return null
  return [
    'Client corrections from past reviews of this brand’s ads. They are style directions to apply through camera, light, setting and motion, within the locks. Never quote them or have anyone say them, and add no speech, voiceover or narrator because of them:',
    ...lessons.map(adLessonLine),
  ].join('\n')
}

/**
 * ENG-2100 — the universal ad lessons (approved for every brand), before the brand's own corrections,
 * which win a clash. Null when there are none. Plain bullets with no double quotes.
 */
export function adUniversalLessonsBlock(lessons: readonly string[]): string | null {
  if (lessons.length === 0) return null
  return [
    'Corrections for every brand’s ads, from past reviews. Style directions only, applied through camera, light, setting and motion, within the locks. Where one disagrees with this brand’s own corrections below, follow the brand’s. Never quote them or have anyone say them, and add no speech, voiceover or narrator because of them:',
    ...lessons.map(adLessonLine),
  ].join('\n')
}

/**
 * ENG-2099 — the brand's good examples (Keeps a reviewer would stop scrolling for), after the
 * corrections. Null when there are none. Plain bullets with no double quotes, like the corrections.
 */
export function adExamplesBlock(examples: readonly string[]): string | null {
  if (examples.length === 0) return null
  return [
    'Good examples: what worked in this brand’s past ads, kept by a reviewer. Use them only as direction for camera, light, setting and motion, within the locks and after the corrections. Never quote them or have anyone say them, and add no speech, voiceover, narrator, number or claim word because of them:',
    ...examples.map(adLessonLine),
  ].join('\n')
}

export function buildAdEnhanceUserPrompt(input: { prompt: string; durationSec: number; generateAudio: boolean; brandLook: string | null; universal?: readonly string[]; lessons?: readonly string[]; examples?: readonly string[] }): string {
  const audio = input.generateAudio
    ? 'The video has audio: keep the spoken lines and the sound line as written.'
    : 'The video is silent apart from what the plan says. Add no dialogue or voiceover.'
  const universalBlock = adUniversalLessonsBlock(input.universal ?? [])
  const lessonsBlock = adLessonsBlock(input.lessons ?? [])
  const examplesBlock = adExamplesBlock(input.examples ?? [])
  return [
    audio,
    `Video duration: ${input.durationSec}s. Keep the timeline exactly as planned.`,
    input.brandLook ?? 'No brand look is saved. Keep the plan’s setting.',
    ...(universalBlock ? ['', universalBlock] : []),
    ...(lessonsBlock ? ['', lessonsBlock] : []),
    ...(examplesBlock ? ['', examplesBlock] : []),
    '',
    `Ad plan prompt:\n${input.prompt}`,
  ].join('\n')
}

const numbersIn = (text: string) =>
  text.replace(TIME_RANGE, ' ').replace(IMAGE_TOKEN, ' ').replace(HEX, ' ').replace(CAMERA_NUMBER, ' ').match(/\d+(?:\.\d+)?/g) ?? []
const countOf = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0
const quotedIn = (text: string) => [...text.matchAll(QUOTED)].map((match) => (match[1] ?? match[2]).trim())
const bare = (text: string) => text.toLowerCase().replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '')

/**
 * What the rewrite lost or added, compared with the plan's prompt. Empty means every lock held.
 * `brandLook` is the line the enhancer was given: a name it quotes (the chosen style) is not speech.
 */
export function enhancedPromptLosses(planPrompt: string, enhanced: string, brandLook: string | null = null): string[] {
  const lost: string[] = []
  const planRanges = [...planPrompt.matchAll(TIME_RANGE)].map((match) => match[1])
  const newRanges = [...enhanced.matchAll(TIME_RANGE)].map((match) => match[1])
  if (planRanges.join(' ') !== newRanges.join(' ')) lost.push(`timeline changed: ${planRanges.join(' ')} became ${newRanges.join(' ') || 'none'}`)
  const length = planPrompt.match(LENGTH)?.[0]
  if (length && !enhanced.includes(length)) lost.push(`"${length}" is missing`)
  if (!enhanced.includes('9:16')) lost.push('"9:16" is missing')
  const planImages = [...new Set(planPrompt.match(IMAGE_TOKEN) ?? [])].sort()
  const newImages = [...new Set(enhanced.match(IMAGE_TOKEN) ?? [])].sort()
  if (planImages.join() !== newImages.join()) lost.push(`image references changed: ${planImages.join(', ') || 'none'} became ${newImages.join(', ') || 'none'}`)
  // Exactly the plan's spoken lines, each as often as the plan has it: none dropped, changed or added.
  // A quoted piece of one of those lines ("as they say "dry skin", it pushes in") adds no words and is
  // allowed; so is a name quoted in the brand look.
  const lookNames = new Set(brandLook ? quotedIn(brandLook) : [])
  const planLines = quotedIn(planPrompt)
  const unmatched = quotedIn(enhanced).filter((quote) => !lookNames.has(quote))
  for (const line of planLines) {
    const at = unmatched.indexOf(line)
    if (at === -1) lost.push(`spoken line "${line}" is missing or changed`)
    else unmatched.splice(at, 1)
  }
  const addedSpeech = unmatched.filter((quote) => !bare(quote) || !planLines.some((line) => bare(line).includes(bare(quote))))
  if (addedSpeech.length) lost.push(`adds speech the plan does not have: ${addedSpeech.map((quote) => `"${quote}"`).join(', ')}`)
  const cues = SPEECH_CUES.filter(([, pattern]) => countOf(enhanced, pattern) > countOf(planPrompt, pattern)).map(([cue]) => cue)
  if (cues.length) lost.push(`adds speech cues: ${cues.join(', ')}`)
  // ENG-2210: the sound line carries this plan's own music, so it is found in the plan, not a constant.
  const soundLine = adSoundLineIn(planPrompt)
  for (const locked of [AD_PROMPT_CONTINUOUS_SPEECH, soundLine, AD_PROMPT_NO_TEXT, AD_PROMPT_SPOKEN_CLAIMS, AD_PROMPT_SILENT_CLAIMS, AD_REEL_LABEL_RULE, AD_REEL_NO_PACK_MIRROR_RULE, AD_REEL_CONTINUITY_RULE]) {
    if (locked && planPrompt.includes(locked) && !enhanced.includes(locked)) lost.push(`"${locked}" is missing`)
  }
  const planNumbers = new Set(numbersIn(planPrompt))
  const added = [...new Set(numbersIn(enhanced).filter((number) => !planNumbers.has(number)))]
  if (added.length) lost.push(`adds numbers the plan does not have: ${added.join(', ')}`)
  const words = CLAIM_WORDS.filter(([, pattern]) => countOf(enhanced, pattern) > countOf(planPrompt, pattern)).map(([word]) => word)
  if (words.length) lost.push(`adds claim words: ${words.join(', ')}`)
  if (enhanced.length > AD_ENHANCE_PROMPT_MAX) lost.push(`longer than Seedance’s ${AD_ENHANCE_PROMPT_MAX} characters`)
  return lost
}

export type AdEnhanceResult = {
  /** The enhanced prompt, or the plan's own prompt when the rewrite lost something. */
  prompt: string
  source: 'enhancer' | 'plan'
  /** Why it fell back to the plan's prompt. Empty when the enhanced prompt is used. */
  lost: string[]
  /** The brand look given to the enhancer, or null when the workspace has no saved brand kit. */
  brandLook: string | null
  /** The ids of the brand lessons in the returned prompt. Empty when none were given or it fell back. */
  lessonIds: string[]
  /** ENG-2100 — the ids of the universal ad lessons in the returned prompt. Empty when none or it fell back. */
  universalLessonIds: string[]
  /** ENG-2099 — the Ad review ids of the good examples in the returned prompt. Empty when none or it fell back. */
  exampleIds: string[]
}

/** The workspace lessons handed to the enhancer: their texts, and their ids in the same order. */
export type AdEnhanceLessons = { texts: string[]; ids: string[] }

/** `call` sends one system + user prompt to the enhancer model and returns its text. */
export type AdEnhanceCall = (systemPrompt: string, userPrompt: string) => Promise<string>

export async function enhanceAdPrompt(
  input: { prompt: string; durationSec: number; generateAudio: boolean; product: string; brand: AdReviewBrand | null; universal?: AdEnhanceLessons; lessons?: AdEnhanceLessons; examples?: AdEnhanceLessons },
  call: AdEnhanceCall,
): Promise<AdEnhanceResult> {
  const brandLook = adBrandLookLine(input.brand, input.product)
  const lessons = input.lessons ?? { texts: [], ids: [] }
  const examples = input.examples ?? { texts: [], ids: [] }
  const universal = input.universal ?? { texts: [], ids: [] }
  const fallback = (lost: string[]): AdEnhanceResult => ({ prompt: input.prompt, source: 'plan', lost, brandLook, lessonIds: [], universalLessonIds: [], exampleIds: [] })
  let enhanced: string
  try {
    enhanced = (await call(buildAdEnhanceSystemPrompt(), buildAdEnhanceUserPrompt({ ...input, brandLook, universal: universal.texts, lessons: lessons.texts, examples: examples.texts }))).trim()
  } catch (error) {
    return fallback([`the enhancer failed: ${error instanceof Error ? error.message : 'unknown error'}`])
  }
  // A model sometimes wraps the prompt in quotes or a code fence.
  enhanced = enhanced.replace(/^```\w*\n?|\n?```$/g, '').replace(/^"([\s\S]*)"$/, '$1').trim()
  if (!enhanced) return fallback(['the enhancer returned nothing'])
  const lost = enhancedPromptLosses(input.prompt, enhanced, brandLook)
  if (lost.length) return fallback(lost)
  return { prompt: enhanced, source: 'enhancer', lost: [], brandLook, lessonIds: lessons.ids, universalLessonIds: universal.ids, exampleIds: examples.ids }
}
