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

const SHOWN_WORDS = '(?:text|words?|lines?|captions?|titles?)'
const NO_WORD = `(?:no|zero|without(?: any)?|(?:never|do not|don['’]?t|avoid)(?: (?:add|adding|show|showing|burn|burning|use|using|put|include|have))?(?: any)?)`
const TEXT_ON_VIDEO = `(?:(?:on[- ]?screen|burned(?:[- ]in)?|overlaid|overlay) ${SHOWN_WORDS}(?: overlays?)?|(?:text|caption) overlays?|${SHOWN_WORDS}(?: or ${SHOWN_WORDS})?(?: at all)? (?:on[- ]?screen|(?:on|onto|in|over) (?:the )?(?:screen|video|reel)))`
/** Right after the "no", so "no emoji in on-screen text" and "no more than three on-screen lines" do not count. */
const NO_ON_SCREEN = new RegExp(
  `\\b${NO_WORD} ${TEXT_ON_VIDEO}\\b(?!\\s+(?:(?:in|on|during|for|at)\\s+(?!(?:this|the|these|any|all)\\s+(?:reel|video)s?\\b)|longer|bigger|smaller|than|except|until|before|after|about|that|which|with)\\b)`
  + `|\\bon[- ]?screen ${SHOWN_WORDS}\\s*[:=]\\s*(?:none|no|off)\\b|\\btext[- ]free\\b`,
  'i',
)

/** ENG-2341: the instruction says its Reel shows no on-screen text. Read by code, never by the model. */
export function asksForNoOnScreenText(instruction: string | null | undefined): boolean {
  return NO_ON_SCREEN.test((instruction ?? '').replace(/\s+/g, ' '))
}

const FORBIDS = /\b(?:never|no|not|don['’]?t|avoid|without)\b/i

/**
 * The lines the instruction quotes, by their comparable words: the exact text inside the quotes. A quote
 * in a sentence that forbids something (Never show or say: "Shop now") is not a line to show.
 */
function quotedLines(instruction: string): Map<string, string> {
  const found = new Map<string, string>()
  let before = ''
  let from = 0
  for (const match of instruction.matchAll(/["“”]([^"“”\n]+)["“”]/g)) {
    before += instruction.slice(from, match.index)
    from = match.index + match[0].length
    // The sentence up to this quote, leaving out the quotes already passed.
    const sentence = before.split(/\n|[.!?](?:\s|$)/).at(-1) ?? ''
    const text = match[1].replace(/\s+/g, ' ').trim()
    const key = comparable(text)
    // `"Amazing." Then …`: a quote that ends its sentence ends what that sentence forbids.
    if (/[.!?]$/.test(text) && /^\s+\p{Lu}/u.test(instruction.slice(from))) before += '. '
    if (key && text.length <= ON_SCREEN_LINE_MAX && !CAPTION_TEXT.test(text) && !FORBIDS.test(sentence) && !found.has(key)) found.set(key, text)
  }
  return found
}

function oneLine(value: string, max: number): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, max).trim()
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
  shots: lines(80, INSTRUCTION_SHOTS_MAX),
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

export function instructionBriefSystemPrompt(): string {
  return [
    'You read an operator\'s saved instruction for one short vertical product video and copy out the parts a video planner uses.',
    'Copy the operator\'s words. Invent nothing. Leave a field out when the instruction does not say it.',
    'Ignore where or when it is posted (Instagram, TikTok, a schedule). Only the caption key carries anything about the post caption or hashtags.',
    'Return one JSON object with only these optional keys:',
    '- person: who is on camera, in a few words, such as "Hands only", "No people at all", "Feet and hands only", or the person the instruction describes. "No faces" means "Hands only".',
    '- setting: where it happens, in a few words.',
    '- music: the instruments, feel and tempo the instruction asks for. Never an artist or a song.',
    `- shots: the shots in order, up to ${INSTRUCTION_SHOTS_MAX}, each a few words, such as "Sift the matcha".`,
    `- avoid: up to ${INSTRUCTION_AVOID_MAX} short things the video must never show or say, such as "prices", "shop link", "health claims", "faces".`,
    '- send: the line the video ends on, only when the instruction gives it word for word as the closing or send line for the video. Never a caption line, never the line it opens with.',
    '- promise: what the viewer gets if they keep watching, only when the instruction says it.',
    `- onScreen: the text to show on screen during the video, in order, up to ${INSTRUCTION_ON_SCREEN_MAX}, copied word for word. Only lines the instruction gives as exact text (such as: On-screen lines: open with "Pour it at camp." Then "…"). Never the send line, a caption line, or a shot.`,
    '- caption: only when the instruction asks for a post caption (such as "Write the Instagram caption"). An object:',
    '  {"rules": what the caption must say and how, copied from the instruction (who it is for, what to mention, hashtags or none, length), "ending": the line the caption ends on, only when the instruction gives it word for word}.',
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
  // The send line must be the operator's own words, or it is left out.
  const send = keep(reply.send)
  const sendKept = send && said.includes(comparable(send)) ? send : undefined
  const shots = reply.shots?.filter((shot) => !CAPTION_TEXT.test(shot)) ?? []
  const avoid = reply.avoid?.filter((item) => !HASHTAG.test(item)) ?? []
  const person = keep(reply.person)
  const setting = keep(reply.setting)
  const music = keep(reply.music)
  const promise = mode === 'reel' ? keep(reply.promise) : undefined
  // ENG-2341: an on-screen line is one the operator quoted, exactly as quoted, or it is left out.
  const notShown = [sendKept, reply.caption?.ending, ...avoid].map((text) => comparable(text ?? ''))
  const quoted = mode === 'reel' ? quotedLines(instruction) : new Map<string, string>()
  const onScreen = [...new Set((reply.onScreen ?? []).map(comparable))]
    .filter((key) => quoted.has(key) && !notShown.includes(key))
    .map((key) => quoted.get(key) as string)
    .slice(0, INSTRUCTION_ON_SCREEN_MAX)
  // ENG-2303: a caption request needs its rules. Its ending, like the send line, is the operator's own words.
  const captionRules = reply.caption?.rules
  const captionEnding = reply.caption?.ending && said.includes(comparable(reply.caption.ending))
    ? reply.caption.ending
    : undefined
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
