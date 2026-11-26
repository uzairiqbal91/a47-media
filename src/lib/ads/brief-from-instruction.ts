/**
 * ENG-2158: an ad automation's saved instruction, as the parts of an ad brief the video planner uses.
 *
 * Operators write rich briefs ("Hands only, no faces. One shot per step: sift, pour, whisk. No prices.")
 * and every run used to ignore them. One small model call copies the operator's own words into fields
 * (who is on camera, where, the music, the shot order, what never to show or say, the closing line). It
 * invents nothing and leaves a field out when the instruction does not say it. Posting channels are out
 * of scope.
 *
 * ENG-2303: the same call copies out the instruction's post caption request (what the caption must say,
 * and the line it ends on), so the run can write the caption. No request, no `caption` field.
 *
 * ENG-2341: and a Reel's on-screen lines, when the instruction gives them in quotes. Whether the Reel shows
 * no on-screen text is read by code (`asksForNoOnScreenText`), so a failed model call cannot miss it.
 *
 * ENG-2342: a place the reply names only inside a shot is the setting too, so the style's backdrop never
 * replaces the operator's room.
 *
 * ENG-2345: the shots come back in the order the instruction asks for ("Open on …" first, "End on …"
 * last), checked by code too, and a limit such as "Hands folding only" is never a shot.
 *
 * ENG-2406: the caption's claims ("Claims for the post caption only: …"), a "No hashtags" rule and the
 * quoted send line are also read by code (`captionClaims`, `asksForNoHashtags`, `sendLineIn`), so an
 * automation's caption keeps them when the model call fails.
 *
 * Never throws. Any failure is `{ ok: false, reason }` and the run goes on without overrides.
 */

import { z } from 'zod'
import type { AdMode } from '@/lib/ads/ad-templates'
import { extractFirstJsonObject } from '@/lib/ai/extract-json-object'
import { callOpenRouter } from '@/lib/ai/openrouter'
import { MINIMAL_REASONING, SMALL_JOB_MODEL } from '@/lib/ai/text-models'

export const INSTRUCTION_BRIEF_TIMEOUT_MS = 20_000
const INSTRUCTION_MAX = 6000
export const INSTRUCTION_SHOTS_MAX = 6
export const INSTRUCTION_AVOID_MAX = 12
export const INSTRUCTION_CAPTION_RULES_MAX = 600
export const INSTRUCTION_CAPTION_ENDING_MAX = 150
/** A Reel has three on-screen lines before its send line: hook, promise, rehook. */
export const INSTRUCTION_ON_SCREEN_MAX = 3
const ON_SCREEN_LINE_MAX = 120

/** ENG-2303: the instruction's post caption request, in the operator's words. */
export type InstructionCaption = {
  /** What the caption must say and how (who it is for, what to mention, hashtags or none). */
  rules: string
  /** The line the caption ends on, only when the instruction gives it word for word. */
  ending?: string
}

export type InstructionBrief = {
  /** Who is on camera, in the template's words ("Hands only", "No people at all"). */
  person?: string
  /** Where it happens. A place only a shot names counts (ENG-2342); it wins over the style's own setting. */
  setting?: string
  /** Instruments, feel and tempo. Never an artist or a song (plan-ad drops those). */
  music?: string
  /** The shots in order, each a few words. */
  shots?: string[]
  /** Things the video must never show or say. */
  avoid?: string[]
  /** The line the video ends on, only when the instruction gives it word for word. */
  send?: string
  /** Reel only: what the viewer gets if they stay. */
  promise?: string
  /** ENG-2341, Reel only: the on-screen lines in order, exactly as the instruction quotes them. */
  onScreen?: string[]
  /** ENG-2303: the post caption the instruction asks for. Left out when it asks for none. */
  caption?: InstructionCaption
}

export type InstructionBriefResult = { ok: true; brief: InstructionBrief } | { ok: false; reason: string }

export type InstructionBriefCall = (system: string, user: string) => Promise<string>

/** Words about the post caption or hashtags. A field that carries them is caption text, not the video. */
const CAPTION_TEXT = /#\w|\b(captions?|hashtags?)\b/i
const HASHTAG = /#\w/

