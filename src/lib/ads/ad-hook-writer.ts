/**
 * ENG-2070 item 7: the first line of a `make_ad` ad, written in the brand's voice.
 *
 * A product link gives the plan no hook, so every ad opened on plan-ad's fallback ("Wait, you need to
 * see this.") and the ad check then failed the brand's tone. One short model call writes one line per
 * ad. The line must stop the scroll (Andre, 17 Nov) and still keep to the brand's voice and to the
 * no-invented-claims rule. A line that breaks a rule is dropped, and the caller keeps its plain fallback.
 */

import { extractFirstJsonObject } from '@/lib/ai/extract-json-object'
import { callOpenRouter } from '@/lib/ai/openrouter'
import { CAPTION_FIT_MODEL, NO_REASONING } from '@/lib/ai/text-models'
import { SHOT_CLAIM } from '@/lib/ads/plan-ad'

/** Hook shapes Andre gave on ENG-2070 (17 Nov). Shapes to adapt, never claims to repeat. */
export const AD_HOOK_SHAPES = [
  'Nobody talks about this, but…',
  'If you’re still doing this in 2026, stop',
  '3 mistakes killing your _',
  'Wait – did anyone else know this?',
  'This is why you’re stuck…',
  'Here’s how to fix _ in under 5 minutes',
  'I wish someone told me this sooner…',
  'I tested this for 30 days… here’s what happened…',
  'Everyone is lying to you about _',
  'If you’re doing this, stop immediately.',
  'This sounds fake, but it actually works…',
  'You’re not lazy – you’re doing _ wrong…',
  'Be honest… have you been avoiding this?',
  'This mistake is costing you more than you think…',
  'I didn’t believe this until I tried it…',
  'Why does no one warn you about this?',
  'I almost didn’t post this…',
  'Most people get this completely wrong…',
  'I learned this the hard way…',
  'This goes against everything you’ve been told…',
  'If you only fix ONE thing, make it this…',
  'This might be the reason nothing’s working…',
  'I tested this so you don’t have to…',
  'This is going to hurt some feelings…',
  'This is the simplest way to get better at _',
  'I was today years old when I learned this…',
  'Here’s what nobody tells beginners…',
  'This looks simple – but it’s not…',
  'Most people will never admit this…',
  'Unpopular opinion, but…',
  'This took me way too long to realize…',
  'This might sound harsh, but it’s true…',
  'If this feels personal, good…',
  'I thought this was stupid, until it worked…',
  'If you’ve tried everything, try this…',
  'Everyone needs to hear this at least once…',
  'This feels productive. It isn’t.',
  'This isn’t for everyone – and that’s the point',
] as const

export const AD_HOOK_MAX_WORDS = 10
export const AD_HOOK_MAX_CHARS = 60

export type AdHookVoice = {
  /** How the brand sounds (the chat voice answer, or the House Lens tone). */
  sound?: string | null
  audience?: string | null
  /** What the brand never says. Only brands set up in chat have one. */
  avoid?: string | null
}

export type AdHookSlot = {
  templateName: string
  /** The hook pattern's name and opening, when the slot has one. */
  pattern?: { name: string; opening: string; onScreen: string }
}

export type AdHookRequest = {
  product: string
  category?: string | null
  labelText?: string | null
  /** One sentence from the page read: why someone wants it. Context only, never a claim to repeat. */
  pageNote?: string | null
  /** The brand's own saved claim. The one claim the line may use. */
  claim?: string | null
  voice: AdHookVoice | null
  slots: readonly AdHookSlot[]
}

export type AdHookCall = (system: string, user: string) => Promise<string>

