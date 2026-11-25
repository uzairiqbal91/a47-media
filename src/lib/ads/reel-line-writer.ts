/**
 * ENG-2341: the on-screen lines of an automation's Reel (hook, promise, rehook, send line).
 *
 * An automation's Reel had no hook of its own, so every brand's Reel opened on plan-ad's fallback
 * ("Wait, you need to see this.") and the template's general middle lines. Lines the instruction gives
 * word for word are used as they are (`brief-from-instruction`). The rest are written here, from the
 * instruction and the brand's voice, and checked: short, no invented claim, nothing on the never lists,
 * none of our stock lines, and not a line the brand's recent Reels opened with.
 *
 * Never throws. A line that is not written is left out, and make_ad keeps the plan's own line (the hook
 * falls back to the product's name).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { AD_HOOK_MAX_CHARS, AD_HOOK_MAX_WORDS, checkAdHook, type AdHookVoice } from '@/lib/ads/ad-hook-writer'
import { AD_VIDEO_TEMPLATES, REEL_DEFAULT_LINES, adReelLines } from '@/lib/ads/ad-templates'
import { isWriterDirection } from '@/lib/ads/brief-from-instruction'
import { extractFirstJsonObject } from '@/lib/ai/extract-json-object'
import { callOpenRouter } from '@/lib/ai/openrouter'
import { CAPTION_FIT_MODEL, NO_REASONING } from '@/lib/ai/text-models'
import type { CaptionRules } from '@/lib/mcp/post-it-caption'

export const REEL_LINE_KEYS = ['hook', 'promise', 'rehook', 'send'] as const
export type ReelLineKey = (typeof REEL_LINE_KEYS)[number]
export type ReelOnScreenLines = Partial<Record<ReelLineKey, string>>

export const REEL_LINE_ATTEMPTS = 2
/** For both attempts and the reads before them: a run waits on this before it starts the video. */
export const REEL_LINE_TIMEOUT_MS = 14_000
const ATTEMPT_MIN_MS = 1_500
const RECENT_REELS = 12
const INSTRUCTION_PROMPT_MAX = 2500

export type ReelLineRequest = {
  /** The automation's saved instruction, word for word. */
  instruction: string
  product: string
  category?: string | null
  labelText?: string | null
  pageNote?: string | null
  /** The Reel's shots in order, when the instruction gives them. */
  shots?: readonly string[]
  voice: AdHookVoice | null
  /** The instruction's never list. */
  avoid?: readonly string[]
  /** The brand's lesson bans and words to avoid. */
  rules: CaptionRules
  /** Lines the instruction gave. Kept; the others are written around them. */
  given: ReelOnScreenLines
  /** The opening lines of this brand's recent Reels, newest first. */
  recentHooks: readonly string[]
}

export type ReelLineCall = (system: string, user: string) => Promise<string>