const SHOWN_WORDS = '(?:text|words?|lines?|captions?)'
const NO_WORD = `(?:no|zero|without(?: any)?|(?:never|do not|don['’]?t|avoid)(?: (?:add|adding|show|showing|burn|burning|use|using|put|write|include|have))?(?: any)?)(?: (?:[\\w-]+(?:,| or|, or) ){1,3})?`
const TEXT_ON_VIDEO = `(?:(?:on[- ]?screen|burned(?:[- ]in)?|overlaid|overlay) ${SHOWN_WORDS}|(?:text|caption) overlays?|${SHOWN_WORDS}(?: or ${SHOWN_WORDS})?(?: at all)? (?:on[- ]?screen|(?:on|onto|in|over) (?:the |this )?(?:screen|video|reel)))`
/** Only the end of the clause may follow: "no on-screen text saying the price" or "…, only the hook" is not "none". */
const ONLY = '(?!\\s*(?:only|just|except|but|besides|apart|unless|other)\\b)'
const CLAUSE_END = `(?=\\s*(?:$|[.;!\\n)]|(?:[,:(]|[-–—] )${ONLY}|(?:and|or)(?: no)? (?:voice|voice-?over|music|speech|people|faces|hashtags|logos?)\\b))`
const NO_ON_SCREEN = new RegExp(
  `\\b${NO_WORD} ?${TEXT_ON_VIDEO}(?: or ${SHOWN_WORDS})?(?: (?:at all|of any kind|anywhere|whatsoever|please))?(?: (?:in|on|during|for) (?:this|the|any|all|these) (?:reel|video)s?)?${CLAUSE_END}`
  + `|\\bon[- ]?screen ${SHOWN_WORDS}\\s*[:=]\\s*(?:none|no|off)${CLAUSE_END}|\\btext[- ]free (?:reel|video)${CLAUSE_END}|\\bno subtitles${CLAUSE_END}`,
  'gi',
)
/** Said about one shot or a few seconds, not about the Reel. */
const ONE_SHOT = /\bshot \d|\b(?:first|last|opening|final) (?:[\w-]+ )?(?:shots?|scenes?|frames?|seconds?)\b|\ba (?:shot|scene|frame) with\b|^\s*\d+\s*-\s*\d+\s*s\b/i
/** "…. Only the hook." and "…, hook line only" keep a line. */
const THEN_ONLY = /^[\s.,;:)]*(?:only|just)\b|^[^.\n]{0,40}\b(?:hook|send line|line)s? only\b|^[\s.,;]*then the hook\b/i

/** ENG-2341: the instruction says its Reel shows no on-screen text. Read by code, never by the model. */
export function asksForNoOnScreenText(instruction: string | null | undefined): boolean {
  // A line that only wraps is one sentence; a new line that starts with a capital is a new one.
  const text = (instruction ?? '').replace(/[ \t ]+/g, ' ').replace(/ ?\n(?=\p{Ll})/gu, ' ')
  return [...text.matchAll(NO_ON_SCREEN)].some((match) => {
    const sentence = text.slice(0, match.index).split(/[.;!\n]/).at(-1) ?? ''
    return !ONE_SHOT.test(sentence) && !THEN_ONLY.test(text.slice(match.index + match[0].length))
  })
}