function oneLine(value: string | null | undefined, max: number): string {
  return (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

export function adHookSystemPrompt(): string {
  return [
    'You write the first line of a short vertical video ad: the words on screen in its first second.',
    'Its one job is to stop the scroll. It opens a question the viewer needs answered, so they keep watching: curiosity, a pattern interrupt, a call-out they recognise, or a quiet contradiction.',
    'A description of the product is not a hook. "Lightweight, slip-on comfort" or "Your everyday sneaker, made with tree fiber" describe; they never stop anyone. Do not name features or materials in the hook.',
    'A calm or plain voice still hooks, just quietly and dryly, with no hype. Calm changes the tone, never the job.',
    'Adapt one of these shapes to the product, in the brand’s own words. Do not copy a shape word for word unless it fits as is:',
    AD_HOOK_SHAPES.map((shape) => `- ${shape}`).join('\n'),
    'Rules:',
    `- At most ${AD_HOOK_MAX_WORDS} words, one line. No hashtags, emoji, quotation marks or links.`,
    '- Write in the brand’s voice: match how it sounds, and never say anything its never-say list rules out. If it rules out exclamation marks, use none.',
    '- Never invent a fact. No numbers, prices, percentages, ratings, reviews, time spent, results, comparisons, "best", "proven", or a personal test ("I tested…") unless the product facts below say it.',
    '- The rest of the ad shows the product itself. Promise only what seeing the product pays off: no list, tutorial or story the ad cannot show.',
    '- Every line is different.',
    'Return JSON only: {"hooks": ["line for ad 1", "line for ad 2", …]}, one line per ad, in order.',
  ].join('\n')
}

export function adHookUserPrompt(request: AdHookRequest): string {
  const voice = request.voice
  const facts = [
    `Product: ${oneLine(request.product, 120)}`,
    request.category ? `Category: ${oneLine(request.category, 40)}` : '',
    request.labelText ? `Pack wording: ${oneLine(request.labelText, 80)}` : '',
    request.pageNote ? `Why people want it (context, not a claim): ${oneLine(request.pageNote, 240)}` : '',
    request.claim ? `The brand's own claim (the only claim you may use): ${oneLine(request.claim, 200)}` : '',
  ].filter(Boolean)
  const voiceLines = voice
    ? [
      voice.sound ? `How it sounds: ${oneLine(voice.sound, 400)}` : '',
      voice.audience ? `Who it is for: ${oneLine(voice.audience, 300)}` : '',
      voice.avoid ? `Never say: ${oneLine(voice.avoid, 300)}` : '',
    ].filter(Boolean)
    : []
  const ads = request.slots.map((slot, index) => {
    const shown = slot.pattern?.onScreen.includes('pov:') ? ' It is shown after "pov:", so write the moment, not "pov".' : ''
    const opening = slot.pattern ? ` Opening: ${slot.pattern.name}, ${slot.pattern.opening}${shown}` : ''
    return `${index + 1}. ${slot.templateName} ad.${opening}`
  })
  return [
    'Product facts:',
    ...facts,
    '',
    'Brand voice:',
    ...(voiceLines.length > 0 ? voiceLines : ['None saved. Write plainly, without hype.']),
    '',
    `Write ${request.slots.length === 1 ? 'one line' : `${request.slots.length} lines`} for:`,
    ...ads,
  ].join('\n')
}

const EMOJI = /\p{Extended_Pictographic}/u
const LINK = /https?:|www\.|\.(com|net|org|io|co)\b/i

/** Removes the words the line may quote from the brief (product, pack wording, the brand's claim). */
function withoutAllowedWords(line: string, request: Pick<AdHookRequest, 'product' | 'labelText' | 'claim'>): string {
  let rest = line
  for (const allowed of [request.product, request.labelText, request.claim]) {
    const text = oneLine(allowed, 200)
    if (text) rest = rest.split(new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')).join(' ')
  }
  return rest
}

/** The line, cleaned, or null when it breaks a rule. */
export function checkAdHook(raw: unknown, request: Pick<AdHookRequest, 'product' | 'labelText' | 'claim' | 'voice'>): string | null {
  if (typeof raw !== 'string' || /[\r\n]/.test(raw.trim())) return null
  const line = raw.replace(/\s+/g, ' ').trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim()
  if (!line || line.length > AD_HOOK_MAX_CHARS) return null
  if (line.split(' ').length > AD_HOOK_MAX_WORDS) return null
  if (/["“”#@]/.test(line) || EMOJI.test(line) || LINK.test(line)) return null
  if (SHOT_CLAIM.test(withoutAllowedWords(line, request))) return null
  if (/!/.test(line) && /exclamation/i.test(request.voice?.avoid ?? '')) return null
  return line
}

/** The plain line used when no written line passes: the product's name. */
export function plainAdHook(product: string): string {
  const words = oneLine(product, 120).split(' ')
  let name = ''
  for (const word of words) {
    const next = name ? `${name} ${word}` : word
    if (next.length > AD_HOOK_MAX_CHARS - 1) break
    name = next
  }
  return `${(name || oneLine(product, AD_HOOK_MAX_CHARS - 1)).replace(/[.!?…]+$/, '')}.`
}

function hooksFrom(raw: string): unknown[] | null {
  for (const text of [raw, extractFirstJsonObject(raw)]) {
    if (!text) continue
    try {
      const parsed = JSON.parse(text) as { hooks?: unknown }
      if (Array.isArray(parsed?.hooks)) return parsed.hooks
    } catch {
      // try the next candidate
    }
  }
  return null
}

/**
 * One line per slot, or null for a slot whose line failed (the caller keeps its fallback there).
 * Any model error is a miss, never a thrown error: the ad still gets a quote.
 */
export async function writeAdHooks(
  request: AdHookRequest,
  options: { call?: AdHookCall; workspaceId?: string | null } = {},
): Promise<(string | null)[]> {
  const call = options.call ?? ((system: string, user: string) => callOpenRouter(system, user, {
    model: CAPTION_FIT_MODEL,
    reasoning: NO_REASONING,
    temperature: 0.9,
    maxTokens: 300,
    timeout: 8_000,
    maxRetries: 1,
    responseFormat: { type: 'json_object' },
    tag: 'ads.hook',
    workspaceId: options.workspaceId ?? null,
  }))
  const misses = request.slots.map(() => null)
  if (request.slots.length === 0) return misses
  // No model key (tests, local builds without one): the plain line, never a request that is bound to fail.
  if (!options.call && !process.env.OPENROUTER_API_KEY) return misses
  try {
    const hooks = hooksFrom(await call(adHookSystemPrompt(), adHookUserPrompt(request)))
    if (!hooks) return misses
    const seen = new Set<string>()
    return request.slots.map((_slot, index) => {
      const line = checkAdHook(hooks[index], request)
      if (!line || seen.has(line.toLowerCase())) return null
      seen.add(line.toLowerCase())
      return line
    })
  } catch (error) {
    console.error('[ads/hook-writer] hook was not written', { message: error instanceof Error ? error.message : 'unknown' })
    return misses
  }
}

/** Words that mark a loud voice. "No hype" or "never bold" do not count. */
const LOUD_VOICE = /\b(bold|loud|playful|cheeky|energetic|high[- ]energy|hype|hyped|punchy|vibrant|edgy|irreverent|exciting|dynamic|fun)\b/i
/**
 * "no hype", "not bold or loud": the negation and an "or"/"nor" list after it. A comma or "and" ends
 * it, so "Never stuffy, bold and playful" still reads as bold and playful.
 */
const NEGATED = /\b(no|not|never|without|avoid|avoids|avoiding|nothing)\b\s+[\w-]+(?:\s+(?:or|nor)\s+[\w-]+)*/gi

/**
 * Whether the brand's voice is calm: a voice is saved and nothing in how it sounds is loud.
 * Null when no voice is saved, so the look stays as it was.
 */
export function adVoiceIsCalm(voice: AdHookVoice | null): boolean | null {
  const sound = oneLine(voice?.sound, 600)
  if (!sound) return null
  return !LOUD_VOICE.test(sound.replace(NEGATED, ' '))
}