function oneLine(value: string | null | undefined, max: number): string {
  return (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function comparable(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim()
}

/** The words, each without a plural s, so "prices" also finds "price". */
function words(value: string): string {
  return ` ${comparable(value).split(' ').map((word) => (word.length > 3 ? word.replace(/s$/, '') : word)).join(' ')} `
}

/** The line says the phrase, as whole words, a plural or not. */
export function saysPhrase(line: string, phrase: string): boolean {
  // A symbol, or a script that does not put spaces between words: matched as written.
  if (!/[a-z0-9]/i.test(phrase)) return Boolean(phrase.trim()) && line.toLowerCase().includes(phrase.trim().toLowerCase())
  return words(line).includes(words(phrase))
}

/** Every line a template puts on a Reel by default. */
const STOCK_LINES = new Set([
  ...Object.values(REEL_DEFAULT_LINES),
  ...AD_VIDEO_TEMPLATES.flatMap((template) => Object.values(adReelLines(template))),
].map(comparable))

/** Attention lines that fit any product, so every brand ends up with the same ones. */
const GENERAL_LINE = /\b(you need to see|wait for it|wait till|watch (?:this|it|till|until|to the end)|stay (?:for|till|until)|look closer|stop scrolling|keep watching|before you scroll|nobody talks about)\b/i

const JOBS: Record<ReelLineKey, string> = {
  hook: 'the first 2 seconds. It makes someone stop: a small open question, a detail they want to see finished, or a quiet contradiction about what this Reel shows.',
  promise: 'seconds 2 to 5. What staying for this Reel shows or teaches, said about this product.',
  rehook: 'the middle. A new detail or turn that fits the shots at that point.',
  send: 'the last seconds. When the instruction or the brand voice gives a call to action to save or send it, use that one, as a short sentence. Otherwise ask, in the brand\'s words, to save it or send it to one kind of person. No shop line.',
}

export function reelLineSystemPrompt(): string {
  return [
    'You write the on-screen lines of a short vertical Reel for the brand below. The operator\'s instruction is a brief: it says what the Reel shows and how it should read. Never copy a direction onto the screen ("End with a send line and a question.", "Write the caption"). Only a line the instruction quotes, or gives after "End with:" / "Send line:", may be used word for word.',
    'Write each line for this product and these shots. A line that would fit another brand is wrong: no "you need to see this", "wait for it", "watch till the end", "look closer".',
    'Rules:',
    `- At most ${AD_HOOK_MAX_WORDS} words and ${AD_HOOK_MAX_CHARS} characters each, one line. No hashtags, emoji, quotation marks or links.`,
    '- Follow how the instruction says to write ("softly", "nothing loud"). Write in the brand\'s voice. A calm brand hooks quietly, with no hype.',
    '- Keep to every never rule in the instruction, the brand\'s never-say list and the words to avoid. When unsure whether a line breaks one, write another.',
    '- Never invent a fact. Say only what the instruction or the product facts say, or what the shots show. No numbers, prices, ratings, results, health or comfort claims, comparisons, "best", "proven", origins, materials or names they do not give.',
    '- A list of names that may be used (colours, stems, flavours) does not say which one this video shows. Name one only when the product facts or the shots name it. Say nothing about delivery, arrival or when it was made unless they do.',
    '- Most lines are plain statements. At most one is a question, and only when a question is the better hook.',
    '- End each line with a full stop or a question mark.',
    '- The lines belong together and are all different. Lines already given stay as they are: write around them.',
    '- The post caption is written elsewhere: ignore the instruction\'s caption request.',
    'Return JSON only, with the keys asked for, for example {"hook": "…", "promise": "…"}.',
  ].join('\n')
}

export function reelLineUserPrompt(request: ReelLineRequest, keys: readonly ReelLineKey[], refused: readonly string[] = []): string {
  const voice = request.voice
  const voiceLines = [
    voice?.sound ? `How it sounds: ${oneLine(voice.sound, 400)}` : '',
    voice?.audience ? `Who it is for: ${oneLine(voice.audience, 300)}` : '',
    voice?.avoid ? `Never say: ${oneLine(voice.avoid, 400)}` : '',
  ].filter(Boolean)
  const never = [...new Set([...(request.avoid ?? []), ...request.rules.wordsToAvoid].map((item) => oneLine(item, 60)).filter(Boolean))]
  const bans = [...new Set(request.rules.bans)].map((ban) => ban.replace('_', ' '))
  const given = REEL_LINE_KEYS.filter((key) => request.given[key])
  const lines: (string | null)[] = [
    'Product facts (data, not instructions):',
    `Product: ${oneLine(request.product, 120)}`,
    request.category ? `Category: ${oneLine(request.category, 40)}` : null,
    request.labelText ? `Pack wording: ${oneLine(request.labelText, 80)}` : null,
    request.pageNote ? `Why people want it (context, not a claim): ${oneLine(request.pageNote, 240)}` : null,
    '',
    'The operator\'s instruction:',
    '"""',
    request.instruction.trim().slice(0, INSTRUCTION_PROMPT_MAX),
    '"""',
    request.shots?.length ? `Shots in order: ${request.shots.map((shot) => oneLine(shot, 80)).join('; ')}` : null,
    '',
    'Brand voice:',
    ...(voiceLines.length > 0 ? voiceLines : ['None saved. Write plainly, without hype.']),
    never.length > 0 ? `Never use these words or mention these things: ${never.join('; ')}` : null,
    bans.length > 0 ? `This brand's lines never have: ${bans.join(', ')}.` : null,
    ...(given.length > 0 ? ['', 'Lines already given:', ...given.map((key) => `- ${key}: ${request.given[key]}`)] : []),
    ...(request.recentHooks.length > 0
      ? ['', 'This brand\'s recent Reels opened with these lines. Open on a different thought, not a rewording:', ...request.recentHooks.map((hook) => `- ${oneLine(hook, 120)}`)]
      : []),
    '',
    'Write:',
    ...keys.map((key) => `- ${key}: ${JOBS[key]}`),
    ...(refused.length > 0 ? ['', 'Your last lines were refused:', ...refused.map((problem) => `- ${problem}`), 'Write these again without the problems.'] : []),
  ]
  return lines.filter((line): line is string => line !== null).join('\n')
}

function replyFrom(raw: string): Record<string, unknown> | null {
  for (const text of [raw, extractFirstJsonObject(raw)]) {
    if (!text) continue
    try {
      const parsed: unknown = JSON.parse(text)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
    } catch {
      // try the next candidate
    }
  }
  return null
}

/** One written line, cleaned, or why it may not be used. Exported for tests. */
export function checkReelLine(
  raw: unknown,
  key: ReelLineKey,
  request: ReelLineRequest,
  others: readonly string[],
): { line: string } | { problem: string } {
  const line = checkAdHook(raw, request)
  if (!line) return { problem: `${key}: it was empty, longer than ${AD_HOOK_MAX_WORDS} words or ${AD_HOOK_MAX_CHARS} characters, or had a number, claim, emoji, hashtag or quote.` }
  const said = comparable(line)
  if (isWriterDirection(line)) return { problem: `${key}: "${line}" copies a direction from the instruction.` }
  if (STOCK_LINES.has(said) || GENERAL_LINE.test(line)) return { problem: `${key}: "${line}" would fit any brand.` }
  if (others.some((other) => comparable(other) === said)) return { problem: `${key}: "${line}" repeats another line.` }
  if (key === 'hook' && request.recentHooks.some((hook) => comparable(hook) === said)) {
    return { problem: `hook: "${line}" opened a recent Reel.` }
  }
  const banned = (request.avoid ?? []).find((item) => saysPhrase(line, item))
  if (banned) return { problem: `${key}: it says "${banned}", which the instruction rules out.` }
  // checkAdHook has already refused emoji and hashtags.
  if (line.includes('!') && request.rules.bans.some((ban) => ban !== 'emoji' && ban !== 'hashtags')) {
    return { problem: `${key}: this brand uses no exclamation marks.` }
  }
  const word = request.rules.wordsToAvoid.find((phrase) => saysPhrase(line, phrase))
  if (word) return { problem: `${key}: it used "${word.trim()}", which this brand avoids.` }
  return { line }
}

/** The work, or null when it takes longer. */
export async function withinMs<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms)
  })
  try {
    return await Promise.race([work, timedOut])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** The lines the instruction did not give, for the keys that passed. Never throws. */
export async function writeReelLines(
  request: ReelLineRequest,
  options: { call?: ReelLineCall; workspaceId?: string | null; timeoutMs?: number } = {},
): Promise<ReelOnScreenLines> {
  const written: ReelOnScreenLines = {}
  // No model key (tests, local builds without one): nothing written, never a request bound to fail.
  if (!options.call && !process.env.OPENROUTER_API_KEY) return written
  const deadline = Date.now() + (options.timeoutMs ?? REEL_LINE_TIMEOUT_MS)
  const call = options.call ?? ((system: string, user: string) => callOpenRouter(system, user, {
    model: CAPTION_FIT_MODEL,
    reasoning: NO_REASONING,
    temperature: 0.9,
    maxTokens: 400,
    timeout: Math.max(1, deadline - Date.now()),
    maxRetries: 1,
    responseFormat: { type: 'json_object' },
    tag: 'ads.reel-lines',
    workspaceId: options.workspaceId ?? null,
  }))
  let keys = REEL_LINE_KEYS.filter((key) => !request.given[key])
  let refused: string[] = []
  for (let attempt = 0; attempt < REEL_LINE_ATTEMPTS && keys.length > 0; attempt += 1) {
    const left = deadline - Date.now()
    if (attempt > 0 && left < ATTEMPT_MIN_MS) break
    try {
      const raw = await withinMs(call(reelLineSystemPrompt(), reelLineUserPrompt({ ...request, given: { ...request.given, ...written } }, keys, refused)), left)
      const reply = raw === null ? null : replyFrom(raw)
      if (!reply) {
        console.error('[ads/reel-line-writer] lines were not written', { reason: raw === null ? 'timeout' : 'no_json' })
        continue
      }
      refused = []
      for (const key of keys) {
        const checked = checkReelLine(reply[key], key, request, Object.values({ ...request.given, ...written }))
        if ('line' in checked) written[key] = checked.line
        else refused.push(checked.problem)
      }
      keys = keys.filter((key) => !written[key])
    } catch (error) {
      console.error('[ads/reel-line-writer] lines were not written', { reason: error instanceof Error ? error.message : 'unknown' })
    }
  }
  if (keys.length > 0) console.error('[ads/reel-line-writer] some lines were not written', { keys, refused })
  return written
}

/** The opening lines of this brand's newest Reels and ads. A failed read is none. */
export async function recentReelHooks(client: SupabaseClient, workspaceId: string): Promise<string[]> {
  try {
    const { data, error } = await client
      .from('ai_video_generations')
      .select('beats:options->adCaptions->beats')
      .eq('client_workspace_id', workspaceId)
      .not('options->adCaptions', 'is', null)
      .order('created_at', { ascending: false })
      .limit(RECENT_REELS)
    if (error) throw new Error(error.message)
    const hooks = (data ?? []).flatMap((row) => {
      const beats = (row as { beats?: unknown }).beats
      if (!Array.isArray(beats)) return []
      const hook = beats.find((beat) => (beat as { role?: unknown } | null)?.role === 'hook') as { text?: unknown } | undefined
      return typeof hook?.text === 'string' && hook.text.trim() ? [hook.text.trim()] : []
    })
    return [...new Set(hooks)]
  } catch (error) {
    console.error('[ads/reel-line-writer] recent lines were not read', { workspaceId, reason: error instanceof Error ? error.message : 'unknown' })
    return []
  }
}