/** A line's words alone, so a model's dash, dots or capitals still match the operator's line. */
function lineKey(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

const DOUBLE_QUOTED = /(?<=^|[\s(:[,])["“”]([^"“”\n]+)["“”](?=$|[\s.,;:!?)\]])/g
/** Apostrophes inside a word do not close it. */
const SINGLE_QUOTED = /(?<=^|[\s(:[,])['‘]([^\n]+?)['’](?=$|[\s.,;:!?)\]])/g
/** "Never show or say: …", "do not open with" and "no …" right before a quote. Not "do not change them" or "do not add emoji". */
const FORBIDS = /\b(?:never|do not|don['’]?t|avoid|no)\s+(?:ever\s+)?(?:show|say|writ|mention|includ|claim|promis|call|open|start|begin|end)(?:e|ing)?\b(?!\s+(?:any\s+)?other\b)|\b(?:never|do not|don['’]?t|avoid)\s+(?:use|using|put|add)\s*(?:the\s+)?(?:words?|lines?)?\s*:?\s*$|\b(?:never|not|no|avoid|without|like|such as)\s*:?\s*$/gi
/** Words that bring in a line to show. The last cue before a quote decides. */
const SHOWS = /(?<!\b(?:never|not|don['’]?t|avoid) )\b(?:open(?:s|ing)?|starts?|begins?|ends?)\s+(?:with|on)\b|\bon[- ]?screen lines?\b|\bthen\b|\bexcept\b|\bother than\b|\bbesides\b|\bapart from\b|\bonly\b|\binstead\b/gi

function lastIndex(text: string, pattern: RegExp): number {
  return [...text.matchAll(pattern)].at(-1)?.index ?? -1
}

type Quote = { key: string; text: string; forbidden: boolean; sentence: string }

/** Every quote in the text, in order, and whether its sentence forbids it (Never show or say: "Shop now"). */
function quotes(instruction: string): Quote[] {
  const spans: { index: number; text: string }[] = []
  let rest = instruction
  for (const pattern of [DOUBLE_QUOTED, SINGLE_QUOTED]) {
    for (const match of rest.matchAll(pattern)) spans.push({ index: match.index, text: match[1] })
    // Quotes already read are blanked out. One that ends its sentence (`"Amazing." Then …`) still ends it.
    rest = rest.replace(pattern, (whole: string, text: string, at: number) =>
      (/[.!?]$/.test(text.trim()) && /^\s+\p{Lu}/u.test(rest.slice(at + whole.length)) ? '.' : ' ').padEnd(whole.length))
  }
  return spans.sort((a, b) => a.index - b.index).map(({ index, text: raw }) => {
    const text = raw.replace(/\s+/g, ' ').trim()
    const sentence = rest.slice(0, index).split(/\n|[.!?](?:\s|$)/).at(-1) ?? ''
    return { key: lineKey(text), text, forbidden: lastIndex(sentence, FORBIDS) > lastIndex(sentence, SHOWS), sentence }
  })
}

/**
 * The lines the instruction quotes, by their words: the exact text inside the quotes. A quote the
 * sentence forbids (Never show or say: "Shop now") is not a line to show.
 */
function quotedLines(instruction: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const { key, text, forbidden } of quotes(instruction)) {
    if (!key || text.length > ON_SCREEN_LINE_MAX || CAPTION_TEXT.test(text) || found.has(key) || forbidden) continue
    found.set(key, text)
  }
  return found
}

/** "Never say I picked these": the words after it, up to the end of the sentence. */
const NEVER_SAY = /\b(?:never|do not|don['’]?t)\s+(?:ever\s+)?(?:say|write|mention)\s*:?\s+([^.;:!?\n"“”]+)/gi
/** A description of what not to say, not the words ("never say anything about price"). */
const NOT_WORDS = /^(?:any|anything|something|that|how|what|when|where|why|if|it|more|things?|say|write|use)\b/i
/** `Never say "cheap", say "good value"`: from here on it is what to say instead. */
const SAY_INSTEAD = /(?:[,;]|\s[-–—]\s|\bbut\b)\s*(?:but\s+)?(?:just|only|say|use|write|try|call it|go with|rather)\b|\binstead\b/i

/** "cheap, bargain, or deal" is three phrases. After a comma that starts a new clause there is nothing to ban. */
function listed(clause: string): string[] {
  const parts = clause.split(/\s*,\s*(?:or\s+|nor\s+|and\s+)?|\s+(?:or|nor)\s+/i).map((part) => part.replace(/\s+/g, ' ').replace(/\s+(?:ever|again|please|at all)$/i, '').trim())
  const list = /,\s*(?:or|nor|and)\s|\s(?:or|nor)\s/i.test(clause) || parts.every((part) => part.split(' ').length <= 2)
  return (list ? parts : parts.slice(0, 1))
    .filter((part) => part && part.split(' ').length <= 5 && !NOT_WORDS.test(part) && !/^(?:ever|again|please|at all)$/i.test(part))
}

/** ENG-2344: phrases the text says never to say, quoted or after "Never say", as written. */
export function forbiddenPhrases(text: string | null | undefined): string[] {
  const value = text ?? ''
  const quoted = quotes(value)
    .filter((quote) => quote.forbidden && quote.key && !SAY_INSTEAD.test(quote.sentence.slice(lastIndex(quote.sentence, FORBIDS))))
    .map((quote) => quote.text)
  const said = [...value.matchAll(NEVER_SAY)].flatMap((match) => listed(match[1].split(SAY_INSTEAD)[0] ?? ''))
  return [...new Set([...quoted, ...said])]
}

function oneLine(value: string, max: number): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, max).trim()
}

/** ENG-2406: "Claims for the post caption only, never on screen: …", to the end of its line. */
const CAPTION_CLAIMS = /\bclaims?\s+(?:for|in)\s+(?:the\s+)?(?:post\s+|instagram\s+)?caption\b([^:\n]*):([^\n]*)/gi
const CLAIM_MAX = 200
/** A sentence that rules something out before the words it is about: "Never make claims…", "Do not reuse…". */
const NEGATED_BEFORE = /\b(?:never|no|not|avoid(?:s|ing)?|don['’]?t|do\s+not|without|skip)\b/i
/** Examples of what not to say, not the claims to say: "claims in the caption like: …", "such as …". */
const EXAMPLES = /\b(?:like|such\s+as|for\s+example|e\.g\.)\s*:?\s*$|^\s*(?:like|such\s+as|for\s+example|e\.g\.)\b/i
/** "\"best coffee in town\" is banned." */
const BANNED_AFTER = /^\s*(?:is|are)\s+(?:banned|forbidden|not\s+allowed|off[- ]limits|never\s+said)\b/i

/** The part of its line's sentence that comes before `index`. */
function sentenceBefore(text: string, index: number): string {
  return text.slice(0, index).split(/[.!?;\n]/).at(-1) ?? ''
}

/**
 * ENG-2406: the claims the instruction gives for the post caption, word for word: each quoted line after
 * "Claims for the post caption…:". Read by code, so a failed model call cannot lose them. A claim that is
 * not quoted is left to the writer, who reads the whole instruction. Never a quote the instruction rules
 * out ("Avoid claims in the caption like: …", "Never make claims in the caption such as: …").
 */
export function captionClaims(instruction: string | null | undefined): string[] {
  const text = instruction ?? ''
  const forbidden = new Set(forbiddenPhrases(text).map(lineKey))
  const found: string[] = []
  for (const match of text.matchAll(CAPTION_CLAIMS)) {
    if (NEGATED_BEFORE.test(sentenceBefore(text, match.index)) || EXAMPLES.test(match[1]) || EXAMPLES.test(match[2])) continue
    for (const quote of match[2].matchAll(DOUBLE_QUOTED)) {
      if (BANNED_AFTER.test(match[2].slice(quote.index + quote[0].length))) continue
      const claim = oneLine(quote[1], CLAIM_MAX)
      if (claim && !found.includes(claim) && !forbidden.has(lineKey(claim))) found.push(claim)
    }
  }
  return found
}

/**
 * "No hashtags", "without hashtags", "never use hashtags", "skip hashtags", "leave out hashtags",
 * "Hashtags: none". Not a limit on them ("no hashtags other than #KettleAndCo", "Hashtags: no more than
 * three", "no hashtag spam") or a rule about the video ("No hashtags on screen").
 */
const NO_HASHTAGS = /\b(?:no|zero|without(?:\s+any)?|skip|leave\s+out|(?:never|do\s+not|don['’]?t)\s+(?:use|add|include|put)(?:\s+any)?)\s+hashtags?\b|\bleave\s+(?:the\s+)?hashtags?\s+out\b|\bhashtags?\s*[:=]\s*(?:none|no|off)\b/gi
const NOT_NONE = /^\s*(?:other\s+than|except|besides|beyond|apart\s+from|but\b|more\s+than|over\b|spam|stuffing|walls?\b|on[- ]?screen|(?:in|on|inside|over)\s+(?:the\s+|this\s+)?(?:video|reel|screen|frame|shot)s?\b|burned)/i

/** ENG-2406: the instruction says its post has no hashtags. The brief wins over the brand's own tags. */
export function asksForNoHashtags(instruction: string | null | undefined): boolean {
  const text = instruction ?? ''
  return [...text.matchAll(NO_HASHTAGS)].some((match) => !NOT_NONE.test(text.slice(match.index + match[0].length)))
}

/** `Send line, word for word: "Save it or send it to someone."` */
const SEND_LINE = /\bsend line\b[^:\n"“”]{0,40}:\s*["“]([^"“”\n]{2,150})["”]/gi

/**
 * ENG-2406: the send line the instruction quotes, read by code. Only for the post caption's last line when
 * the model's reading has none (it failed, or left it out); the video keeps the model's reading. Never one
 * the sentence rules out ("Do not reuse last week's send line: …").
 */
export function sendLineIn(instruction: string | null | undefined): string | undefined {
  const text = instruction ?? ''
  for (const match of text.matchAll(SEND_LINE)) {
    if (NEGATED_BEFORE.test(sentenceBefore(text, match.index)) || NEGATED_BEFORE.test(match[0].slice(0, match[0].indexOf(':')))) continue
    const line = oneLine(match[1], 150)
    if (line && !isWriterDirection(line)) return line
  }
  return undefined
}

/** A string field: trimmed, one line, capped. Anything else is dropped, not a failure. */
const line = (max: number) => z.string().transform((value) => oneLine(value, max)).optional().catch(undefined)
const lines = (max: number, count: number) => z
  .array(z.unknown())
  .transform((items) => items
    .filter((item): item is string => typeof item === 'string')
    .map((item) => oneLine(item, max))
    .filter(Boolean)
    .slice(0, count))
  .optional()
  .catch(undefined)

const ReplySchema = z.object({
  person: line(120),
  setting: line(120),
  music: line(120),
  // ENG-2345: room to reorder before the cut, so a shot to end on is never lost.
  shots: lines(80, INSTRUCTION_SHOTS_MAX * 2),
  avoid: lines(60, INSTRUCTION_AVOID_MAX),
  send: line(120),
  promise: line(120),
  onScreen: lines(ON_SCREEN_LINE_MAX * 2, INSTRUCTION_ON_SCREEN_MAX * 2),
  caption: z
    .object({ rules: z.unknown(), ending: z.unknown() })
    .transform((value) => ({
      rules: typeof value.rules === 'string' ? oneLine(value.rules, INSTRUCTION_CAPTION_RULES_MAX) : '',
      ending: typeof value.ending === 'string' ? oneLine(value.ending, INSTRUCTION_CAPTION_ENDING_MAX) : '',
    }))
    .nullable()
    .optional()
    .catch(undefined),
})

function comparable(value: string): string {
  return value.toLowerCase().replace(/[“”"‘’'.!?,:;]/g, '').replace(/\s+/g, ' ').trim()
}

/**
 * ENG-2351: a sentence that tells the writer how to finish, not the words to show, say, or put in
 * the caption. "End with: Save it or send it to someone." is the line. "End with a send line and a
 * question." is a direction and must never be copied onto the video or the caption.
 */
const WRITER_DIRECTION = /\b(?:end with a\b|end with the\b|end on a\b|a send line\b|send line and\b|write the (?:instagram )?caption\b|on[- ]?screen (?:text|lines?)\b)/i

export function isWriterDirection(text: string | null | undefined): boolean {
  return Boolean(text && WRITER_DIRECTION.test(text))
}

/** A line the operator gave as viewer text, not a how-to sentence from the instruction. */
function keepViewerLine(text: string | undefined, instructionKey: string): string | undefined {
  if (!text || CAPTION_TEXT.test(text) || isWriterDirection(text)) return undefined
  return instructionKey.includes(comparable(text)) ? text : undefined
}

export function instructionBriefSystemPrompt(): string {
  return [
    'You read an operator\'s saved instruction for one short vertical product video and copy out the parts a video planner uses.',
    'Copy the operator\'s words. Invent nothing. Leave a field out when the instruction does not say it.',
    'Ignore where or when it is posted (Instagram, TikTok, a schedule). Only the caption key carries anything about the post caption or hashtags.',
    'Return one JSON object with only these optional keys:',
    '- person: who is on camera, in a few words, such as "Hands only", "No people at all", "Feet and hands only", or the person the instruction describes. "No faces" means "Hands only".',
    '- setting: where it happens, in a few words.',
    '- music: the instruments, feel and tempo the instruction asks for. Never an artist or a song.',
    `- shots: the shots in the order the instruction asks for, up to ${INSTRUCTION_SHOTS_MAX}, each a few words, such as "Sift the matcha".`,
    '  The shot it says to open on, start with or begin with is the first shot, and the shot it says to end on or finish on is the last, wherever that sentence sits. Copy those shots without the lead-in: "Open on the fabric." is the shot "The fabric".',
    '  A limit on what may be shown is not a shot, such as "Hands folding only, or garments on a rail", "No model" or "Hands only": it belongs in person or avoid, never in shots.',
    `- avoid: up to ${INSTRUCTION_AVOID_MAX} short things the video must never show or say, such as "prices", "shop link", "health claims", "faces".`,
    '- send: the line the video ends on, only when the instruction gives those words (quoted, or after "End with:" / "Send line:"). A direction such as "End with a send line and a question." is not a send line. Leave send out when the instruction does not give the words. Never a caption line, never the line it opens with.',
    '- promise: what the viewer gets if they keep watching, only when the instruction says it.',
    `- onScreen: the text to show on screen during the video, in order, up to ${INSTRUCTION_ON_SCREEN_MAX}, copied word for word. Only lines the instruction gives as exact text (such as: On-screen lines: open with "Pour it at camp." Then "…"). Never the send line, a caption line, a shot, or a direction to the writer.`,
    '- caption: only when the instruction asks for a post caption (such as "Write the Instagram caption") or gives claims for it (such as "Claims for the post caption only: …"). An object:',
    '  {"rules": what the caption must say and how, copied from the instruction (who it is for, what to mention, hashtags or none, length), "ending": the line the caption ends on, only when the instruction gives that line word for word. A direction such as "End with a send line and a question." is not an ending}.',
    '  Leave caption out when the instruction asks for no caption.',
    'No other keys. No commentary.',
  ].join('\n')
}

export function instructionBriefUserPrompt(instruction: string, mode: AdMode): string {
  const what = mode === 'reel'
    ? 'An organic Reel: no offer, no shop line, it ends on a send line.'
    : 'A product ad.'
  return [
    `Video: ${what}`,
    'Instruction:',
    '"""',
    instruction.trim().slice(0, INSTRUCTION_MAX),
    '"""',
  ].join('\n')
}

/**
 * A place as a shot names it ("in the room", "touching pavement"). Lower case, so a place word inside a
 * brand or product name ("Garden Rose") is not read as one.
 */
const PLACE = '(?:(?:living |dining )?room|bedroom|bathroom|kitchen|hallway|office|balcony|porch|patio|terrace|garden|caf[eé]|restaurant|park|beach|forest|street|pavement|sidewalk)'
const PLACE_IN_SHOT = new RegExp(
  `(?<![\\p{L}-])(?:[Ii]n|[Ii]nside|[Ii]nto|[Oo]n|[Oo]nto|[Aa]t|[Bb]y|[Bb]eside|[Aa]cross|[Tt]hrough|[Aa]long|[Oo]utside|touching) `
  + `(?:(?:a|an|the|their|your) )?(?:(?!(?:in|on|at|by|of|to|from|and|with|a|an|the)\\b)[\\p{Ll}-]+ ){0,2}${PLACE}`
  + '(?: (?:table|counter|sink|floor|wall|window|bench|shelf|steps?))?(?: at (?:dawn|sunrise|midday|noon|sunset|dusk|night))?'
  // Then the phrase ends. Any other word makes the place its adjective: "beach towel", "kitchen knife", "room spray".
  + '(?=\\s*(?:$|[.,;:!?)\\]"”–—])| - | (?:in|on|at|by|with|and|or|as|while|under|over|near|beside|behind|before|after|during|then|where|when|through|across|from|of)(?![\\p{L}-]))',
  'gu',
)

/**
 * ENG-2342: the place the shots name, when the model's reply put it only there ("The vessel in the room")
 * and left `setting` out. Without it the style's own backdrop won over the room the operator asked for.
 */
function placeFromShots(shots: readonly string[], avoid: readonly string[]): string | undefined {
  const never = avoid.join(' ').toLowerCase()
  const places = shots
    .flatMap((shot) => [...shot.matchAll(PLACE_IN_SHOT)].map((match) => match[0]))
    .filter((place) => !never.includes(place.match(new RegExp(PLACE, 'u'))?.[0] ?? place))
    .map((place) => (place.charAt(0).toLowerCase() + place.slice(1)).replace(/^touching /, 'on '))
  return places.length ? oneLine([...new Set(places)].join(', '), 120) : undefined
}

/**
 * ENG-2345: "Open on the fabric" / "Start with" / "Begin with" puts a shot first; "End on" / "Finish on"
 * puts one last. "Close on" is left out: operators also write it for a close-up. "Open it with both hands"
 * is a hand opening the product, so "it" is not part of the phrase.
 */
const OPENS_ON = '(?:open(?:s|ing)?|start(?:s|ing)?|begin(?:s|ning)?)(?: the (?:reel|video))? (?:on|with)'
const ENDS_ON = '(?:end(?:s|ing)?|finish(?:es|ing)?)(?: the (?:reel|video))? (?:on|with)'
const SHOT_OPENS = new RegExp(`^${OPENS_ON}\\s*:?\\s+(?=\\S)`, 'i')
const SHOT_ENDS = new RegExp(`^${ENDS_ON}\\s*:?\\s+(?=\\S)`, 'i')
/** Not a quoted line or "End with: …" (the send line). Up to the clause's end. */
const TARGET = '\\s+(?![:"“\'‘])([^.;!?\\n"“”,]+?)(?=\\s*(?:$|[.;!?\\n"“”,]|\\bthen\\b))'
const OPEN_DIRECTIVE = new RegExp(`\\b${OPENS_ON}${TARGET}`, 'gi')
const END_DIRECTIVE = new RegExp(`\\b${ENDS_ON}${TARGET}`, 'gi')
/** "Avoid opening on the face", "No need to start with the logo": anywhere in the clause before the verb. */
const NEGATED = /\b(?:never|not|don['’]?t|no|avoid(?:s|ing)?|rather than|instead of|without)\b/i
/** "Caption: start with the bowl emoji" is about the words, not the shots. */
const ABOUT_TEXT = /\b(?:captions?|on[- ]?screen|text|titles?|send line)\b/i

/** What each "open on" (or "end on") in the instruction names, in order, leaving out negated ones and ones about text. */
function directiveTargets(instruction: string, pattern: RegExp): string[] {
  return [...instruction.matchAll(pattern)].filter((match) => {
    const before = instruction.slice(0, match.index)
    const sentence = (before.split(/[.;!?\n]/).at(-1) ?? '') + (instruction.slice(match.index).split(/[.;!?\n]/)[0] ?? '')
    return !NEGATED.test(before.split(/[.;:!?\n,]/).at(-1) ?? '') && !ABOUT_TEXT.test(sentence)
  }).map((match) => match[1])
}

const MINOR_WORDS = new Set(['a', 'an', 'the', 'of', 'on', 'in', 'at', 'to', 'by', 'with', 'and', 'or', 'it', 'its', 'one', 'their', 'your', 'this', 'that', 'being', 'is', 'are', 'shot', 'just'])

/** A word roughly stemmed, the same way every time: a plural "s", then "ing" or "ed", keeping 3 letters. */
function stem(word: string): string {
  const single = word.length >= 4 && word.endsWith('s') ? word.slice(0, -1) : word
  return single.match(/^(.{3,}?)(?:ing|ed)$/)?.[1] ?? single
}

/** A text's words that say what is in it ("folding" and "fold" are one word). */
function shotWords(text: string): Set<string> {
  return new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word && !MINOR_WORDS.has(word)).map(stem))
}

/** The one shot that holds at least half of the target's words, or -1 when none or a tie. */
function shotNamed(target: string, shots: readonly string[]): number {
  const wanted = [...shotWords(target)]
  if (!wanted.length) return -1
  const scores = shots.map((shot) => {
    const words = shotWords(shot)
    return wanted.filter((word) => words.has(word)).length
  })
  const best = Math.max(...scores)
  if (best < 1 || best * 2 < wanted.length || scores.filter((score) => score === best).length > 1) return -1
  return scores.indexOf(best)
}

/**
 * A sentence that limits what may be shown: a choice ("Hands folding only, or garments on a rail") or who
 * may be on camera ("Hands only", "Feet and hands only"). "Sift, pour and whisk only" is three shots.
 */
const LIMIT = /\bonly\s*,?\s+or\b|\b(?:hands?|feet|foot|faces?|people|models?|persons?)\s+only\b/i
/** A sentence that names shots or their order is never only a limit. */
const NAMES_SHOTS = /\b(?:shots?|scenes?|then|first|last|next|cut|open(?:s|ing)?|start(?:s|ing)?|begin(?:s|ning)?|end(?:s|ing)?|finish(?:es|ing)?)\b/i

/**
 * ENG-2345: the shots in the order the instruction asks for, at most `INSTRUCTION_SHOTS_MAX`. The model
 * kept sentence order, so "Open on the fabric" became shot 2 of Vale & Loom's Reel, and the limit "Hands
 * folding only" became a shot. A shot is dropped only when every sentence that holds its words is such a
 * limit, and never all of them. The shot to open on moves first and the one to end on moves last (kept
 * through the cut), only when one shot matches; their lead-in words go.
 */
function shotsInAskedOrder(shots: readonly string[], instruction: string): string[] {
  const sentences = instruction.split(/[.;!?\n]+/).map((sentence) => ({ words: shotWords(sentence), limit: LIMIT.test(sentence) && !NAMES_SHOTS.test(sentence) }))
  const notLimits = shots.filter((shot) => {
    if (SHOT_OPENS.test(shot) || SHOT_ENDS.test(shot)) return true
    const words = [...shotWords(shot)]
    const holding = words.length ? sentences.filter((sentence) => words.every((word) => sentence.words.has(word))) : []
    return !holding.length || !holding.every((sentence) => sentence.limit)
  })
  const kept = notLimits.length ? notLimits : [...shots]
  const opens = directiveTargets(instruction, OPEN_DIRECTIVE).at(0)
  const ends = directiveTargets(instruction, END_DIRECTIVE).at(-1)
  const leadIn = kept.findIndex((shot) => SHOT_OPENS.test(shot))
  const first = leadIn >= 0 ? leadIn : opens ? shotNamed(opens, kept) : -1
  const leadOut = kept.findLastIndex((shot) => SHOT_ENDS.test(shot))
  const lastFound = leadOut >= 0 ? leadOut : ends ? shotNamed(ends, kept) : -1
  const last = lastFound === first ? -1 : lastFound
  const plain = kept.map((shot) => {
    const rest = shot.replace(SHOT_OPENS, '').replace(SHOT_ENDS, '')
    return rest === shot ? shot : rest.charAt(0).toUpperCase() + rest.slice(1)
  })
  const ordered = [
    ...(first >= 0 ? [plain[first]] : []),
    ...plain.filter((_, index) => index !== first && index !== last),
    ...(last >= 0 ? [plain[last]] : []),
  ]
  if (ordered.length <= INSTRUCTION_SHOTS_MAX) return ordered
  return last >= 0 ? [...ordered.slice(0, INSTRUCTION_SHOTS_MAX - 1), plain[last]] : ordered.slice(0, INSTRUCTION_SHOTS_MAX)
}

/** A setting that names only the light ("Side light"), so a place in the shots still belongs before it. */
const LIGHT_ONLY = /^(?:[\p{L}-]+ ){0,3}light(?:ing)?$/iu

/** ENG-2342: "One Reel for Stem & Sunday" read back as the setting. A brand is not a place. */
function isBrandNamed(setting: string, instruction: string): boolean {
  const words = setting.split(' ').filter((word) => /\p{L}/u.test(word))
  return words.every((word) => /^\p{Lu}/u.test(word)) && instruction.replace(/\s+/g, ' ').includes(` for ${setting}`)
}

/** The model's reply, checked. Exported for tests. */
export function parseInstructionBrief(raw: string, instruction: string, mode: AdMode): InstructionBriefResult {
  const json = extractFirstJsonObject(raw)
  if (!json) return { ok: false, reason: 'no_json' }
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    return { ok: false, reason: 'bad_json' }
  }
  const parsed = ReplySchema.safeParse(value)
  if (!parsed.success) return { ok: false, reason: 'bad_shape' }
  const reply = parsed.data
  const keep = (text: string | undefined) => (text && !CAPTION_TEXT.test(text) ? text : undefined)
  const said = comparable(instruction)
  // The send line must be the operator's own viewer words, or it is left out.
  const sendKept = keepViewerLine(reply.send, said)
  const replyShots = reply.shots?.filter((shot) => !CAPTION_TEXT.test(shot)) ?? []
  const shots = shotsInAskedOrder(replyShots, instruction)
  const avoid = reply.avoid?.filter((item) => !HASHTAG.test(item)) ?? []
  const person = keep(reply.person)
  const saidSetting = keep(reply.setting)
  // The place is read from the shots as the model wrote them: "Open on the kitchen table" names one.
  const place = placeFromShots(replyShots, avoid)
  const setting = !saidSetting || isBrandNamed(saidSetting, instruction)
    ? place
    : place && LIGHT_ONLY.test(saidSetting) ? `${place}, ${saidSetting}` : saidSetting
  const music = keep(reply.music)
  const promise = mode === 'reel' ? keep(reply.promise) : undefined
  // ENG-2341: an on-screen line is one the operator quoted, exactly as quoted, or it is left out.
  const notShown = [sendKept, reply.caption?.ending, ...avoid].map((text) => lineKey(text ?? ''))
  const quoted = mode === 'reel' ? quotedLines(instruction) : new Map<string, string>()
  const onScreen = [...new Set((reply.onScreen ?? []).map(lineKey))]
    .filter((key) => quoted.has(key) && !notShown.includes(key) && !isWriterDirection(quoted.get(key)))
    .map((key) => quoted.get(key) as string)
    .slice(0, INSTRUCTION_ON_SCREEN_MAX)
  // ENG-2303: a caption request needs its rules. Its ending, like the send line, is the operator's own viewer words.
  const captionRules = reply.caption?.rules
  const captionEnding = keepViewerLine(reply.caption?.ending, said)
  const caption: InstructionCaption | undefined = captionRules
    ? { rules: captionRules, ...(captionEnding ? { ending: captionEnding } : {}) }
    : undefined
  return {
    ok: true,
    brief: {
      ...(person ? { person } : {}),
      ...(setting ? { setting } : {}),
      ...(music ? { music } : {}),
      ...(shots.length ? { shots } : {}),
      ...(avoid.length ? { avoid } : {}),
      ...(sendKept ? { send: sendKept } : {}),
      ...(promise ? { promise } : {}),
      ...(onScreen.length ? { onScreen } : {}),
      ...(caption ? { caption } : {}),
    },
  }
}

export async function briefFromInstruction(
  instruction: string | null | undefined,
  options: { mode?: AdMode; call?: InstructionBriefCall; workspaceId?: string | null; timeoutMs?: number } = {},
): Promise<InstructionBriefResult> {
  const text = instruction?.trim() ?? ''
  if (!text) return { ok: false, reason: 'no_instruction' }
  const mode: AdMode = options.mode ?? 'ad'
  // No model key (tests, local builds without one): no overrides, never a request bound to fail.
  if (!options.call && !process.env.OPENROUTER_API_KEY) return { ok: false, reason: 'no_model_key' }
  const call = options.call ?? ((system: string, user: string) => callOpenRouter(system, user, {
    model: SMALL_JOB_MODEL,
    reasoning: MINIMAL_REASONING,
    temperature: 0,
    // ENG-2303: room for the caption request too.
    maxTokens: 900,
    timeout: INSTRUCTION_BRIEF_TIMEOUT_MS,
    maxRetries: 1,
    responseFormat: { type: 'json_object' },
    tag: 'ads.brief-from-instruction',
    workspaceId: options.workspaceId ?? null,
  }))
  // The run waits on this, so it has its own ceiling whatever the client's retries do.
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), options.timeoutMs ?? INSTRUCTION_BRIEF_TIMEOUT_MS)
  })
  try {
    const raw = await Promise.race([call(instructionBriefSystemPrompt(), instructionBriefUserPrompt(text, mode)), timedOut])
    if (raw === 'timeout') {
      console.error('[ads/brief-from-instruction] instruction was not read', { reason: 'timeout' })
      return { ok: false, reason: 'timeout' }
    }
    const result = parseInstructionBrief(raw, text, mode)
    if (!result.ok) console.error('[ads/brief-from-instruction] instruction was not read', { reason: result.reason })
    return result
  } catch (error) {
    console.error('[ads/brief-from-instruction] instruction was not read', {
      reason: error instanceof Error ? error.message : 'unknown',
    })
    return { ok: false, reason: 'call_failed' }
  } finally {
    if (timer) clearTimeout(timer)
  }
}
